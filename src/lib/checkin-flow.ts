import { prisma } from "@/lib/prisma";
import { generateBoxCode } from "@/lib/boxcode";
import { getEcuadorHour } from "@/lib/time-ec";
import { getTenantTerms } from "@/lib/tenant-dictionary";
import { notifyNewCheckInAfterResponse } from "@/lib/notifications";
import {
  buildRatingListReply,
  buildStaffListReply,
  parseRatingInteractiveId,
  parseStaffInteractiveId,
  type WhatsAppReply,
} from "@/lib/whatsapp-reply";

export interface FlowBarbershop {
  id: string;
  vertical?: string | null;
  customTerms?: string | null;
  currentBoxCode?: string | null;
  evolutionInstance: string;
  evolutionApiKey: string;
  whatsappProvider?: string | null;
  zernioAccountId?: string | null;
  googleMapsUrl?: string | null;
}

export interface FlowCustomer {
  id: string;
  name: string | null;
  whatsapp: string;
  sessionState: string;
  activeProfileId: string | null;
  profiles: { id: string; name?: string | null }[];
}

function getCheckinIcon(vertical?: string | null) {
  const v = (vertical || "").toUpperCase();
  if (v === "GABINETE" || v === "SALON" || v === "ESTILISTA") return "💅";
  if (v === "NEGOCIO") return "🏪";
  return "✂️";
}

export function buildCheckInMessage(boxCode: string | null | undefined, staffName?: string | null) {
  let message = `Hola, mi código de caja es ${boxCode}`;
  if (staffName) {
    message += `. Me atendió ${staffName}`;
  }
  return message;
}

/**
 * Ejecuta el check-in de un cliente ya identificado.
 * Es la misma lógica que usa el webhook de WhatsApp, extraída para que el
 * chat web de respaldo produzca exactamente el mismo resultado en la DB.
 */
export async function performCheckIn(params: {
  barbershop: FlowBarbershop;
  customer: FlowCustomer;
  messageText: string;
  channel: "whatsapp" | "web";
  explicitStaffId?: string | null;
}): Promise<{ reply: string; visitId: string }> {
  const { barbershop, customer, messageText, channel, explicitStaffId } = params;

  // Resolver perfil y datos a corregir del cliente antes de lanzar consultas
  let profileIdToUse = customer.activeProfileId;
  if (!profileIdToUse && customer.profiles && customer.profiles.length > 0) {
    profileIdToUse = customer.profiles[0].id;
  }
  const customerFixData: { sessionState?: string; activeProfileId?: string } = {};
  if (customer.sessionState !== "IDLE") {
    customerFixData.sessionState = "IDLE";
  }
  if (profileIdToUse && customer.activeProfileId !== profileIdToUse) {
    customerFixData.activeProfileId = profileIdToUse;
  }

  // Detectar si el mensaje incluye el nombre del barbero (QR individual)
  // Formato esperado: "...Me atendió Carlos"
  const staffMatch = messageText.match(/atendi[oó]\s+([^.,!?]+)/i);
  const staffLookupPromise = staffMatch
    ? prisma.barberStaff.findMany({
        where: { barbershopId: barbershop.id },
      })
    : Promise.resolve(null);

  // Limpiar PENDING anterior y corregir estado del cliente en paralelo con la búsqueda de staff
  const [, staffMembers] = await Promise.all([
    Promise.all([
      prisma.barberVisit.deleteMany({
        where: {
          customerId: customer.id,
          status: "PENDING",
        },
      }),
      Object.keys(customerFixData).length > 0
        ? prisma.barberCustomer.update({
            where: { id: customer.id },
            data: customerFixData,
          })
        : Promise.resolve(null),
    ]),
    staffLookupPromise,
  ]);

  let preAssignedStaffId: string | null = explicitStaffId || null;
  if (!preAssignedStaffId && staffMatch && staffMembers) {
    const staffNameFromMsg = staffMatch[1].trim().replace(/[.,!?]+$/, "");
    const matched = staffMembers.find((s) =>
      staffNameFromMsg.toLowerCase().includes(s.name.toLowerCase())
    );
    if (matched) {
      preAssignedStaffId = matched.id;
    }
  }

  // Crear visita + regenerar código en paralelo
  const newCode = generateBoxCode();
  const visit = await prisma.$transaction(async (tx) => {
    const createdVisit = await tx.barberVisit.create({
      data: {
        customerId: customer.id,
        barbershopId: barbershop.id,
        profileId: profileIdToUse,
        status: "PENDING",
        rating: null,
        staffId: preAssignedStaffId,
        checkinMethod: channel === "web" ? "WEB" : "SELF",
        visitHour: getEcuadorHour(new Date()),
      },
    });
    await tx.barbershop.update({
      where: { id: barbershop.id },
      data: { currentBoxCode: newCode },
    });
    return createdVisit;
  });

  // Notificar a los barberos suscritos (en segundo plano)
  const customerName =
    customer.name || customer.profiles?.[0]?.name || "Cliente Frecuente";
  notifyNewCheckInAfterResponse({
    barbershopId: barbershop.id,
    customerName,
    whatsapp: customer.whatsapp,
    vertical: barbershop.vertical || null,
    customTerms: barbershop.customTerms || null,
  });

  const checkinTerms = getTenantTerms(barbershop.vertical, barbershop.customTerms);
  const checkinIcon = getCheckinIcon(barbershop.vertical);
  const reply = `¡Gracias! Avisándole a tu ${checkinTerms.staffSingular.toLowerCase()} para registrar tu ${checkinTerms.rewardUnitSingular}. ${checkinIcon}`;

  return { reply, visitId: visit.id };
}

/**
 * Procesa una respuesta del cliente en la máquina de estados
 * (elegir barbero / calificación / comentario).
 * Devuelve el texto de respuesta del bot, o null si no hay nada que responder.
 * Es la misma lógica que usa el webhook de WhatsApp.
 */
export async function processCustomerReply(params: {
  barbershop: FlowBarbershop;
  customer: FlowCustomer;
  messageText: string;
  interactiveId?: string | null;
  latestVisit?: { id: string; status: string; rating: number | null } | null;
}): Promise<{ reply: string | null; replyPayload?: WhatsAppReply | null }> {
  const { barbershop, customer, messageText, interactiveId, latestVisit } = params;
  const isZernio = barbershop.whatsappProvider === "ZERNIO";

  // Máquina de estados para selección de profesional o calificaciones
  if (customer.sessionState === "AWAITING_STAFF") {
    const [staffMembers, lastVisit] = await Promise.all([
      prisma.barberStaff.findMany({
        where: { barbershopId: barbershop.id },
        orderBy: { name: "asc" },
      }),
      latestVisit !== undefined
        ? Promise.resolve(latestVisit)
        : prisma.barberVisit.findFirst({
            where: { customerId: customer.id },
            orderBy: { createdAt: "desc" },
          }),
    ]);

    // Si el negocio ya no tiene técnicos (o quedó en AWAITING_STAFF por datos
    // antiguos), saltar directo a la calificación sin perder la respuesta.
    if (staffMembers.length === 0) {
      return processCustomerReply({
        barbershop,
        customer: { ...customer, sessionState: "AWAITING_RATING" },
        messageText,
        interactiveId,
        latestVisit,
      });
    }

    let selectedStaff = null;
    const staffIdFromInteractive = parseStaffInteractiveId(interactiveId);

    if (staffIdFromInteractive) {
      selectedStaff =
        staffMembers.find((s) => s.id === staffIdFromInteractive) || null;
    }

    if (!selectedStaff) {
      const inputNumber = parseInt(messageText.trim(), 10);
      if (!isNaN(inputNumber) && inputNumber >= 1 && inputNumber <= staffMembers.length) {
        selectedStaff = staffMembers[inputNumber - 1];
      } else {
        selectedStaff = staffMembers.find((s) =>
          messageText.toLowerCase().includes(s.name.toLowerCase())
        );
      }
    }

    if (!selectedStaff && staffMembers.length > 0) {
      const optionsText = staffMembers
        .map((s, idx) => `${idx + 1}. ${s.name}`)
        .join("\n");
      const retryPrompt = `Por favor, elige el número de la persona que te atendió hoy:\n\n${optionsText}`;
      return {
        reply: retryPrompt,
        replyPayload:
          isZernio && staffMembers.length <= 10
            ? buildStaffListReply(
                "Por favor, elige a la persona que te atendió hoy:",
                staffMembers
              )
            : null,
      };
    }

    await Promise.all([
      lastVisit && selectedStaff
        ? prisma.barberVisit.update({
            where: { id: lastVisit.id },
            data: { staffId: selectedStaff.id },
          })
        : Promise.resolve(null),
      prisma.barberCustomer.update({
        where: { id: customer.id },
        data: { sessionState: "AWAITING_RATING" },
      }),
    ]);

    const staffName = selectedStaff ? selectedStaff.name : "nosotros";
    const ratingPrompt = isZernio
      ? `⭐ ¿Cómo calificas tu servicio con ${staffName}?`
      : `¡Excelente! Por último, del 1 al 5, ¿cómo calificas tu servicio con ${staffName} hoy? ⭐`;
    return {
      reply: ratingPrompt,
      replyPayload: isZernio ? buildRatingListReply(ratingPrompt) : null,
    };
  }

  if (customer.sessionState === "AWAITING_FEEDBACK") {
    if (!messageText.trim()) {
      return { reply: null };
    }

    const lastVisitPromise =
      latestVisit !== undefined
        ? Promise.resolve(
            latestVisit && latestVisit.status === "APPROVED" ? latestVisit : null
          )
        : prisma.barberVisit.findFirst({
            where: { customerId: customer.id, status: "APPROVED" },
            orderBy: { createdAt: "desc" },
          });

    await Promise.all([
      lastVisitPromise.then((lastVisit) =>
        lastVisit
          ? prisma.barberVisit.update({
              where: { id: lastVisit.id },
              data: { comment: messageText },
            })
          : null
      ),
      prisma.barberCustomer.update({
        where: { id: customer.id },
        data: { sessionState: "IDLE" },
      }),
    ]);

    return {
      reply:
        "¡Muchas gracias por tus comentarios! 📝 Los tomaremos muy en cuenta para darte siempre la mejor experiencia. ¡Nos vemos pronto! ✂️",
    };
  }

  if (customer.sessionState === "AWAITING_RATING") {
    let rating = parseRatingInteractiveId(interactiveId);

    if (rating === null) {
      const ratingMatch = messageText.match(/\d/);
      if (!ratingMatch) {
        const retryText =
          "Por favor, envía un número del 1 al 5 para calificar tu experiencia.";
        return {
          reply: retryText,
          replyPayload: isZernio
            ? buildRatingListReply("Por favor, elige una calificación del 1 al 5:")
            : null,
        };
      }

      rating = parseInt(ratingMatch[0], 10);
      if (rating < 1 || rating > 5) {
        const retryText = "La calificación debe ser del 1 al 5. Intenta de nuevo.";
        return {
          reply: retryText,
          replyPayload: isZernio
            ? buildRatingListReply("La calificación debe ser del 1 al 5. Elige una opción:")
            : null,
        };
      }
    }

    const lastVisitPromise =
      latestVisit !== undefined
        ? Promise.resolve(
            latestVisit &&
              latestVisit.status === "APPROVED" &&
              latestVisit.rating === null
              ? latestVisit
              : null
          )
        : prisma.barberVisit.findFirst({
            where: {
              customerId: customer.id,
              status: "APPROVED",
              rating: null,
            },
            orderBy: { createdAt: "desc" },
          });

    await Promise.all([
      lastVisitPromise.then((lastVisit) =>
        lastVisit
          ? prisma.barberVisit.update({
              where: { id: lastVisit.id },
              data: { rating },
            })
          : null
      ),
      prisma.barberCustomer.update({
        where: { id: customer.id },
        data:
          rating === 5
            ? { sessionState: "IDLE", firstReviewSent: true }
            : { sessionState: "AWAITING_FEEDBACK" },
      }),
    ]);

    if (rating === 5) {
      const reviewUrl =
        barbershop.googleMapsUrl ||
        `${process.env.NEXT_PUBLIC_BASE_URL || "http://www.barberosplus.com"}/r/${barbershop.id}`;
      const reviewReply = `¡Nos alegra muchísimo que tu experiencia haya sido de 5 estrellas! ⭐⭐⭐⭐⭐\n\n¿Nos ayudarías un mundo dejando tu opinión pública en Google? Solo toma 10 segundos:\n👉 ${reviewUrl}\n\n¡Gracias por preferirnos! ✂️`;

      const ctaUrl = reviewUrl.replace(/^http:\/\//i, "https://");
      const replyPayload: WhatsAppReply | null =
        isZernio && /^https?:\/\//i.test(ctaUrl)
          ? {
              type: "cta_url",
              text: "⭐ ¡Gracias por tu 5 estrellas!\n\n¿Nos ayudas con una reseña en Google?",
              buttonLabel: "Dejar reseña",
              url: ctaUrl,
            }
          : null;

      return { reply: reviewReply, replyPayload };
    }

    return {
      reply: isZernio
        ? "¿Qué podríamos mejorar? Cuéntanos brevemente. 💬"
        : "Queremos darte siempre un servicio de 5 estrellas. 💬 ¿Nos podrías contar brevemente qué ocurrió o qué podemos mejorar para tu próxima visita?",
    };
  }

  return { reply: null };
}
