export type BusinessVertical = "BARBERIA" | "GABINETE" | "SALON" | "NEGOCIO" | "ESTILISTA";

export interface TenantTerms {
  brandName: string;
  businessTypeName: string;
  businessTypePlural: string;
  staffTitle: string;
  staffSingular: string;
  rewardUnitSingular: string;
  rewardUnitPlural: string;
  actionButtonText: string;
  heroImage: string;
  dashboardImageReputacion?: string;
  dashboardImageClientes?: string;
  dashboardImageRetencion?: string;
  dashboardImageRecupera?: string;
  accentColor: string;
  accentColorClass: string;
  accentBorderClass: string;
  accentBgClass: string;
  /** true cuando el negocio tiene un color de acento propio configurado */
  hasCustomAccent: boolean;
}

export type TenantTermsOverrides = Partial<
  Pick<
    TenantTerms,
    | "rewardUnitSingular"
    | "rewardUnitPlural"
    | "actionButtonText"
    | "staffTitle"
    | "staffSingular"
    | "businessTypeName"
    | "businessTypePlural"
    | "brandName"
    | "accentColor"
    | "heroImage"
    | "dashboardImageReputacion"
    | "dashboardImageClientes"
    | "dashboardImageRetencion"
    | "dashboardImageRecupera"
  >
>;

const OVERRIDABLE_TERM_KEYS: Array<keyof TenantTermsOverrides> = [
  "rewardUnitSingular",
  "rewardUnitPlural",
  "actionButtonText",
  "staffTitle",
  "staffSingular",
  "businessTypeName",
  "businessTypePlural",
  "brandName",
  "accentColor",
  "heroImage",
  "dashboardImageReputacion",
  "dashboardImageClientes",
  "dashboardImageRetencion",
  "dashboardImageRecupera",
];

export function parseCustomTerms(
  raw?: string | TenantTermsOverrides | null
): TenantTermsOverrides {
  if (!raw) return {};

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {};
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

  const source = parsed as Record<string, unknown>;
  const overrides: TenantTermsOverrides = {};
  for (const key of OVERRIDABLE_TERM_KEYS) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) {
      overrides[key] = value.trim();
    }
  }
  return overrides;
}

export function getTenantTerms(
  vertical?: string | null,
  customTerms?: string | TenantTermsOverrides | null
): TenantTerms {
  const v = (vertical || "BARBERIA").toUpperCase() as BusinessVertical;
  let base: Omit<TenantTerms, "hasCustomAccent">;

  if (v === "ESTILISTA") {
    base = {
      brandName: "EstilistaOS",
      businessTypeName: "Estudio de Belleza",
      businessTypePlural: "Estudios de Belleza",
      staffTitle: "Estilistas",
      staffSingular: "Estilista",
      rewardUnitSingular: "servicio",
      rewardUnitPlural: "servicios",
      actionButtonText: "REGISTRAR SERVICIO",
      heroImage: "https://images.unsplash.com/photo-1560066984-138dadb4c035?w=1600&q=80",
      accentColor: "#FE889F",
      accentColorClass: "text-[#FE889F]",
      accentBorderClass: "border-[#FE889F]",
      accentBgClass: "bg-[#FE889F]",
    };
  } else if (v === "GABINETE" || v === "SALON") {
    base = {
      brandName: "GabineteOS",
      businessTypeName: "Gabinete de Belleza",
      businessTypePlural: "Gabinetes",
      staffTitle: "Especialistas",
      staffSingular: "Especialista",
      rewardUnitSingular: "servicio",
      rewardUnitPlural: "servicios",
      actionButtonText: "REGISTRAR SERVICIO",
      heroImage: "https://images.unsplash.com/photo-1560066984-138dadb4c035?w=1600&q=80",
      accentColor: "#FE889F",
      accentColorClass: "text-[#FE889F]",
      accentBorderClass: "border-[#FE889F]",
      accentBgClass: "bg-[#FE889F]",
    };
  } else if (v === "NEGOCIO") {
    base = {
      brandName: "NegocioOS",
      businessTypeName: "Negocio / Comercio",
      businessTypePlural: "Negocios",
      staffTitle: "Colaboradores",
      staffSingular: "Colaborador",
      rewardUnitSingular: "visita",
      rewardUnitPlural: "visitas",
      actionButtonText: "REGISTRAR VISITA",
      heroImage: "https://images.unsplash.com/photo-1556742049-0a67c57750c9?w=1600&q=80",
      accentColor: "#38bdf8",
      accentColorClass: "text-[#38bdf8]",
      accentBorderClass: "border-[#38bdf8]",
      accentBgClass: "bg-[#38bdf8]",
    };
  } else {
    // Default: BARBERIA
    base = {
      brandName: "BarberOS",
      businessTypeName: "Barbería",
      businessTypePlural: "Barberías",
      staffTitle: "Barberos",
      staffSingular: "Barbero",
      rewardUnitSingular: "corte",
      rewardUnitPlural: "cortes",
      actionButtonText: "REGISTRAR CORTE",
      heroImage: "https://images.unsplash.com/photo-1599351431202-1e0f0137899a?w=1600&q=80",
      accentColor: "#d97644",
      accentColorClass: "text-[#d97644]",
      accentBorderClass: "border-[#d97644]",
      accentBgClass: "bg-[#d97644]",
    };
  }

  const overrides = parseCustomTerms(customTerms);
  return {
    ...base,
    ...overrides,
    hasCustomAccent: Boolean(overrides.accentColor),
  };
}

export function capitalizeFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
