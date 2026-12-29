import { getProgressBar } from "@/lib/progress";
import { getTenantTerms } from "@/lib/tenant-dictionary";
import {
  buildCustomLoyaltyVisitMessage,
  parseLoyaltyTiers,
  resolveLoyaltyTiers,
} from "@/lib/loyalty";

interface ApprovalBarbershop {
  requiredCuts: number;
  loyaltyMode: string;
  vertical?: string | null;
  customTerms?: string | null;
  loyaltyTiers?: string | null;
}

interface ApprovalCustomer {
  cutsCount: number;
}

interface ApprovalProfile {
  cutsCount: number;
}

interface StaffMember {
  id: string;
  name: string;
}

export interface ApprovalServiceInfo {
  id: string;
  name: string;
  requiredCuts: number;
  cutsCount: number;
  isMultiService: boolean;
}

/**
 * Construye el mensaje de aprobación de check-in con el progreso de lealtad
 * y la siguiente pregunta (elegir barbero o calificar).
 * Se usa tanto al aprobar desde el panel (canal WhatsApp) como en el chat web.
 */
export function buildApprovalMessage(params: {
  barbershop: ApprovalBarbershop;
  customer: ApprovalCustomer;
  profile: ApprovalProfile | null;
  staffMembers: StaffMember[];
  staffId?: string | null;
  service?: ApprovalServiceInfo | null;
  options?: {
    progressStyle?: "classic" | "modern";
    staffPrompt?: "full" | "question" | "none";
  };
}): string {
  const { barbershop, customer, profile, staffMembers, staffId, service, options } = params;

  const alreadyHasStaff = !!staffId;
  const hasStaffOptions = staffMembers.length > 0 && !alreadyHasStaff;
  const progressStyle = options?.progressStyle ?? "classic";

  let message = "";

  if (service?.isMultiService) {
    // Negocio con 2+ servicios: el progreso es independiente por servicio
    const terms = getTenantTerms(barbershop.vertical, barbershop.customTerms);
    const requiredCuts = Math.max(1, service.requiredCuts);
    const cutsInCurrentCycle =
      service.cutsCount > 0 && service.cutsCount % requiredCuts === 0
        ? requiredCuts
        : service.cutsCount % requiredCuts;
    const progressBar = getProgressBar(cutsInCurrentCycle, requiredCuts, progressStyle);
    const remaining = requiredCuts - cutsInCurrentCycle;

    if (cutsInCurrentCycle >= requiredCuts) {
      message = `✂️ ¡Tu check-in ha sido aprobado!\n\n📋 Servicio: ${service.name}\nTu progreso: ${progressBar}\n\n🎉 ¡FELICIDADES! Completaste tus ${terms.rewardUnitPlural} de ${service.name} y ganaste tu premio. 🎁\n\n📌 *Reclama tu premio directamente en caja en tu próxima visita.*\n\n📌 *Asegúrate de guardarnos en tus contactos para que tus ${terms.rewardUnitPlural} se registren correctamente.*`;
    } else {
      message = `✂️ ¡Tu check-in ha sido aprobado!\n\n📋 Servicio: ${service.name}\nTu progreso: ${progressBar}\n\n¡Te faltan ${remaining} para tu premio de ${service.name}!\n\n📌 *Asegúrate de guardarnos en tus contactos para que tus ${terms.rewardUnitPlural} se registren correctamente.*`;
    }
  } else {
    const requiredCuts = barbershop.requiredCuts;
    const activeCutsCount =
      barbershop.loyaltyMode === "BY_ACCOUNT"
        ? customer.cutsCount
        : (profile?.cutsCount ?? customer.cutsCount);

    if (parseLoyaltyTiers(barbershop.loyaltyTiers) || barbershop.customTerms) {
      const terms = getTenantTerms(barbershop.vertical, barbershop.customTerms);
      const tiers = resolveLoyaltyTiers(barbershop);
      message = `${buildCustomLoyaltyVisitMessage({
        terms,
        tiers,
        cutsCount: activeCutsCount,
        approved: true,
      })}\n\n📌 *Asegúrate de guardarnos en tus contactos para que tus ${terms.rewardUnitPlural} se registren correctamente.*`;
    } else {
      const cutsInCurrentCycle =
        customer.cutsCount % requiredCuts === 0 && customer.cutsCount > 0
          ? requiredCuts
          : customer.cutsCount % requiredCuts;

      const progressBar = getProgressBar(cutsInCurrentCycle, requiredCuts, progressStyle);
      const remaining = requiredCuts - cutsInCurrentCycle;

      if (cutsInCurrentCycle >= requiredCuts) {
        message = `✂️ ¡Tu check-in ha sido aprobado!\n\nTu progreso: ${progressBar}\n\n🎉 ¡FELICIDADES! Has completado tus cortes y ganado tu RECOMPENSA GRATUITA. 🎁\n\n📌 *Reclama tu premio directamente en caja en tu próxima visita.* ¡Comparte la experiencia con tus amigos y recomendados para que ellos también aprovechen sus recompensas!\n\n📌 *Asegúrate de guardarnos en tus contactos para que tus cortes se registren correctamente.*`;
      } else {
        message = `✂️ ¡Tu check-in ha sido aprobado!\n\nTu progreso: ${progressBar}\n\n¡Te faltan ${remaining} cortes para tu premio!\n\n📌 *Asegúrate de guardarnos en tus contactos para que tus cortes se registren correctamente.*`;
      }
    }
  }

  if (hasStaffOptions) {
    if (options?.staffPrompt === "question") {
      message += `\n\nAntes de finalizar, ¿quién te atendió hoy?`;
    } else if (options?.staffPrompt !== "none") {
      const optionsText = staffMembers
        .map((s, idx) => `${idx + 1}. ${s.name}`)
        .join("\n");
      message += `\n\nAntes de finalizar, ¿quién te atendió hoy?\n\n${optionsText}\n\nResponde con el nombre o número.`;
    }
  } else {
    const assignedStaff = staffId
      ? staffMembers.find((s) => s.id === staffId)
      : null;
    if (service?.isMultiService) {
      message += assignedStaff
        ? `\n\nPor último, del 1 al 5, ¿cómo calificas tu servicio de ${service.name} con ${assignedStaff.name} hoy? ⭐`
        : `\n\nPor último, del 1 al 5, ¿cómo calificas tu servicio de ${service.name} hoy? ⭐`;
    } else {
      message += assignedStaff
        ? `\n\nPor último, del 1 al 5, ¿cómo calificas tu servicio con ${assignedStaff.name} hoy? ⭐`
        : `\n\nPor favor, responde del 1 al 5 para calificar la atención de hoy.`;
    }
  }

  return message;
}

/**
 * Versión compacta del mensaje de aprobación para WhatsApp interactivo
 * (solo Chechebarber/Zernio): menos texto, misma información clave.
 */
export function buildCompactApprovalMessage(params: {
  barbershop: ApprovalBarbershop;
  customer: ApprovalCustomer;
  profile: ApprovalProfile | null;
  staffMembers: StaffMember[];
  staffId?: string | null;
  service?: ApprovalServiceInfo | null;
}): string {
  const { barbershop, customer, profile, staffMembers, staffId, service } = params;
  const alreadyHasStaff = !!staffId;
  const hasStaffOptions = staffMembers.length > 0 && !alreadyHasStaff;
  const lines: string[] = ["✂️ ¡Check-in aprobado!", ""];

  if (service?.isMultiService) {
    const requiredCuts = Math.max(1, service.requiredCuts);
    const cutsInCurrentCycle =
      service.cutsCount > 0 && service.cutsCount % requiredCuts === 0
        ? requiredCuts
        : service.cutsCount % requiredCuts;
    const progressBar = getProgressBar(
      cutsInCurrentCycle,
      requiredCuts,
      "modern"
    );
    const remaining = requiredCuts - cutsInCurrentCycle;

    lines.push(`📋 ${service.name}`);
    lines.push(`📊 ${progressBar}`);
    lines.push(
      remaining > 0
        ? `Te faltan ${remaining} para tu premio.`
        : "🎉 ¡Premio listo! Reclámalo en caja."
    );
  } else {
    const requiredCuts = Math.max(1, barbershop.requiredCuts);
    const activeCutsCount =
      barbershop.loyaltyMode === "BY_ACCOUNT"
        ? customer.cutsCount
        : (profile?.cutsCount ?? customer.cutsCount);

    if (parseLoyaltyTiers(barbershop.loyaltyTiers) || barbershop.customTerms) {
      const terms = getTenantTerms(barbershop.vertical, barbershop.customTerms);
      const tiers = resolveLoyaltyTiers(barbershop);
      const nextTier = tiers.find((tier) => tier.threshold > activeCutsCount);
      lines.push(`🎁 ${activeCutsCount} ${terms.rewardUnitPlural}`);
      lines.push(
        nextTier
          ? `Próximo beneficio: ${nextTier.label}`
          : "🎉 ¡Premio listo! Reclámalo en caja."
      );
    } else {
      const cutsInCurrentCycle =
        customer.cutsCount % requiredCuts === 0 && customer.cutsCount > 0
          ? requiredCuts
          : customer.cutsCount % requiredCuts;
      const progressBar = getProgressBar(
        cutsInCurrentCycle,
        requiredCuts,
        "modern"
      );
      const remaining = requiredCuts - cutsInCurrentCycle;

      lines.push(`📊 ${progressBar}`);
      lines.push(
        remaining > 0
          ? `Te faltan ${remaining} cortes para tu premio.`
          : "🎉 ¡Premio listo! Reclámalo en caja."
      );
    }
  }

  lines.push("");
  if (hasStaffOptions) {
    lines.push("¿Quién te atendió hoy?");
  } else {
    const assignedStaff = staffId
      ? staffMembers.find((s) => s.id === staffId)
      : null;
    lines.push(
      assignedStaff
        ? `⭐ ¿Cómo calificas tu servicio con ${assignedStaff.name}?`
        : "⭐ ¿Cómo calificas la atención de hoy?"
    );
  }

  return lines.join("\n");
}
