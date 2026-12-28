import crypto from "node:crypto";
import { sanitizePhone } from "@/lib/phone";

const ZERNIO_API_BASE_URL = "https://api.zernio.com/v2";

function getZernioApiKey(): string {
  const apiKey = process.env.ZERNIO_API_KEY;
  if (!apiKey) {
    throw new Error("ZERNIO_API_KEY no está configurada en las variables de entorno");
  }
  return apiKey;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Zernio espera el número en formato internacional con "+".
 * Internamente BarberOS guarda los números solo con dígitos (ej. 593963410409).
 */
export function formatZernioPhone(to: string): string {
  const digits = to.replace(/\D/g, "");
  return `+${digits}`;
}

export interface SendZernioMessageParams {
  accountId: string;
  to: string;
  message: string;
}

/**
 * Envía un mensaje de texto por WhatsApp Cloud API a través de Zernio.
 * Solo sirve dentro de la ventana de 24 horas (respuestas a mensajes del cliente).
 * Para iniciar conversaciones fuera de ventana se requiere una plantilla aprobada.
 */
export async function sendZernioMessage({
  accountId,
  to,
  message,
}: SendZernioMessageParams): Promise<void> {
  const apiKey = getZernioApiKey();
  const idempotencyKey = crypto.randomUUID();
  const url = `${ZERNIO_API_BASE_URL}/messages`;
  const body = JSON.stringify({
    accountId,
    to: formatZernioPhone(to),
    message,
  });

  let lastError: unknown;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body,
        signal: AbortSignal.timeout(15000),
      });

      if (!response.ok) {
        const responseText = await response.text().catch(() => "");
        const error = new Error(
          `[Zernio API] Error ${response.status} al enviar mensaje: ${responseText.slice(0, 500)}`
        );

        // Solo reintentamos errores transitorios. La misma Idempotency-Key evita duplicados.
        if (attempt < 2 && (response.status >= 500 || response.status === 429)) {
          lastError = error;
          await sleep(1000);
          continue;
        }

        throw error;
      }

      return;
    } catch (error) {
      const isAbort = error instanceof Error && error.name === "TimeoutError";
      const isNetworkError = error instanceof TypeError;
      const canRetry = attempt < 2 && (isAbort || isNetworkError);

      if (canRetry) {
        lastError = error;
        await sleep(1000);
        continue;
      }

      throw error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("[Zernio API] No se pudo enviar el mensaje después de reintentar");
}

export interface ZernioAccountStatus {
  state: "CONNECTED" | "DISCONNECTED";
  ownerPhone: string | null;
}

/**
 * Consulta el estado real del número en Meta a través de Zernio.
 * Se usa en el cron de conexiones, no en cada poll del panel.
 */
export async function getZernioAccountStatus(
  accountId: string
): Promise<ZernioAccountStatus | null> {
  try {
    const apiKey = getZernioApiKey();
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}/channels/whatsapp/${encodeURIComponent(accountId)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(10000),
      }
    );

    if (!response.ok) {
      console.error(
        `[Zernio API] Error ${response.status} consultando estado de cuenta ${accountId}`
      );
      return null;
    }

    const data = (await response.json()) as {
      phone?: {
        status?: string;
        displayPhoneNumber?: string;
      };
    };

    const phone = data.phone;
    const state =
      phone?.status === "CONNECTED" ? "CONNECTED" : "DISCONNECTED";

    return {
      state,
      ownerPhone: sanitizePhone(phone?.displayPhoneNumber),
    };
  } catch (error) {
    console.error("[Zernio API] Error consultando estado de cuenta:", error);
    return null;
  }
}
