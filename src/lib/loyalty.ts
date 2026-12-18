import { getTenantTerms, capitalizeFirst, type TenantTerms } from "@/lib/tenant-dictionary";
import { getProgressBar } from "@/lib/progress";

export interface LoyaltyTier {
  threshold: number;
  label: string;
  shortLabel?: string;
}

export interface LoyaltyRedemptionLike {
  id?: string;
  cutsAtRedemption: number;
  rewardThreshold?: number | null;
  rewardLabel?: string | null;
  redeemedAt: Date | string;
}

export interface LoyaltyBarbershopShape {
  requiredCuts: number;
  vertical?: string | null;
  customTerms?: string | null;
  loyaltyTiers?: string | null;
}

export function parseLoyaltyTiers(raw?: string | null): LoyaltyTier[] | null {
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;

    const tiers: LoyaltyTier[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const threshold = Number((item as { threshold?: unknown }).threshold);
      const label = String((item as { label?: unknown }).label ?? "").trim();
      const shortLabelRaw = (item as { shortLabel?: unknown }).shortLabel;
      const shortLabel =
        typeof shortLabelRaw === "string" && shortLabelRaw.trim()
          ? shortLabelRaw.trim()
          : undefined;
      if (!Number.isFinite(threshold) || threshold <= 0 || !label) continue;
      tiers.push({ threshold: Math.floor(threshold), label, shortLabel });
    }
    tiers.sort((a, b) => a.threshold - b.threshold);

    if (tiers.length === 0) return null;

    // Evitar niveles duplicados por umbral
    const unique = new Map<number, LoyaltyTier>();
    tiers.forEach((tier) => {
      if (!unique.has(tier.threshold)) unique.set(tier.threshold, tier);
    });
    return Array.from(unique.values());
  } catch {
    return null;
  }
}

export function hasCustomLoyaltyTiers(raw?: string | null): boolean {
  return parseLoyaltyTiers(raw) !== null;
}

export function getDefaultRewardLabel(terms: TenantTerms): string {
  const singular = terms.rewardUnitSingular.toLowerCase();
  const capitalized = capitalizeFirst(terms.rewardUnitSingular);
  if (singular === "visita") return `${capitalized} Gratuita`;
  if (singular === "servicio") return `${capitalized} Gratuito`;
  return `${capitalized} Gratuito`;
}

export function resolveLoyaltyTiers(barbershop: LoyaltyBarbershopShape): LoyaltyTier[] {
  const customTiers = parseLoyaltyTiers(barbershop.loyaltyTiers);
  if (customTiers && customTiers.length > 0) return customTiers;

  const terms = getTenantTerms(barbershop.vertical, barbershop.customTerms);
  const threshold = Math.max(1, barbershop.requiredCuts || 5);
  const label = getDefaultRewardLabel(terms);
  return [{ threshold, label, shortLabel: label }];
}

export function getFinalThreshold(tiers: LoyaltyTier[]): number {
  return tiers.reduce((max, tier) => Math.max(max, tier.threshold), 1);
}

export function getProgressInCycle(cutsCount: number, finalThreshold: number): number {
  if (cutsCount <= 0) return 0;
  return Math.min(cutsCount, finalThreshold);
}

/**
 * Devuelve los umbrales ya reclamados en el ciclo actual.
 * Los registros legacy sin rewardThreshold se asocian al umbral final (que reinicia el ciclo).
 */
export function getClaimedThresholdsInCurrentCycle(
  redemptions: LoyaltyRedemptionLike[],
  tiers: LoyaltyTier[]
): Set<number> {
  const finalThreshold = getFinalThreshold(tiers);
  let lastCycleResetTime = 0;

  for (const redemption of redemptions) {
    const threshold = redemption.rewardThreshold ?? finalThreshold;
    if (threshold >= finalThreshold) {
      const time = new Date(redemption.redeemedAt).getTime();
      if (Number.isFinite(time) && time > lastCycleResetTime) {
        lastCycleResetTime = time;
      }
    }
  }

  const claimed = new Set<number>();
  for (const redemption of redemptions) {
    const threshold = redemption.rewardThreshold ?? finalThreshold;
    const time = new Date(redemption.redeemedAt).getTime();
    if (Number.isFinite(time) ? time > lastCycleResetTime : false) {
      claimed.add(threshold);
    }
  }
  return claimed;
}

export function getAvailableTiers(
  cutsCount: number,
  redemptions: LoyaltyRedemptionLike[],
  tiers: LoyaltyTier[]
): LoyaltyTier[] {
  const claimed = getClaimedThresholdsInCurrentCycle(redemptions, tiers);
  return tiers.filter(
    (tier) => cutsCount >= tier.threshold && !claimed.has(tier.threshold)
  );
}

export function getNextLockedTier(
  cutsCount: number,
  redemptions: LoyaltyRedemptionLike[],
  tiers: LoyaltyTier[]
): LoyaltyTier | null {
  const claimed = getClaimedThresholdsInCurrentCycle(redemptions, tiers);
  return (
    tiers.find(
      (tier) => tier.threshold > cutsCount && !claimed.has(tier.threshold)
    ) ?? null
  );
}

export function formatOrdinal(n: number): string {
  return `${n}.º`;
}

export function getBenefitSummary(tiers: LoyaltyTier[], terms: TenantTerms): string {
  const customTiers = tiers.length > 1;
  if (!customTiers) {
    return `${terms.rewardUnitPlural} gratis`;
  }
  return tiers
    .map(
      (tier) =>
        `${tier.label} al ${formatOrdinal(tier.threshold)} ${terms.rewardUnitSingular}`
    )
    .join(" y ");
}

export function buildWelcomeBenefitText(tiers: LoyaltyTier[], terms: TenantTerms): string {
  if (tiers.length <= 1) {
    return `comenzar a acumular ${terms.rewardUnitPlural} gratis`;
  }
  return `comenzar a acumular ${terms.rewardUnitPlural}: ${getBenefitSummary(tiers, terms)}`;
}

/**
 * Mensaje de WhatsApp para negocios con niveles de beneficio personalizados.
 * Ej: SumaQ (30% al 5.º servicio, 60% al 10.º servicio).
 */
export function buildCustomLoyaltyVisitMessage({
  terms,
  tiers,
  cutsCount,
  approved = false,
}: {
  terms: TenantTerms;
  tiers: LoyaltyTier[];
  cutsCount: number;
  approved?: boolean;
}): string {
  const finalThreshold = getFinalThreshold(tiers);
  const progressCount =
    cutsCount > 0 ? ((cutsCount - 1) % finalThreshold) + 1 : 0;
  const progressBar = getProgressBar(progressCount, finalThreshold);
  const reachedTier = tiers.find((tier) => tier.threshold === progressCount) ?? null;
  const nextTier =
    tiers.find((tier) => tier.threshold > progressCount) ?? null;
  const unitSingular = terms.rewardUnitSingular.toLowerCase();
  const unitPlural = terms.rewardUnitPlural.toLowerCase();
  const header = approved
    ? `✨ ¡Tu check-in ha sido aprobado!`
    : `✨ ¡${capitalizeFirst(unitSingular)} registrado!`;

  if (reachedTier) {
    const isFinal = reachedTier.threshold === finalThreshold;
    const lines = [
      header,
      "",
      `Tu progreso: ${progressBar}`,
      "",
      `🎉 ¡FELICIDADES! Ganaste: ${reachedTier.label} 🎁`,
      "",
      `📌 *Reclámalo en caja en tu próxima visita.*`,
    ];

    if (!isFinal && nextTier) {
      lines.push(
        "",
        `Sigue sumando ${unitPlural}: tu próximo beneficio es ${nextTier.label} al ${formatOrdinal(nextTier.threshold)} ${unitSingular}.`
      );
    } else if (isFinal) {
      lines.push(
        "",
        `¡Completaste tu tarjeta de ${unitPlural}! Al reclamarlo, tu tarjeta inicia de nuevo.`
      );
    }

    return lines.join("\n");
  }

  const lines = [
    header,
    "",
    `Tu progreso: ${progressBar}`,
  ];

  if (nextTier) {
    const remaining = Math.max(0, nextTier.threshold - progressCount);
    lines.push(
      "",
      `Próximo beneficio: ${nextTier.label} al ${formatOrdinal(nextTier.threshold)} ${unitSingular}. Te faltan ${remaining} ${unitPlural}.`
    );
  }

  return lines.join("\n");
}
