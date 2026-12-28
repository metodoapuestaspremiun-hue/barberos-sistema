import type { Barbershop } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { performCheckIn, processCustomerReply } from "@/lib/checkin-flow";
import type { WhatsAppReply } from "@/lib/whatsapp-reply";

export interface InboundWhatsAppMessageParams {
  barbershop: Barbershop;
  whatsapp: string;
  messageText: string;
  pushName?: string | null;
  interactiveId?: string | null;
}

export interface InboundWhatsAppResult {
  reply: string | null;
  replyPayload?: WhatsAppReply | null;
}

/**
 * Lógica compartida de mensajes entrantes de WhatsApp, independiente del
 * proveedor (Evolution o Zernio).
 *
 * Realiza las operaciones de base de datos (cliente, check-in, máquina de
 * estados) y devuelve el texto que debe responderse. El envío lo programa
 * cada webhook con `after()` usando el proveedor configurado en la barbería.
 */
export async function handleInboundWhatsAppMessage({
  barbershop,
  whatsapp,
  messageText,
  pushName,
  interactiveId,
}: InboundWhatsAppMessageParams): Promise<InboundWhatsAppResult> {
  const trimmedMessage = (messageText || "").trim();
  if (!trimmedMessage && !interactiveId) {
    return { reply: null };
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
  // Se reconoce el check-in si:
  //  - el mensaje trae el código de caja vigente (QR en pantalla / link /c/), o
  //  - el mensaje tiene el formato del QR ("mi código de caja es XXXX").
  // Lo segundo permite que un QR YA IMPRESO (con un código viejo) siga funcionando
  // para siempre, aunque el código dinámico haya rotado.
  const currentCode = barbershop.currentBoxCode?.toUpperCase() || "";
  const hasCurrentCode =
    currentCode.length > 0 && trimmedMessage.toUpperCase().includes(currentCode);
  const looksLikeCheckin = /c[oó]digo\s+de\s+caja\s+es\s+[A-Za-z0-9]{4}\b/i.test(
    trimmedMessage
  );
  const isCheckInMessage = hasCurrentCode || looksLikeCheckin;

  if (isCheckInMessage) {
    if (!customer) {
      customer = await prisma.barberCustomer.create({
        data: {
          barbershopId: barbershop.id,
          whatsapp,
          name: pushName || null,
          cutsCount: 0,
          sessionState: "IDLE",
          profiles: {
            create: {
              barbershopId: barbershop.id,
              name: pushName || "Sin Nombre",
              cutsCount: 0,
            },
          },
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

    const { reply } = await performCheckIn({
      barbershop,
      customer,
      messageText: trimmedMessage,
      channel: "whatsapp",
    });

    return { reply, replyPayload: { type: "text", text: reply } };
  }

  // Si no es CHECKIN ni genérico, validamos que el cliente exista en el sistema
  if (!customer) {
    return { reply: null };
  }

  const { reply, replyPayload } = await processCustomerReply({
    barbershop,
    customer,
    messageText: trimmedMessage,
    interactiveId,
  });

  return { reply, replyPayload: replyPayload ?? null };
}
