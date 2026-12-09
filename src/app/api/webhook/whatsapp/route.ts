import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendWhatsAppMessage, getEvolutionInstanceDetails } from "@/lib/evolution";
import { generateBoxCode } from "@/lib/boxcode";
import webpush from "web-push";
import { getEcuadorHour } from "@/lib/time-ec";
import { getTenantTerms } from "@/lib/tenant-dictionary";
import { sanitizePhone } from "@/lib/phone";

/**
 * El QR de check-in incluye una referencia estable ("Ref: <barbershopId>[/<staffId>]")
 * además del código de caja rotativo. Así el QR funciona aunque la página tenga un
 * código viejo o el QR esté impreso y el código ya haya rotado.
 */
function parseCheckinRef(text: string): { shopId: string | null; staffId: string | null } {
  const match = text.match(/ref:\s*([a-z0-9]{8,40})(?:\s*\/\s*([a-z0-9]{8,40}))?/i);
  if (!match) return { shopId: null, staffId: null };
  return { shopId: match[1] || null, staffId: match[2] || null };
}

// Configurar credenciales VAPID globales para el envío de notificaciones push
if (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    "mailto:soporte@barberosoftware.com",
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
}

interface WebhookPayload {
  event: string;
  instance?: string;
  data: {
    key: {
      remoteJid: string;
      remoteJidAlt?: string;
      addressingMode?: string;
      fromMe: boolean;
    };
    message: {
      conversation?: string;
      extendedTextMessage?: {
        text?: string;
      };
      imageMessage?: {
        caption?: string;
      };
    };
  };
}

/**
 * Normaliza el nombre de evento de Evolution API para comparación.
 * Evolution v2 con webhookByEvents=true envía "MESSAGES_UPSERT"
 * Sin webhookByEvents envía "messages.upsert"
 * Ambos se normalizan a "messagesupsert" para comparar.
 */
function normalizeEvent(event: string | undefined): string {
  return (event || "").toLowerCase().replace(/[_.]/g, "");
}

async function processMessage(payload: WebhookPayload) {
  // Validar evento y mensaje — acepta ambos formatos de Evolution API v2
  // byEvents=true: "MESSAGES_UPSERT" | byEvents=false: "messages.upsert"
  if (normalizeEvent(payload.event) !== "messagesupsert") {
    return;
  }

  const message = payload.data?.message;
  if (!message) {
    return;
  }

  const messageText = (
    message.conversation ||
    message.extendedTextMessage?.text ||
    message.imageMessage?.caption ||
    ""
  ).trim();

  if (!messageText) {
    return;
  }

  // Ignorar mensajes de grupos
  const rawRemoteJid = payload.data.key.remoteJid || "";
  if (rawRemoteJid.endsWith("@g.us")) {
    return;
  }

  // Extraer número de teléfono real:
  // En WhatsApp con addressingMode="lid", remoteJid viene como "<lid>@lid"
  // y el teléfono real viene en remoteJidAlt ("593...@s.whatsapp.net").
  const remoteJidAlt = payload.data.key.remoteJidAlt || "";
  const resolvedJid =
    rawRemoteJid.endsWith("@lid") && remoteJidAlt.includes("@s.whatsapp.net")
      ? remoteJidAlt
      : rawRemoteJid;
  const whatsapp = resolvedJid.replace("@s.whatsapp.net", "").replace(/@lid$/, "");

  // Referencia estable del QR (ver parseCheckinRef)
  const checkinRef = parseCheckinRef(messageText);

  // Buscar barbería usando la instancia del webhook
  const evolutionInstance = payload.instance;
  let barbershop: any = null;

  if (evolutionInstance) {
    // Si hay múltiples o una sola, buscamos primero la referencia estable del QR
    // y, si no, el código de caja incluido en el mensaje.
    const candidates = await prisma.barbershop.findMany({
      where: { evolutionInstance },
      orderBy: { createdAt: "desc" },
    });

    if (candidates.length > 0) {
      const refMatch = checkinRef.shopId
        ? candidates.find((c) => c.id === checkinRef.shopId)
        : undefined;

      // Buscar si el texto del mensaje incluye el código de caja de alguna de las barberías asociadas
      const upperMessage = messageText.toUpperCase();
      const codeMatch = candidates.find(
        (c) => c.currentBoxCode && upperMessage.includes(c.currentBoxCode.toUpperCase())
      );
      barbershop = refMatch || codeMatch || candidates[0];
    }
  }

  // Si la instancia no resolvió la barbería pero el QR trae una referencia, úsala
  if (!barbershop && checkinRef.shopId) {
    barbershop = await prisma.barbershop.findUnique({ where: { id: checkinRef.shopId } });
  }

  if (!barbershop) {
    barbershop = await prisma.barbershop.findFirst({ orderBy: { createdAt: "desc" } });
  }

  if (!barbershop) {
    console.error("[Webhook WhatsApp] No se encontró ninguna barbería para la instancia:", evolutionInstance);
    return;
  }

  // Buscar o crear cliente para esta barbería específica (multi-tenant)
  let customer = await prisma.barberCustomer.findUnique({
    where: {
      barbershopId_whatsapp: {
        barbershopId: barbershop.id,
        whatsapp,
      },
    },
    include: {
      barbershop: true,
      profiles: true,
    },
  });

  // --- FLUJO DE CHECK-IN ---
  // Validar que el mensaje contenga EXACTAMENTE el código de caja activo de la barbería
  const currentCode = barbershop.currentBoxCode?.toUpperCase() || "";
  const hasBoxCode = currentCode.length > 0 && messageText.toUpperCase().includes(currentCode);
  // La referencia estable del QR también vale como check-in (QR impreso o página con
  // código viejo). Solo se acepta si corresponde a esta misma barbería.
  const hasShopRef = !!checkinRef.shopId && checkinRef.shopId === barbershop.id;
  const isCheckInMessage = hasBoxCode || hasShopRef;

  // Extraer nombre público del perfil de WhatsApp (pushName)
  const pushName = (payload.data as any)?.pushName || null;

  if (isCheckInMessage) {
    if (!customer) {
      customer = await prisma.barberCustomer.create({
        data: {
          barbershopId: barbershop.id,
          whatsapp,
          name: pushName,
          cutsCount: 0,
          sessionState: "IDLE",
          profiles: {
            create: {
              barbershopId: barbershop.id,
              name: pushName || "Sin Nombre",
              cutsCount: 0,
            }
          }
        },
        include: {
          barbershop: true,
          profiles: true,
        },
      });
    } else if (!customer.name && pushName) {
      // Si el cliente ya existía pero no tenía nombre asignado, lo actualizamos
      customer = await prisma.barberCustomer.update({
        where: { id: customer.id },
        data: { name: pushName },
        include: {
          barbershop: true,
          profiles: true,
        },
      });
    }

    if (!customer) {
      // Failsafe for TS
      return NextResponse.json({ success: true });
    }

    // Si el cliente envía el código de caja, el check-in TIENE PRIORIDAD ABSOLUTA.
    // Limpiar cualquier visita PENDING anterior no procesada por el barbero
    await prisma.barberVisit.deleteMany({
      where: {
        customerId: customer.id,
        status: "PENDING",
      },
    });

    // Resetear cualquier estado de sesión previo congelado (ej: si no respondió una calificación previa)
    if (customer.sessionState !== "IDLE") {
      await prisma.barberCustomer.update({
        where: { id: customer.id },
        data: { sessionState: "IDLE" },
      });
      customer.sessionState = "IDLE";
    }

    // Detectar el profesional: primero por la referencia estable del QR (id),
    // luego por el nombre en el texto ("...Me atendió Carlos").
    let preAssignedStaffId: string | null = null;
    const staffMembers = await prisma.barberStaff.findMany({
      where: { barbershopId: barbershop.id },
    });

    if (checkinRef.staffId) {
      const refStaff = staffMembers.find((s) => s.id === checkinRef.staffId);
      if (refStaff) {
        preAssignedStaffId = refStaff.id;
      }
    }

    if (!preAssignedStaffId) {
      const staffMatch = messageText.match(/atendi[oó]\s+([^.,!?]+)/i);
      if (staffMatch) {
        const staffNameFromMsg = staffMatch[1].trim().replace(/[.,!?]+$/, "");
        const matched = staffMembers.find((s) =>
          staffNameFromMsg.toLowerCase().includes(s.name.toLowerCase())
        );
        if (matched) {
          preAssignedStaffId = matched.id;
        }
      }
    }

    // Buscar perfil a usar
    let profileIdToUse = customer.activeProfileId;
    if (!profileIdToUse && customer.profiles && customer.profiles.length > 0) {
      profileIdToUse = customer.profiles[0].id;
      // Auto-reparar activeProfileId si estaba nulo
      await prisma.barberCustomer.update({
        where: { id: customer.id },
        data: { activeProfileId: profileIdToUse }
      });
    }

    // Crear visita (con staffId pre-asignado si vino del QR del barbero) + regenerar código EN PARALELO
    const newCode = generateBoxCode();
    await Promise.all([
      prisma.barberVisit.create({
        data: {
          customerId: customer.id,
          barbershopId: barbershop.id,   // Scoping multi-tenant explícito
          profileId: profileIdToUse,     // <- INYECTADO AHORA
          status: "PENDING",
          rating: null,
          staffId: preAssignedStaffId,
          checkinMethod: "SELF",           // El cliente se auto-identificó por su propio WhatsApp
          visitHour: getEcuadorHour(new Date()), // Franja horaria para análisis de capacidad (hora Ecuador, no UTC del servidor)
        },
      }),
      prisma.barbershop.update({
        where: { id: barbershop.id },
        data: { currentBoxCode: newCode },
      }),
    ]);

    // PRIORIDAD 1: Enviar respuesta por WhatsApp PRIMERO (latencia mínima para el cliente)
    sendWhatsAppMessage({
      instance: barbershop.evolutionInstance,
      apiKey: barbershop.evolutionApiKey,
      to: whatsapp,
      message: "¡Gracias! Avisándole a tu peluquero para registrar tu corte. ✂️",
    }).catch((err) => console.error("[WA Reply] Error:", err));

    // PRIORIDAD 2: Enviar notificaciones push al barbero en segundo plano (no bloquea)
    prisma.pushSubscription
      .findMany({
        where: { barbershopId: barbershop.id },
      })
      .then((subs) => {
        const customerName = customer?.name || "Cliente Frecuente";
        const terms = getTenantTerms(barbershop.vertical);
        const icon = (barbershop.vertical || "").toUpperCase() === "GABINETE" || (barbershop.vertical || "").toUpperCase() === "SALON"
          ? "💅"
          : (barbershop.vertical || "").toUpperCase() === "NEGOCIO"
          ? "🏪"
          : "✂️";
        const pushPayload = JSON.stringify({
          title: `${icon} ¡Nuevo Check-In!`,
          body: `El cliente "${customerName}" (+${whatsapp}) ha solicitado registrar su ${terms.rewardUnitSingular}.`,
          url: "/panel",
        });

        subs.forEach((sub) => {
          webpush
            .sendNotification(
              {
                endpoint: sub.endpoint,
                keys: {
                  p256dh: sub.p256dh,
                  auth: sub.auth,
                },
              },
              pushPayload
            )
            .catch((err) => {
              console.error("[WebPush] Fallo al notificar a endpoint:", sub.endpoint, err.message);
              if (err.statusCode === 410 || err.statusCode === 404) {
                prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
              }
            });
        });
      })
      .catch((e) => console.error("[WebPush] Error buscando suscripciones:", e));

    return;
  }

  // Si no es CHECKIN ni genérico, validamos que el cliente exista en el sistema
  if (!customer) {
    return;
  }

  // Máquina de estados para selección de profesional o calificaciones
  if (customer.sessionState === "AWAITING_STAFF") {
    const staffMembers = await prisma.barberStaff.findMany({
      where: { barbershopId: barbershop.id },
      orderBy: { name: "asc" },
    });

    let selectedStaff = null;
    const inputNumber = parseInt(messageText.trim(), 10);

    if (!isNaN(inputNumber) && inputNumber >= 1 && inputNumber <= staffMembers.length) {
      selectedStaff = staffMembers[inputNumber - 1];
    } else {
      // Intentar coincidir por nombre
      selectedStaff = staffMembers.find((s) =>
        messageText.toLowerCase().includes(s.name.toLowerCase())
      );
    }

    if (!selectedStaff && staffMembers.length > 0) {
      const optionsText = staffMembers
        .map((s, idx) => `${idx + 1}. ${s.name}`)
        .join("\n");
      await sendWhatsAppMessage({
        instance: barbershop.evolutionInstance,
        apiKey: barbershop.evolutionApiKey,
        to: whatsapp,
        message: `Por favor, elige el número de la persona que te atendió hoy:\n\n${optionsText}`,
      });
      return;
    }

    // Buscar la última visita del cliente
    const lastVisit = await prisma.barberVisit.findFirst({
      where: { customerId: customer.id },
      orderBy: { createdAt: "desc" },
    });

    if (lastVisit && selectedStaff) {
      await prisma.barberVisit.update({
        where: { id: lastVisit.id },
        data: { staffId: selectedStaff.id },
      });
    }

    // Transicionar al estado de calificación AWAITING_RATING
    await prisma.barberCustomer.update({
      where: { id: customer.id },
      data: { sessionState: "AWAITING_RATING" },
    });

    await sendWhatsAppMessage({
      instance: barbershop.evolutionInstance,
      apiKey: barbershop.evolutionApiKey,
      to: whatsapp,
      message: `¡Excelente! Por último, del 1 al 5, ¿cómo calificas tu servicio con ${selectedStaff ? selectedStaff.name : "nosotros"} hoy? ⭐`,
    });
    return;
  }

  if (customer.sessionState === "AWAITING_FEEDBACK") {
    // Buscar la última visita del cliente para adjuntar el comentario
    const lastVisit = await prisma.barberVisit.findFirst({
      where: { customerId: customer.id, status: "APPROVED" },
      orderBy: { createdAt: "desc" },
    });

    if (lastVisit) {
      await prisma.barberVisit.update({
        where: { id: lastVisit.id },
        data: { comment: messageText },
      });
    }

    // Resetear sesión del cliente
    await prisma.barberCustomer.update({
      where: { id: customer.id },
      data: { sessionState: "IDLE" },
    });

    await sendWhatsAppMessage({
      instance: barbershop.evolutionInstance,
      apiKey: barbershop.evolutionApiKey,
      to: whatsapp,
      message: "¡Muchas gracias por tus comentarios! 📝 Los tomaremos muy en cuenta para darte siempre la mejor experiencia. ¡Nos vemos pronto! ✂️",
    });
    return;
  }

  if (customer.sessionState === "AWAITING_RATING") {
    // Extraer rating (primer dígito numérico)
    const ratingMatch = messageText.match(/\d/);
    if (!ratingMatch) {
      await sendWhatsAppMessage({
        instance: barbershop.evolutionInstance,
        apiKey: barbershop.evolutionApiKey,
        to: whatsapp,
        message: "Por favor, envía un número del 1 al 5 para calificar tu experiencia.",
      });
      return;
    }

    const rating = parseInt(ratingMatch[0], 10);
    if (rating < 1 || rating > 5) {
      await sendWhatsAppMessage({
        instance: barbershop.evolutionInstance,
        apiKey: barbershop.evolutionApiKey,
        to: whatsapp,
        message: "La calificación debe ser del 1 al 5. Intenta de nuevo.",
      });
      return;
    }

    // Buscar última visita aprobada sin rating
    const lastVisit = await prisma.barberVisit.findFirst({
      where: {
        customerId: customer.id,
        status: "APPROVED",
        rating: null,
      },
      orderBy: { createdAt: "desc" },
    });

    if (lastVisit) {
      await prisma.barberVisit.update({
        where: { id: lastVisit.id },
        data: { rating },
      });
    }

    if (rating === 5) {
      // 5 Estrellas: Enviar de inmediato la invitación a dejar reseña en Google
      await prisma.barberCustomer.update({
        where: { id: customer.id },
        data: { sessionState: "IDLE", firstReviewSent: true },
      });

      // Si existe la URL directa configurada en la barbería, la usamos; si no, el acortador
      const reviewUrl = barbershop.googleMapsUrl || `${process.env.NEXT_PUBLIC_BASE_URL || "http://www.barberosplus.com"}/r/${barbershop.id}`;

      await sendWhatsAppMessage({
        instance: barbershop.evolutionInstance,
        apiKey: barbershop.evolutionApiKey,
        to: whatsapp,
        message: `¡Nos alegra muchísimo que tu experiencia haya sido de 5 estrellas! ⭐⭐⭐⭐⭐\n\n¿Nos ayudarías un mundo dejando tu opinión pública en Google? Solo toma 10 segundos:\n👉 ${reviewUrl}\n\n¡Gracias por preferirnos! ✂️`,
      });
    } else {
      // 1 a 4 Estrellas: Pedir opinión por escrito para mejorar internamente
      await prisma.barberCustomer.update({
        where: { id: customer.id },
        data: { sessionState: "AWAITING_FEEDBACK" },
      });

      await sendWhatsAppMessage({
        instance: barbershop.evolutionInstance,
        apiKey: barbershop.evolutionApiKey,
        to: whatsapp,
        message: "Queremos darte siempre un servicio de 5 estrellas. 💬 ¿Nos podrías contar brevemente qué ocurrió o qué podemos mejorar para tu próxima visita?",
      });
    }
  }
}

export async function POST(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for") || "unknown";
  
  // Rate limit para Webhook: Max 120 llamadas por minuto por IP (protección contra inundaciones)
  const { checkDbRateLimit } = await import("@/lib/rate-limit");
  const rateLimit = await checkDbRateLimit({
    key: `webhook:wa:${ip}`,
    maxAttempts: 120,
    windowMs: 60 * 1000,
  });

  if (!rateLimit.success) {
    return NextResponse.json({ success: false, error: "Rate limit exceeded" }, { status: 429 });
  }

  // Parsear el payload lo más rápido posible
  let payload: any;
  try {
    payload = await request.json();
  } catch (error) {
    console.error("[Webhook WhatsApp] Error parsing JSON:", error);
    return NextResponse.json({ success: false }, { status: 400 });
  }

  // Procesar ANTES de retornar para garantizar que Vercel no mate el proceso
  // Con delay eliminado y DB ops en paralelo, esto toma <500ms
  try {
    // Normalizar evento para manejar ambos formatos de Evolution API v2
    const normalizedEvent = normalizeEvent(payload.event);
    if (normalizedEvent === "connectionupdate") {
      const evolutionInstance = payload.instance;
      const connectionState = payload.data?.state;

      if (evolutionInstance) {
        let connectionStatus = "DISCONNECTED";
        if (connectionState === "open" || connectionState === "connected") {
          connectionStatus = "CONNECTED";
        } else if (connectionState === "connecting" || connectionState === "qrcode") {
          connectionStatus = "WAITING_QR";
        }

        // IMPORTANTE: `statusReason` de Baileys es un código HTTP (200, 401, 428...),
        // NO un teléfono. Guardarlo dejaba el QR apuntando a wa.me/401 y el cliente
        // "no reconocía" el código. Solo aceptamos valores que parezcan teléfonos.
        let whatsappConnectedNumber = sanitizePhone(payload.data?.phone);
        if (!whatsappConnectedNumber && (connectionState === "open" || connectionState === "connected")) {
          // Consultar Evolution API para obtener el ownerJid real si no viene en el payload directo
          try {
            const details = await getEvolutionInstanceDetails(evolutionInstance);
            whatsappConnectedNumber = sanitizePhone(details.ownerPhone);
          } catch (e) {
            console.error("[Webhook WhatsApp] Error fetching instance details on connectionupdate:", e);
          }
        }

        const barbershop = await prisma.barbershop.findFirst({ where: { evolutionInstance } });
        if (barbershop) {
          await prisma.barbershop.update({
            where: { id: barbershop.id },
            data: {
              connectionStatus,
              // Nunca sobrescribir un teléfono válido con un valor inválido
              whatsappConnected: whatsappConnectedNumber || sanitizePhone(barbershop.whatsappConnected),
            },
          });
        }
      }
    } else {
      // Mensajes regulares — procesar completo antes de retornar
      await processMessage(payload);
    }
  } catch (err) {
    console.error("[Webhook WhatsApp] Error en procesamiento:", err);
  }

  // Retornar 200 a Evolution API
  return NextResponse.json({ success: true });
}
