import type { Barbershop } from "@prisma/client";
import { sendWhatsAppMessage } from "@/lib/evolution";
import { sendZernioMessage, sendZernioPayload } from "@/lib/zernio";
import {
  replyToPlainText,
  truncateText,
  type WhatsAppReply,
} from "@/lib/whatsapp-reply";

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

/**
 * Envía una respuesta estructurada. Para Zernio (Chechebarber) usa mensajes
 * interactivos nativos de WhatsApp; para Evolution hace fallback a texto plano.
 */
export async function sendBarbershopWhatsAppReply(params: {
  barbershop: WhatsAppSenderBarbershop;
  to: string;
  reply: WhatsAppReply;
}): Promise<void> {
  const { barbershop, to, reply } = params;

  if (!isZernioBarbershop(barbershop)) {
    await sendWhatsAppMessage({
      instance: barbershop.evolutionInstance,
      apiKey: barbershop.evolutionApiKey,
      to,
      message: replyToPlainText(reply),
    });
    return;
  }

  const accountId = barbershop.zernioAccountId;
  if (!accountId) {
    throw new Error(
      "La barbería está configurada con ZERNIO pero no tiene zernioAccountId"
    );
  }

  switch (reply.type) {
    case "text":
      await sendZernioPayload({ accountId, to, message: reply.text });
      return;

    case "buttons": {
      const buttons = reply.buttons.slice(0, 3);
      if (buttons.length === 0) {
        await sendZernioPayload({ accountId, to, message: reply.text });
        return;
      }
      await sendZernioPayload({
        accountId,
        to,
        message: truncateText(reply.text, 1024),
        buttons: buttons.map((button) => ({
          type: "postback" as const,
          title: truncateText(button.title, 20),
          payload: button.id,
        })),
      });
      return;
    }

    case "list": {
      let remainingRows = 10;
      const sections = reply.sections
        .map((section) => {
          const rows = section.rows.slice(0, remainingRows).map((row) => ({
            id: row.id,
            title: truncateText(row.title, 24),
            ...(row.description
              ? { description: truncateText(row.description, 72) }
              : {}),
          }));
          remainingRows -= rows.length;
          return {
            title: truncateText(section.title || "Opciones", 24),
            rows,
          };
        })
        .filter((section) => section.rows.length > 0);

      if (sections.length === 0) {
        await sendZernioPayload({ accountId, to, message: reply.text });
        return;
      }

      await sendZernioPayload({
        accountId,
        to,
        interactive: {
          type: "list",
          body: { text: truncateText(reply.text, 1024) },
          action: {
            button: truncateText(reply.buttonLabel, 20),
            sections,
          },
        },
      });
      return;
    }

    case "cta_url":
      await sendZernioPayload({
        accountId,
        to,
        interactive: {
          type: "cta_url",
          body: { text: truncateText(reply.text, 1024) },
          action: {
            name: "cta_url",
            parameters: {
              display_text: truncateText(reply.buttonLabel, 20),
              url: reply.url,
            },
          },
        },
      });
      return;

    case "carousel": {
      const cards = reply.cards.slice(0, 10);
      if (cards.length < 2) {
        await sendZernioPayload({ accountId, to, message: reply.text });
        return;
      }

      await sendZernioPayload({
        accountId,
        to,
        interactive: {
          type: "carousel",
          body: { text: truncateText(reply.text, 1024) },
          action: {
            cards: cards.map((card, index) => ({
              card_index: index,
              type: "cta_url",
              header: {
                type: "image",
                image: { link: card.imageUrl },
              },
              body: { text: truncateText(card.body, 1024) },
              action: {
                buttons: [
                  {
                    type: "quick_reply",
                    quick_reply: {
                      id: card.id,
                      title: truncateText(card.buttonLabel, 20),
                    },
                  },
                ],
              },
            })),
          },
        },
      });
      return;
    }
  }
}
