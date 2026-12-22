import axios from "axios";

const EVOLUTION_API_URL = process.env.EVOLUTION_API_URL;
const EVOLUTION_API_KEY = process.env.EVOLUTION_API_KEY;

interface SendMessageParams {
  instance: string;
  apiKey: string;
  to: string;
  message: string;
}

export async function sendWhatsAppMessage({
  instance,
  apiKey,
  to,
  message,
}: SendMessageParams): Promise<void> {
  const url = `${EVOLUTION_API_URL}/message/sendText/${instance}`;
  const number = to.replace(/\D/g, "");

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await axios.post(
        url,
        {
          number,
          text: message,
          textMessage: {
            text: message,
          },
        },
        {
          headers: {
            apikey: apiKey || EVOLUTION_API_KEY,
            "Content-Type": "application/json",
          },
          timeout: 15000, // 15 segundos máximo por intento
        }
      );
      return; // Éxito
    } catch (error) {
      const axiosError = error as { response?: { data?: unknown }; message?: string };
      console.error(`[Evolution API] Intento ${attempt} fallido al enviar mensaje:`, axiosError.message ?? error);
      if (attempt === 2) {
        if (axiosError.response?.data) {
          console.error("[Evolution API] Response data:", JSON.stringify(axiosError.response.data, null, 2));
        }
        throw error;
      }
      // Esperar 1 segundo antes de reintentar
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

/**
 * Crea una instancia dinámica en Evolution API
 */
export async function createEvolutionInstance(instanceName: string): Promise<boolean> {
  try {
    const url = `${EVOLUTION_API_URL}/instance/create`;
    const response = await axios.post(
      url,
      {
        instanceName,
        token: "",
        qrcode: true,
        integration: "WHATSAPP-BAILEYS",
      },
      {
        headers: {
          apikey: EVOLUTION_API_KEY,
          "Content-Type": "application/json",
        },
      }
    );
    return response.status === 201 || response.status === 200;
  } catch (error: any) {
    // Si la instancia ya existe (409 Conflict o 403 Forbidden con "already in use"), se considera exitoso
    const status = error.response?.status;
    const message = JSON.stringify(error.response?.data || "");
    if (status === 409 || (status === 403 && message.includes("already in use"))) {
      console.log(`[Evolution API] Instance ${instanceName} already exists. Continuing...`);
      return true;
    }
    console.error("[Evolution API] Error creating instance:", error.response?.data || error.message);
    return false;
  }
}

/**
 * Configura el webhook para una instancia específica en Evolution API
 */
export async function configureEvolutionWebhook(instanceName: string, webhookUrl: string): Promise<boolean> {
  try {
    const url = `${EVOLUTION_API_URL}/webhook/set/${instanceName}`;
    // Evolution API v2.x acepta payload FLAT (sin wrapper { webhook: {} })
    // Los campos anidados se ignoran silenciosamente en esta versión.
    const response = await axios.post(
      url,
      {
        webhook: {
          enabled: true,
          url: webhookUrl,
          byEvents: false,
          base64: false,
          events: [
            "MESSAGES_UPSERT",
            "CONNECTION_UPDATE"
          ],
        },
      },
      {
        headers: {
          apikey: EVOLUTION_API_KEY,
          "Content-Type": "application/json",
        },
      }
    );
    return response.status === 200 || response.status === 201;
  } catch (error: any) {
    console.error("[Evolution API] Error configuring webhook:", error.response?.data || error.message);
    return false;
  }
}

/**
 * Obtiene el código QR fresco para la instancia en formato base64/JSON con reintentos para máxima estabilidad
 */
export async function getFreshQR(instanceName: string): Promise<{ qrcode?: string; code?: string; success: boolean }> {
  const url = `${EVOLUTION_API_URL}/instance/connect/${instanceName}`;
  
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await axios.get(url, {
        headers: {
          apikey: EVOLUTION_API_KEY,
        },
        timeout: 12000, // 12 segundos para dar suficiente margen al VPS
      });

      const data = response.data;
      const base64 = data?.base64 || data?.qrcode?.base64 || data?.code;

      if (base64) {
        // Asegurar prefijo data:image/png;base64, si viene raw
        const formattedQr = base64.startsWith("data:") ? base64 : `data:image/png;base64,${base64}`;
        return { qrcode: formattedQr, code: data?.pairingCode || data?.code, success: true };
      }

      // Si no devolvió QR en este intento, esperar 1 segundo y reintentar
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    } catch (error: any) {
      console.error(`[Evolution API] Intento ${attempt} fallido obteniendo QR:`, error.response?.data || error.message);
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  return { success: false };
}

const instanceDetailsCache = new Map<
  string,
  { state: string; ownerPhone: string | null; expiresAt: number }
>();
const INSTANCE_DETAILS_CACHE_MS = 8000;

/**
 * Obtiene el estado de conexión y el número conectado (ownerJid) de la instancia.
 * Cachea por unos segundos para evitar llamadas repetidas al refrescar el panel.
 */
export function invalidateEvolutionInstanceDetails(instanceName: string) {
  instanceDetailsCache.delete(instanceName);
}

export async function getEvolutionInstanceDetails(
  instanceName: string,
  forceRefresh = false
): Promise<{ state: string; ownerPhone: string | null }> {
  const cached = instanceDetailsCache.get(instanceName);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return { state: cached.state, ownerPhone: cached.ownerPhone };
  }

  try {
    // connectionState devuelve el estado real del socket; fetchInstances puede quedar
    // con un "connecting" zombie después de una desconexión manual.
    const stateResponse = await axios.get(
      `${EVOLUTION_API_URL}/instance/connectionState/${instanceName}`,
      {
        headers: {
          apikey: EVOLUTION_API_KEY,
        },
        timeout: 8000,
      }
    );
    const state =
      stateResponse.data?.instance?.state ||
      stateResponse.data?.state ||
      "DISCONNECTED";

    let ownerPhone: string | null = null;
    if (state === "open" || state === "connected") {
      try {
        const detailsResponse = await axios.get(
          `${EVOLUTION_API_URL}/instance/fetchInstances?instanceName=${instanceName}`,
          {
            headers: {
              apikey: EVOLUTION_API_KEY,
            },
            timeout: 8000,
          }
        );
        const inst = Array.isArray(detailsResponse.data)
          ? detailsResponse.data[0]
          : detailsResponse.data;
        ownerPhone = inst?.ownerJid
          ? inst.ownerJid.replace(/@.*$/, "").replace(/\D/g, "")
          : null;
      } catch {
        ownerPhone = null;
      }
    }

    const result = { state, ownerPhone };
    instanceDetailsCache.set(instanceName, {
      ...result,
      expiresAt: Date.now() + INSTANCE_DETAILS_CACHE_MS,
    });
    return result;
  } catch (error: any) {
    console.error("[Evolution API] Error getting instance details:", error.response?.data || error.message);
    return { state: "DISCONNECTED", ownerPhone: null };
  }
}

/**
 * Obtiene el estado de conexión de la instancia (compatibilidad hacia atrás)
 */
export async function getEvolutionStatus(instanceName: string): Promise<string> {
  const details = await getEvolutionInstanceDetails(instanceName);
  return details.state;
}

/**
 * Elimina una instancia de Evolution API
 */
export async function deleteEvolutionInstance(instanceName: string): Promise<boolean> {
  try {
    const url = `${EVOLUTION_API_URL}/instance/delete/${instanceName}`;
    await axios.delete(url, {
      headers: {
        apikey: EVOLUTION_API_KEY,
      },
    });
    console.log(`[Evolution API] Instance ${instanceName} deleted successfully.`);
    return true;
  } catch (error: any) {
    console.error("[Evolution API] Error deleting instance:", error.response?.data || error.message);
    return false;
  }
}

