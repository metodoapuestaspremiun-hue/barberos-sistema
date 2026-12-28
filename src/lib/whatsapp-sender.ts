import type { Barbershop } from "@prisma/client";
import { sendWhatsAppMessage } from "@/lib/evolution";
import { sendZernioMessage } from "@/lib/zernio";

export type WhatsAppSenderBarbershop = Pick<
  Barbershop,
  | "whatsappProvider"
  | "evolutionInstance"
  | "evolutionApiKey"
  | "zernioAccountId"
>;

export function isZernioBarbershop(
  barbershop: Pick<Barbershop, "whatsappProvider">
): boolean {
  return barbershop.whatsappProvider === "ZERNIO";
}

export async function sendBarbershopWhatsAppMessage(params: {
  barbershop: WhatsAppSenderBarbershop;
  to: string;
  message: string;
}): Promise<void> {
  const { barbershop, to, message } = params;

  if (isZernioBarbershop(barbershop)) {
    if (!barbershop.zernioAccountId) {
      throw new Error(
        `La barbería está configurada con ZERNIO pero no tiene zernioAccountId`
      );
    }

    await sendZernioMessage({
      accountId: barbershop.zernioAccountId,
      to,
      message,
    });
    return;
  }

  await sendWhatsAppMessage({
    instance: barbershop.evolutionInstance,
    apiKey: barbershop.evolutionApiKey,
    to,
    message,
  });
}
