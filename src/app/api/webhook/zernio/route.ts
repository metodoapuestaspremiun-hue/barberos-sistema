import crypto from "node:crypto";
import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  normalizeWhatsapp,
  sanitizePhone,
} from "@/lib/phone";
import { sendBarbershopWhatsAppReply } from "@/lib/whatsapp-sender";
import { handleInboundWhatsAppMessage } from "@/lib/whatsapp-inbound";
import type { WhatsAppReply } from "@/lib/whatsapp-reply";

interface ZernioWebhookEvent {
  id?: string;
  type?: string;
  apiVersion?: number;
  createdAt?: string;
  test?: boolean;
  dataTruncated?: boolean;
  data?: {
    object?: {
      id?: string;
      conversationId?: string;
      accountId?: string;
      platform?: string;
      direction?: string;
      message?: string | null;
      senderId?: string;
      senderName?: string | null;
      senderPhoneNumber?: string | null;
    };
    conversation?: {
      id?: string;
      platformConversationId?: string;
      participantId?: string | null;
      contactId?: string | null;
    };
    metadata?: Record<string, unknown> & {
      standby?: boolean;
      interactiveId?: string;
      interactiveType?: string;
      buttonPayload?: string;
    };
  };
}

function verifyZernioSignature(rawBody: string, headers: Headers): boolean {
  const secret = process.env.ZERNIO_WEBHOOK_SECRET;
  if (!secret) {
    return false;
  }

  const webhookId = headers.get("webhook-id") || "";
  const timestamp = headers.get("webhook-timestamp") || "";
  const signatureHeader = headers.get("webhook-signature") || "";

  if (!webhookId || !/^\d+$/.test(timestamp)) {
    return false;
  }

  // Tolerancia de 5 minutos, igual que la documentación de Standard Webhooks.
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) {
    return false;
  }

  const key = secret.startsWith("whsec_")
    ? Buffer.from(secret.slice(6), "base64")
    : Buffer.from(secret);

  const expected = crypto
    .createHmac("sha256", key)
    .update(`${webhookId}.${timestamp}.`)
    .update(rawBody)
    .digest();

  return signatureHeader.split(" ").some((part) => {
    if (!part.startsWith("v1,")) {
      return false;
    }
    const received = Buffer.from(part.slice(3), "base64");
    return (
      received.length === expected.length &&
      crypto.timingSafeEqual(received, expected)
    );
  });
}

function extractWhatsAppPhone(
  ...candidates: Array<string | null | undefined>
): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const trimmed = candidate.trim();
    if (!trimmed) continue;

    // Descartamos IDs que no sean teléfonos (por ejemplo BSUID "EC.123...").
    if (!/^\+?[\d\s().-]+$/.test(trimmed)) continue;

    const digits = sanitizePhone(trimmed);
    if (!digits) continue;

    // Algunos eventos pueden traer el número local de 9 dígitos (Ecuador).
    if (digits.length === 9) {
      return normalizeWhatsapp(digits);
    }

    return digits;
  }

  return null;
}

async function processZernioEvent(event: ZernioWebhookEvent) {
  if (event.type !== "message.received") {
    return;
  }

  const object = event.data?.object;
  if (!object) {
    return;
  }

  if (object.platform && object.platform !== "whatsapp") {
    return;
  }

  if (object.direction && object.direction !== "incoming") {
    return;
  }

  // Si Meta Business Agent está en modo standby, no intervenimos el hilo.
  if (event.data?.metadata?.standby === true) {
    return;
  }

  const accountId = object.accountId;
  if (!accountId) {
    return;
  }

  const barbershop = await prisma.barbershop.findFirst({
    where: {
      whatsappProvider: "ZERNIO",
      zernioAccountId: accountId,
    },
  });

  if (!barbershop) {
    console.warn(
      `[Webhook Zernio] No hay barbería configurada con ZERNIO y accountId=${accountId}`
    );
    return;
  }

  const whatsapp = extractWhatsAppPhone(
    object.senderPhoneNumber,
    event.data?.conversation?.participantId,
    object.senderId
  );

  if (!whatsapp) {
    console.warn(
      `[Webhook Zernio] Evento sin teléfono utilizable para accountId=${accountId}`
    );
    return;
  }

  const messageText =
    typeof object.message === "string" ? object.message.trim() : "";

  const metadata = event.data?.metadata;
  const interactiveId =
    typeof metadata?.interactiveId === "string"
      ? metadata.interactiveId
      : typeof metadata?.buttonPayload === "string"
      ? metadata.buttonPayload
      : null;

  if (!messageText && !interactiveId) {
    return;
  }

  const { reply, replyPayload } = await handleInboundWhatsAppMessage({
    barbershop,
    whatsapp,
    messageText,
    pushName: object.senderName || null,
    interactiveId,
  });

  const outboundReply: WhatsAppReply | null =
    replyPayload ?? (reply ? { type: "text", text: reply } : null);

  if (outboundReply) {
    after(async () => {
      try {
        await sendBarbershopWhatsAppReply({
          barbershop,
          to: whatsapp,
          reply: outboundReply,
        });
      } catch (error) {
        console.error(
          "[Webhook Zernio] Error enviando respuesta en segundo plano:",
          error
        );
      }
    });
  }
}

export async function POST(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for") || "unknown";

  const { checkDbRateLimit } = await import("@/lib/rate-limit");
  const rateLimit = await checkDbRateLimit({
    key: `webhook:zernio:${ip}`,
    maxAttempts: 120,
    windowMs: 60 * 1000,
  });

  if (!rateLimit.success) {
    return NextResponse.json(
      { success: false, error: "Rate limit exceeded" },
      { status: 429 }
    );
  }

  if (!process.env.ZERNIO_WEBHOOK_SECRET) {
    console.error(
      "[Webhook Zernio] ZERNIO_WEBHOOK_SECRET no está configurado"
    );
    return NextResponse.json(
      { success: false, error: "Webhook no configurado" },
      { status: 500 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch (error) {
    console.error("[Webhook Zernio] Error leyendo body:", error);
    return NextResponse.json({ success: false }, { status: 400 });
  }

  if (!verifyZernioSignature(rawBody, request.headers)) {
    return NextResponse.json(
      { success: false, error: "Firma inválida" },
      { status: 401 }
    );
  }

  let event: ZernioWebhookEvent;
  try {
    event = JSON.parse(rawBody) as ZernioWebhookEvent;
  } catch (error) {
    console.error("[Webhook Zernio] JSON inválido:", error);
    return NextResponse.json({ success: false }, { status: 400 });
  }

  try {
    await processZernioEvent(event);
  } catch (error) {
    console.error("[Webhook Zernio] Error procesando evento:", error);
  }

  return NextResponse.json({ success: true });
}
