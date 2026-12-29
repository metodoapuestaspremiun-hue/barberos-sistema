export type WhatsAppReplyButton = {
  id: string;
  title: string;
};

export type WhatsAppReplyRow = {
  id: string;
  title: string;
  description?: string;
};

export type WhatsAppReplySection = {
  title?: string;
  rows: WhatsAppReplyRow[];
};

export type WhatsAppReply =
  | { type: "text"; text: string }
  | { type: "buttons"; text: string; buttons: WhatsAppReplyButton[] }
  | {
      type: "list";
      text: string;
      buttonLabel: string;
      sections: WhatsAppReplySection[];
    }
  | { type: "cta_url"; text: string; buttonLabel: string; url: string }
  | {
      type: "carousel";
      text: string;
      cards: Array<{
        id: string;
        body: string;
        imageUrl: string;
        buttonLabel: string;
      }>;
    };

export const STAFF_ID_PREFIX = "staff_";
export const RATING_ID_PREFIX = "rating_";

export function truncateText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function buildStaffListReply(
  body: string,
  staffMembers: Array<{ id: string; name: string }>
): WhatsAppReply {
  const rows: WhatsAppReplyRow[] = staffMembers.slice(0, 10).map((staff) => ({
    id: `${STAFF_ID_PREFIX}${staff.id}`,
    title: truncateText(staff.name, 24),
  }));

  return {
    type: "list",
    text: truncateText(body, 1024),
    buttonLabel: "Elegir barbero",
    sections: [{ title: "Barberos", rows }],
  };
}

export function buildStaffCarouselReply(
  body: string,
  staffMembers: Array<{ id: string; name: string; imageUrl: string }>
): WhatsAppReply {
  return {
    type: "carousel",
    text: truncateText(body, 1024),
    cards: staffMembers.slice(0, 10).map((staff) => ({
      id: `${STAFF_ID_PREFIX}${staff.id}`,
      body: `*${truncateText(staff.name, 60)}*`,
      imageUrl: staff.imageUrl,
      buttonLabel: "Elegir",
    })),
  };
}

export function buildRatingListReply(body: string): WhatsAppReply {
  return {
    type: "list",
    text: truncateText(body, 1024),
    buttonLabel: "Calificar",
    sections: [
      {
        title: "Calificación",
        rows: [
          { id: `${RATING_ID_PREFIX}5`, title: "⭐⭐⭐⭐⭐ 5", description: "Excelente" },
          { id: `${RATING_ID_PREFIX}4`, title: "⭐⭐⭐⭐ 4", description: "Muy bueno" },
          { id: `${RATING_ID_PREFIX}3`, title: "⭐⭐⭐ 3", description: "Bueno" },
          { id: `${RATING_ID_PREFIX}2`, title: "⭐⭐ 2", description: "Regular" },
          { id: `${RATING_ID_PREFIX}1`, title: "⭐ 1", description: "Malo" },
        ],
      },
    ],
  };
}

export function parseStaffInteractiveId(interactiveId: string | null | undefined): string | null {
  if (!interactiveId || !interactiveId.startsWith(STAFF_ID_PREFIX)) return null;
  const id = interactiveId.slice(STAFF_ID_PREFIX.length);
  return id || null;
}

export function parseRatingInteractiveId(interactiveId: string | null | undefined): number | null {
  if (!interactiveId || !interactiveId.startsWith(RATING_ID_PREFIX)) return null;
  const rating = parseInt(interactiveId.slice(RATING_ID_PREFIX.length), 10);
  return Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null;
}

/**
 * Convierte una respuesta estructurada a texto plano para proveedores que no
 * soportan mensajes interactivos (Evolution API, webchat, etc.).
 */
export function replyToPlainText(reply: WhatsAppReply): string {
  switch (reply.type) {
    case "text":
      return reply.text;
    case "buttons":
      return `${reply.text}\n\n${reply.buttons
        .map((button, index) => `${index + 1}. ${button.title}`)
        .join("\n")}`;
    case "list": {
      const rows = reply.sections.flatMap((section) => section.rows);
      return `${reply.text}\n\n${rows
        .map((row, index) => `${index + 1}. ${row.title}${row.description ? ` - ${row.description}` : ""}`)
        .join("\n")}`;
    }
    case "cta_url":
      return `${reply.text}\n\n👉 ${reply.url}`;
    case "carousel":
      return `${reply.text}\n\n${reply.cards
        .map((card, index) => `${index + 1}. ${card.body.replace(/\*/g, "")}`)
        .join("\n")}`;
  }
}
