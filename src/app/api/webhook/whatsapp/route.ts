import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  getEvolutionInstanceDetails,
  invalidateEvolutionInstanceDetails,
} from "@/lib/evolution";
import { sanitizePhone } from "@/lib/phone";
import { sendBarbershopWhatsAppMessage } from "@/lib/whatsapp-sender";
import { handleInboundWhatsAppMessage } from "@/lib/whatsapp-inbound";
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

/**
 * Encola el envío para después de responderle a Evolution.
 * En Vercel/serverless `after` mantiene viva la invocación hasta terminar el envío.
 */
function sendWhatsAppAfterResponse(params: {
  barbershop: Barbershop;
  to: string;
  message: string;
}) {
  after(async () => {
    try {
      await sendBarbershopWhatsAppMessage(params);
    } catch (error) {
      console.error("[WhatsApp] Error enviando mensaje en segundo plano:", error);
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

  // Chechebarber (y cualquier barbería migrada) procesa sus mensajes por Zernio.
  // Si la instancia vieja de Evolution sigue viva, ignoramos sus eventos para evitar duplicados.
  if (barbershop.whatsappProvider === "ZERNIO") {
    return;
  }

  const pushName = payload.data?.pushName || null;

  const { reply } = await handleInboundWhatsAppMessage({
    barbershop,
    whatsapp,
    messageText,
    pushName,
  });

  if (reply) {
    sendWhatsAppAfterResponse({
      barbershop,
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

        if (barbershop && barbershop.whatsappProvider !== "ZERNIO") {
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
