import { after } from "next/server";
import webpush from "web-push";
import { prisma } from "@/lib/prisma";
import { getTenantTerms } from "@/lib/tenant-dictionary";

if (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    "mailto:soporte@barberosoftware.com",
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
}

/**
 * Envía (en segundo plano, después de responder) la notificación push a los
 * barberos suscritos cuando un cliente hace check-in.
 * Se comparte entre el webhook de WhatsApp y el chat web de respaldo.
 */
export function notifyNewCheckInAfterResponse(params: {
  barbershopId: string;
  customerName: string | null;
  whatsapp: string;
  vertical: string | null;
  customTerms: string | null;
}) {
  const { barbershopId, customerName, whatsapp, vertical, customTerms } = params;

  after(async () => {
    try {
      const subs = await prisma.pushSubscription.findMany({
        where: { barbershopId },
      });
      if (subs.length === 0) return;

      const terms = getTenantTerms(vertical, customTerms);
      const isLubricadora = terms.businessTypeName.toLowerCase().includes("lubricadora");
      const icon = isLubricadora
        ? "🔧"
        : (vertical || "").toUpperCase() === "GABINETE" ||
          (vertical || "").toUpperCase() === "SALON" ||
          (vertical || "").toUpperCase() === "ESTILISTA"
        ? "💅"
        : (vertical || "").toUpperCase() === "NEGOCIO"
        ? "🏪"
        : "✂️";
      const pushPayload = JSON.stringify({
        title: `${icon} ¡Nuevo Check-In!`,
        body: `El cliente "${customerName || "Cliente Frecuente"}" (+${whatsapp}) ha solicitado registrar su ${terms.rewardUnitSingular}.`,
        url: "/panel",
      });

      await Promise.all(
        subs.map(async (sub) => {
          try {
            await webpush.sendNotification(
              {
                endpoint: sub.endpoint,
                keys: {
                  p256dh: sub.p256dh,
                  auth: sub.auth,
                },
              },
              pushPayload
            );
          } catch (err) {
            const pushError = err as { message?: string; statusCode?: number };
            console.error("[WebPush] Fallo al notificar a endpoint:", sub.endpoint, pushError.message);
            if (pushError.statusCode === 410 || pushError.statusCode === 404) {
              await prisma.pushSubscription
                .delete({ where: { id: sub.id } })
                .catch(() => {});
            }
          }
        })
      );
    } catch (e) {
      console.error("[WebPush] Error buscando suscripciones:", e);
    }
  });
}
