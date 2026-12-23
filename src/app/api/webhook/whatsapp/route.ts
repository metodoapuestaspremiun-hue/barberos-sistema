import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  sendWhatsAppMessage,
  getEvolutionInstanceDetails,
  invalidateEvolutionInstanceDetails,
} from "@/lib/evolution";
import { sanitizePhone } from "@/lib/phone";
import { performCheckIn, processCustomerReply } from "@/lib/checkin-flow";
import type { Barbershop } from "@prisma/client";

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
    pushName?: string | null;
    state?: string;
    phone?: unknown;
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

type WhatsAppMessageParams = Parameters<typeof sendWhatsAppMessage>[0];

/**
 * Encola el envío para después de responderle a Evolution.
 * En Vercel/serverless `after` mantiene viva la invocación hasta terminar el envío.
 */
function sendWhatsAppAfterResponse(params: WhatsAppMessageParams) {
  after(async () => {
    try {
      await sendWhatsAppMessage(params);
    } catch (error) {
      console.error("[Evolution API] Error enviando WhatsApp en segundo plano:", error);
    }
  });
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

  // Buscar barbería usando la instancia del webhook
  const evolutionInstance = payload.instance;
  let barbershop: Barbershop | null = null;

  if (evolutionInstance) {
    // Si hay múltiples o una sola, buscamos primero si coincide el currentBoxCode en el mensaje
    const candidates = await prisma.barbershop.findMany({
      where: { evolutionInstance },
      orderBy: { createdAt: "desc" },
    });

    if (candidates.length > 0) {
      // Buscar si el texto del mensaje incluye el código de caja de alguna de las barberías asociadas
      const upperMessage = messageText.toUpperCase();
      const codeMatch = candidates.find(
        (c) => c.currentBoxCode && upperMessage.includes(c.currentBoxCode.toUpperCase())
      );
      barbershop = codeMatch || candidates[0];
    }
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
  // Se reconoce el check-in si:
  //  - el mensaje trae el código de caja vigente (QR en pantalla / link /c/), o
  //  - el mensaje tiene el formato del QR ("mi código de caja es XXXX").
  // Lo segundo permite que un QR YA IMPRESO (con un código viejo) siga funcionando
  // para siempre, aunque el código dinámico haya rotado.
  const currentCode = barbershop.currentBoxCode?.toUpperCase() || "";
  const hasCurrentCode = currentCode.length > 0 && messageText.toUpperCase().includes(currentCode);
  const looksLikeCheckin = /c[oó]digo\s+de\s+caja\s+es\s+[A-Za-z0-9]{4}\b/i.test(messageText);
  const isCheckInMessage = hasCurrentCode || looksLikeCheckin;

  // Extraer nombre público del perfil de WhatsApp (pushName)
  const pushName = payload.data?.pushName || null;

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

    const { reply } = await performCheckIn({
      barbershop,
      customer,
      messageText,
      channel: "whatsapp",
    });

    // PRIORIDAD 1: Enviar respuesta por WhatsApp PRIMERO (latencia mínima para el cliente)
    sendWhatsAppAfterResponse({
      instance: barbershop.evolutionInstance,
      apiKey: barbershop.evolutionApiKey,
      to: whatsapp,
      message: reply,
    });

    return;
  }

  // Si no es CHECKIN ni genérico, validamos que el cliente exista en el sistema
  if (!customer) {
    return;
  }

  const { reply } = await processCustomerReply({
    barbershop,
    customer,
    messageText,
  });

  if (reply) {
    sendWhatsAppAfterResponse({
      instance: barbershop.evolutionInstance,
      apiKey: barbershop.evolutionApiKey,
      to: whatsapp,
      message: reply,
    });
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
  let payload: WebhookPayload;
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
        const needsOwnerPhone =
          !whatsappConnectedNumber &&
          (connectionState === "open" || connectionState === "connected");

        // Buscar negocio y consultar ownerJid en paralelo
        const [barbershop, details] = await Promise.all([
          prisma.barbershop.findFirst({ where: { evolutionInstance } }),
          needsOwnerPhone
            ? getEvolutionInstanceDetails(evolutionInstance, true).catch((e) => {
                console.error("[Webhook WhatsApp] Error fetching instance details on connectionupdate:", e);
                return null;
              })
            : Promise.resolve(null),
        ]);

        if (details?.ownerPhone) {
          whatsappConnectedNumber = sanitizePhone(details.ownerPhone);
        }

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
        invalidateEvolutionInstanceDetails(evolutionInstance);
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
