"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  getTenantTerms,
  parseCustomTerms,
  type TenantTermsOverrides,
} from "@/lib/tenant-dictionary";
import { parseLoyaltyTiers } from "@/lib/loyalty";

interface TierForm {
  threshold: string;
  label: string;
  shortLabel: string;
}

interface ServiceForm {
  id?: string;
  name: string;
  requiredCuts: number;
}

interface SettingsProps {
  initialData: {
    riskThresholdNormal: number;
    riskThresholdAt: number;
    loyaltyMode: string;
    visitDurationMin: number | null;
    businessInfo: string | null;
    requiredCuts: number;
    vertical?: string | null;
    customTerms?: string | null;
    loyaltyTiers?: string | null;
    allowTransfers?: boolean;
    services?: { id: string; name: string; requiredCuts: number }[];
  };
  isPremium: boolean;
}

export default function ConfigForm({ initialData, isPremium }: SettingsProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initialBaseTerms = getTenantTerms(initialData.vertical);
  const initialCustomTerms = parseCustomTerms(initialData.customTerms);
  const initialTiers = parseLoyaltyTiers(initialData.loyaltyTiers) ?? [];

  const [formData, setFormData] = useState({
    riskThresholdNormal: initialData.riskThresholdNormal,
    riskThresholdAt: initialData.riskThresholdAt,
    loyaltyMode: initialData.loyaltyMode,
    visitDurationMin: initialData.visitDurationMin || "",
    businessInfo: initialData.businessInfo || "",
    requiredCuts: initialData.requiredCuts,
    vertical: initialData.vertical || "BARBERIA",
    rewardUnitSingular:
      initialCustomTerms.rewardUnitSingular || initialBaseTerms.rewardUnitSingular,
    rewardUnitPlural:
      initialCustomTerms.rewardUnitPlural || initialBaseTerms.rewardUnitPlural,
    accentColor:
      initialCustomTerms.accentColor || initialBaseTerms.accentColor,
    allowTransfers: initialData.allowTransfers ?? true,
  });

  const [tiers, setTiers] = useState<TierForm[]>(
    initialTiers.map((tier) => ({
      threshold: String(tier.threshold),
      label: tier.label,
      shortLabel: tier.shortLabel || "",
    }))
  );

  const [services, setServices] = useState<ServiceForm[]>(
    initialData.services && initialData.services.length > 0
      ? initialData.services.map((svc) => ({
          id: svc.id,
          name: svc.name,
          requiredCuts: svc.requiredCuts,
        }))
      : [
          {
            name: "Servicio general",
            requiredCuts: initialData.requiredCuts,
          },
        ]
  );

  const verticalBaseTerms = getTenantTerms(formData.vertical);
  const accentChanged =
    formData.accentColor.toLowerCase() !== verticalBaseTerms.accentColor.toLowerCase();
  const formOverrides: TenantTermsOverrides = {
    rewardUnitSingular:
      formData.rewardUnitSingular.trim() || verticalBaseTerms.rewardUnitSingular,
    rewardUnitPlural:
      formData.rewardUnitPlural.trim() || verticalBaseTerms.rewardUnitPlural,
  };
  if (
    formOverrides.rewardUnitSingular !== verticalBaseTerms.rewardUnitSingular ||
    formOverrides.rewardUnitPlural !== verticalBaseTerms.rewardUnitPlural
  ) {
    formOverrides.actionButtonText = `REGISTRAR ${formOverrides.rewardUnitSingular!.toUpperCase()}`;
  }
  if (initialCustomTerms.accentColor || accentChanged) {
    formOverrides.accentColor = formData.accentColor;
  }
  const terms = getTenantTerms(formData.vertical, formOverrides);
  const hasCustomLoyaltyTiers = tiers.length > 0;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccess(false);

    try {
      const requiredCutsValue = parseInt(formData.requiredCuts.toString());
      const singular = formData.rewardUnitSingular.trim() || verticalBaseTerms.rewardUnitSingular;
      const plural = formData.rewardUnitPlural.trim() || verticalBaseTerms.rewardUnitPlural;

      const unitChanged =
        singular !== verticalBaseTerms.rewardUnitSingular ||
        plural !== verticalBaseTerms.rewardUnitPlural;
      let customTermsPayload: TenantTermsOverrides | null = null;
      if (unitChanged || initialData.customTerms || accentChanged) {
        customTermsPayload = {
          ...initialCustomTerms,
          rewardUnitSingular: singular,
          rewardUnitPlural: plural,
          actionButtonText: `REGISTRAR ${singular.toUpperCase()}`,
          ...(initialCustomTerms.accentColor || accentChanged
            ? { accentColor: formData.accentColor }
            : {}),
        };
      }

      const cleanedTiers = tiers.map((tier) => {
        const threshold = parseInt(tier.threshold, 10);
        if (!Number.isFinite(threshold) || threshold < 1) {
          throw new Error("Cada beneficio debe tener una cantidad de servicios válida.");
        }
        if (!tier.label.trim()) {
          throw new Error("Cada beneficio debe tener un nombre (ej: 30% de descuento).");
        }
        return {
          threshold,
          label: tier.label.trim(),
          ...(tier.shortLabel.trim() ? { shortLabel: tier.shortLabel.trim() } : {}),
        };
      });

      if (cleanedTiers.length > 0) {
        const sortedTiers = [...cleanedTiers].sort((a, b) => a.threshold - b.threshold);
        const uniqueThresholds = new Set(sortedTiers.map((tier) => tier.threshold));
        if (uniqueThresholds.size !== sortedTiers.length) {
          throw new Error("No puede haber dos beneficios en el mismo número de servicios.");
        }
        const finalThreshold = sortedTiers[sortedTiers.length - 1].threshold;
        if (finalThreshold !== requiredCutsValue) {
          throw new Error(
            `El último beneficio debe coincidir con los ${plural} para premio (${requiredCutsValue}).`
          );
        }
      }

      const cleanedServices = services.map((svc, index) => {
        const name = svc.name.trim();
        if (!name) {
          throw new Error(`El servicio #${index + 1} debe tener un nombre.`);
        }
        const goal = services.length === 1
          ? requiredCutsValue
          : Math.max(1, Number(svc.requiredCuts) || 1);
        return {
          ...(svc.id ? { id: svc.id } : {}),
          name,
          requiredCuts: goal,
        };
      });
      if (cleanedServices.length === 0) {
        throw new Error("Debe haber al menos un servicio.");
      }
      const serviceNameSet = new Set(
        cleanedServices.map((svc) => svc.name.toLowerCase())
      );
      if (serviceNameSet.size !== cleanedServices.length) {
        throw new Error("No puede haber dos servicios con el mismo nombre.");
      }

      const payload: Record<string, unknown> = {
        riskThresholdNormal: parseFloat(formData.riskThresholdNormal.toString()),
        riskThresholdAt: parseFloat(formData.riskThresholdAt.toString()),
        loyaltyMode: formData.loyaltyMode,
        visitDurationMin: formData.visitDurationMin === "" ? null : parseInt(formData.visitDurationMin.toString()),
        requiredCuts: requiredCutsValue,
        vertical: formData.vertical,
        customTerms: customTermsPayload,
        loyaltyTiers: cleanedTiers.length > 0 ? cleanedTiers : null,
        allowTransfers: formData.allowTransfers,
        services: cleanedServices,
      };

      if (isPremium) {
        payload.businessInfo = formData.businessInfo.trim() || null;
      }

      if ((payload.riskThresholdNormal as number) >= (payload.riskThresholdAt as number)) {
        throw new Error("El umbral normal debe ser menor que el umbral de riesgo.");
      }

      const res = await fetch("/api/barbershop/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al guardar");

      setSuccess(true);
      router.refresh();
      
      setTimeout(() => setSuccess(false), 3000);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const businessInfoLength = formData.businessInfo.length;
  const BUSINESS_INFO_MAX = 2000;

  return (
    <form onSubmit={handleSubmit} className="space-y-8 max-w-2xl">
      {error && (
        <div className="p-4 bg-red-500/10 border border-red-500/30 text-red-500 text-sm font-mono">
          {error}
        </div>
      )}
      
      {success && (
        <div className="p-4 bg-green-500/10 border border-green-500/30 text-green-500 text-sm font-mono">
          Configuración guardada exitosamente.
        </div>
      )}

      {/* Tipo de Negocio / Vertical */}
      <div className="bg-[#131110] border border-[#2a2520] p-6 space-y-6">
        <div>
          <h2 className="text-lg text-[#f3ece1] font-display font-light tracking-wide mb-1">
            Tipo de Negocio
          </h2>
          <p className="text-sm text-[#a89e90] font-sans">
            Selecciona la identidad de tu establecimiento para adaptar automáticamente las imágenes, textos y términos de tu plataforma.
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-xs uppercase tracking-widest text-[#a89e90] font-mono">
            Modalidad del Negocio
          </label>
          <select
            name="vertical"
            value={formData.vertical}
            onChange={handleChange}
            className="w-full bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] p-3 focus:outline-none transition-colors font-sans"
          >
            <option value="BARBERIA">💈 Barbería (Estilo masculino, cortes y barba)</option>
            <option value="GABINETE">💅 Gabinete de Belleza / Salón (Estética femenina, servicios y cuidado)</option>
            <option value="ESTILISTA">💇‍♀️ Estilista / Estudio de Belleza (Corte, color y estilismo)</option>
            <option value="NEGOCIO">🏪 Negocio / Comercio General (Fidelización por visitas y equipo)</option>
          </select>
        </div>
      </div>

      {/* Información del Negocio — Solo PREMIUM */}
      {isPremium && (
        <div className="bg-[#131110] border border-[#2a2520] p-6 space-y-6">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <h2 className="text-lg text-[#f3ece1] font-display font-light tracking-wide">
                Información de tu Negocio
              </h2>
              <span style={{ color: terms.accentColor, borderColor: `${terms.accentColor}4D`, backgroundColor: `${terms.accentColor}1A` }} className="border px-2 py-0.5 text-[9px] font-mono rounded">
                PREMIUM
              </span>
            </div>
            <p className="text-sm text-[#a89e90] font-sans leading-relaxed">
              Describe tu {terms.businessTypeName.toLowerCase()}: cuántos {terms.staffTitle.toLowerCase()} tienes, desde cuándo operas, horario de atención, 
              servicios que ofreces, zona/barrio, competencia cercana, cualquier detalle relevante. 
              El Director IA usará esta información para personalizar sus recomendaciones.
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-xs uppercase tracking-widest text-[#a89e90] font-mono">
              Descripción del Negocio
            </label>
            <textarea
              name="businessInfo"
              value={formData.businessInfo}
              onChange={handleChange}
              maxLength={BUSINESS_INFO_MAX}
              rows={6}
              placeholder={`Ej: Somos un ${terms.businessTypeName.toLowerCase()} en el centro de Cuenca, operamos desde 2019. Atendemos de lunes a sábado de 9am a 7pm. Nuestros servicios principales son cuidado facial, manicure y pestañas. Nuestro diferenciador es el trato personalizado y la fidelización por WhatsApp.`}
              className="w-full bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] p-4 focus:outline-none transition-colors font-sans text-sm leading-relaxed resize-y min-h-[120px]"
            />
            <div className="flex justify-between items-center">
              <p className="text-xs text-[#5c554c]">
                Esta información es tu declaración — el Director la usará como contexto, pero si contradice 
                los datos reales del Motor, lo señalará con honestidad.
              </p>
              <span className={`font-mono text-[10px] shrink-0 ml-4 ${
                businessInfoLength > BUSINESS_INFO_MAX * 0.9 
                  ? "text-amber-400" 
                  : "text-[#5c554c]"
              }`}>
                {businessInfoLength} / {BUSINESS_INFO_MAX}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Umbrales de Riesgo */}
      <div className="bg-[#131110] border border-[#2a2520] p-6 space-y-6">
        <div>
          <h2 className="text-lg text-[#f3ece1] font-display font-light tracking-wide mb-1">Umbrales de Riesgo (Motor de Conocimiento)</h2>
          <p className="text-sm text-[#a89e90] font-sans">
            Configura qué tan rápido el Motor marca a un cliente como atrasado o en riesgo, en base a su ritmo habitual de visitas.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <label className="text-xs uppercase tracking-widest text-[#a89e90] font-mono">Recordatorio Preventivo (Nx)</label>
            <div className="relative">
              <input
                type="number"
                step="0.1"
                min="0.1"
                max="5"
                name="riskThresholdNormal"
                value={formData.riskThresholdNormal}
                onChange={handleChange}
                className="w-full bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] p-3 pl-10 focus:outline-none transition-colors font-mono"
                required
              />
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5c554c] font-mono">X</span>
            </div>
            <p className="text-xs text-[#5c554c] mt-1">Ej: 0.8 significa que si suele venir cada 10 días, al día 8 se le recordará su próximo {terms.rewardUnitSingular}.</p>
          </div>

          <div className="space-y-2">
            <label className="text-xs uppercase tracking-widest text-[#a89e90] font-mono">En Riesgo / Atrasado desde (Mx)</label>
            <div className="relative">
              <input
                type="number"
                step="0.1"
                min="0.2"
                max="10"
                name="riskThresholdAt"
                value={formData.riskThresholdAt}
                onChange={handleChange}
                className="w-full bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] p-3 pl-10 focus:outline-none transition-colors font-mono"
                required
              />
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5c554c] font-mono">X</span>
            </div>
            <p className="text-xs text-[#5c554c] mt-1">Ej: 2.0 significa que si pasa del día 20 (el doble), entra "En Riesgo".</p>
          </div>
        </div>
      </div>

      {/* Modo de Lealtad */}
      <div className="bg-[#131110] border border-[#2a2520] p-6 space-y-6">
        <div>
          <h2 className="text-lg text-[#f3ece1] font-display font-light tracking-wide mb-1">Modo de Fidelidad</h2>
          <p className="text-sm text-[#a89e90] font-sans">
            {hasCustomLoyaltyTiers
              ? "¿Cómo cuentas las visitas para tus beneficios?"
              : `¿Cómo cuentas las visitas para premios (${terms.rewardUnitPlural} gratis)?`}
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-xs uppercase tracking-widest text-[#a89e90] font-mono">Modo de Acumulación</label>
          <select
            name="loyaltyMode"
            value={formData.loyaltyMode}
            onChange={handleChange}
            className="w-full bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] p-3 focus:outline-none transition-colors font-sans"
          >
            <option value="BY_PROFILE">Por Perfil (Cada persona acumula para sí misma)</option>
            <option value="BY_ACCOUNT">Por Cuenta (Padre e hijo acumulan juntos en el mismo WhatsApp)</option>
          </select>
        </div>

        <div className="space-y-2">
          <label style={{ textTransform: 'uppercase' }} className="text-xs tracking-widest text-[#a89e90] font-mono">
            {terms.rewardUnitPlural} para Premio
          </label>
          <input
            type="number"
            min="2"
            max="50"
            step="1"
            name="requiredCuts"
            value={formData.requiredCuts}
            onChange={handleChange}
            className="w-full max-w-[200px] bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] p-3 focus:outline-none transition-colors font-mono"
            required
          />
          <p className="text-xs text-[#5c554c] mt-1">
            {hasCustomLoyaltyTiers
              ? `¿Cuántos ${terms.rewardUnitPlural} necesita un cliente para alcanzar el beneficio final? (Mínimo 2, máximo 50)`
              : `¿Cuántos ${terms.rewardUnitPlural} necesita un cliente para ganar su ${terms.rewardUnitSingular} gratis? (Mínimo 2, máximo 50)`}
          </p>
        </div>
      </div>

      {/* Servicios del Negocio */}
      <div className="bg-[#131110] border border-[#2a2520] p-6 space-y-5">
        <div>
          <h2 className="text-lg text-[#f3ece1] font-display font-light tracking-wide mb-1">
            Servicios del Negocio
          </h2>
          <p className="text-sm text-[#a89e90] font-sans">
            Por defecto cada negocio tiene 1 servicio. Si deseas que tus clientes acumulen
            por separado (ej. &quot;Lavado de carro&quot; y &quot;Cambio de aceite&quot;), agrega
            más servicios con su propia meta. Al aprobar un check-in, el personal elige el
            servicio realizado.
          </p>
        </div>

        <div className="space-y-2">
          {services.map((svc, index) => (
            <div
              key={svc.id || `new-${index}`}
              className={`grid ${
                services.length > 1
                  ? "grid-cols-1 sm:grid-cols-[1fr_150px_auto]"
                  : "grid-cols-1"
              } gap-2 items-center bg-[#0a0807] border border-[#2a2520] p-3`}
            >
              <input
                type="text"
                value={svc.name}
                maxLength={60}
                onChange={(e) =>
                  setServices((prev) =>
                    prev.map((item, i) =>
                      i === index ? { ...item, name: e.target.value } : item
                    )
                  )
                }
                placeholder="Ej: Corte de cabello / Lavado de carro"
                aria-label={`Nombre del servicio ${index + 1}`}
                className="w-full bg-[#131110] border border-[#2a2520] text-[#f3ece1] p-2.5 font-sans text-sm focus:outline-none focus:ring-2 focus:ring-[#d97644]"
              />
              {services.length > 1 && (
                <input
                  type="number"
                  min={1}
                  max={50}
                  step={1}
                  value={svc.requiredCuts}
                  onChange={(e) =>
                    setServices((prev) =>
                      prev.map((item, i) =>
                        i === index
                          ? { ...item, requiredCuts: Number(e.target.value) }
                          : item
                      )
                    )
                  }
                  aria-label={`Meta de servicios para premio de ${svc.name || `servicio ${index + 1}`}`}
                  placeholder="Meta"
                  className="w-full bg-[#131110] border border-[#2a2520] text-[#f3ece1] p-2.5 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#d97644]"
                />
              )}
              {services.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setServices((prev) =>
                      prev.length > 1
                        ? prev.filter((_, i) => i !== index)
                        : prev
                    )
                  }
                  title="Quitar servicio"
                  className="px-3 py-2 min-h-11 text-red-400 hover:text-red-300 font-mono text-xs"
                >
                  ✕ Quitar
                </button>
              )}
            </div>
          ))}

          <button
            type="button"
            onClick={() =>
              setServices((prev) => [
                ...prev,
                {
                  name: "",
                  requiredCuts: Math.max(1, Number(formData.requiredCuts) || 5),
                },
              ])
            }
            className="px-3 py-2 min-h-11 border border-[#2a2520] bg-[#0a0807] text-[#f3ece1] font-mono text-[11px] uppercase tracking-wider hover:border-[#d97644] transition-colors"
          >
            + Agregar servicio
          </button>
          <p className="text-xs text-[#5c554c]">
            {services.length > 1
              ? "Cada servicio tiene su propia meta independiente. El contador de fidelidad se lleva por separado para cada servicio."
              : `Con 1 solo servicio se usa la meta global de ${formData.requiredCuts} configurada arriba.`}
          </p>
        </div>
      </div>

      {/* Textos y Beneficios por Nivel */}
      <div className="bg-[#131110] border border-[#2a2520] p-6 space-y-6">
        <div>
          <h2 className="text-lg text-[#f3ece1] font-display font-light tracking-wide mb-1">
            Textos y Beneficios del Negocio
          </h2>
          <p className="text-sm text-[#a89e90] font-sans">
            Esta configuración aplica solo a tu negocio. Personaliza cómo se llama cada unidad
            y los beneficios que se desbloquean al acumular.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-2">
            <label className="text-xs uppercase tracking-widest text-[#a89e90] font-mono">
              Unidad en singular
            </label>
            <input
              type="text"
              value={formData.rewardUnitSingular}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, rewardUnitSingular: e.target.value }))
              }
              placeholder="Ej: servicio"
              className="w-full bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] p-3 focus:outline-none transition-colors font-sans"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs uppercase tracking-widest text-[#a89e90] font-mono">
              Unidad en plural
            </label>
            <input
              type="text"
              value={formData.rewardUnitPlural}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, rewardUnitPlural: e.target.value }))
              }
              placeholder="Ej: servicios"
              className="w-full bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] p-3 focus:outline-none transition-colors font-sans"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs uppercase tracking-widest text-[#a89e90] font-mono">
              Color de acento
            </label>
            <div className="flex items-center gap-2 bg-[#0a0807] border border-[#2a2520] p-2">
              <input
                type="color"
                value={formData.accentColor}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, accentColor: e.target.value }))
                }
                className="h-9 w-10 bg-transparent border-0 cursor-pointer"
              />
              <span className="font-mono text-xs text-[#a89e90] uppercase">
                {formData.accentColor}
              </span>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs uppercase tracking-widest text-[#a89e90] font-mono">
              Beneficios por nivel (opcional)
            </label>
            <button
              type="button"
              onClick={() =>
                setTiers((prev) => [
                  ...prev,
                  {
                    threshold: String(
                      prev.length > 0
                        ? Number(prev[prev.length - 1].threshold) + 1
                        : formData.requiredCuts
                    ),
                    label: "",
                    shortLabel: "",
                  },
                ])
              }
              className="px-3 py-1.5 border border-[#2a2520] bg-[#0a0807] text-[#f3ece1] font-mono text-[10px] uppercase tracking-wider hover:border-[#d97644] transition-colors"
            >
              + Agregar nivel
            </button>
          </div>

          {tiers.length === 0 ? (
            <p className="text-xs text-[#5c554c] font-mono">
              Sin niveles personalizados: se entrega un premio único al completar los{" "}
              {formData.requiredCuts} {terms.rewardUnitPlural}.
            </p>
          ) : (
            <div className="space-y-2">
              {tiers.map((tier, index) => (
                <div
                  key={index}
                  className="grid grid-cols-1 sm:grid-cols-[90px_1fr_150px_auto] gap-2 items-center bg-[#0a0807] border border-[#2a2520] p-3"
                >
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={tier.threshold}
                    onChange={(e) =>
                      setTiers((prev) =>
                        prev.map((t, i) =>
                          i === index ? { ...t, threshold: e.target.value } : t
                        )
                      )
                    }
                    placeholder="N.º"
                    className="w-full bg-[#131110] border border-[#2a2520] text-[#f3ece1] p-2 font-mono text-xs focus:outline-none"
                  />
                  <input
                    type="text"
                    value={tier.label}
                    onChange={(e) =>
                      setTiers((prev) =>
                        prev.map((t, i) =>
                          i === index ? { ...t, label: e.target.value } : t
                        )
                      )
                    }
                    placeholder="Ej: 30% de descuento"
                    className="w-full bg-[#131110] border border-[#2a2520] text-[#f3ece1] p-2 font-sans text-xs focus:outline-none"
                  />
                  <input
                    type="text"
                    value={tier.shortLabel}
                    onChange={(e) =>
                      setTiers((prev) =>
                        prev.map((t, i) =>
                          i === index ? { ...t, shortLabel: e.target.value } : t
                        )
                      )
                    }
                    placeholder="Etiqueta corta"
                    className="w-full bg-[#131110] border border-[#2a2520] text-[#f3ece1] p-2 font-sans text-xs focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setTiers((prev) => prev.filter((_, i) => i !== index))}
                    className="px-2 py-2 text-red-400 hover:text-red-300 font-mono text-xs"
                    title="Eliminar nivel"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
          <p className="text-xs text-[#5c554c]">
            Ej: nivel 5 → &quot;30% de descuento&quot;, nivel 10 → &quot;60% de descuento&quot;.
            El último nivel debe coincidir con los {terms.rewardUnitPlural} para premio.
          </p>
        </div>

        {services.length <= 1 ? (
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={formData.allowTransfers}
              onChange={(e) =>
                setFormData((prev) => ({ ...prev, allowTransfers: e.target.checked }))
              }
              style={{ accentColor: terms.accentColor }}
              className="mt-1"
            />
            <span className="text-sm text-[#a89e90] font-sans">
              Permitir transferir {terms.rewardUnitPlural} entre clientes (referidos).
              Si lo desmarcas, la tarjeta de {terms.rewardUnitPlural} será intransferible.
            </span>
          </label>
        ) : (
          <p className="text-sm text-[#a89e90] font-sans">
            🔒 Con varios servicios activos las transferencias entre clientes están deshabilitadas.
          </p>
        )}
      </div>

      {/* Duración de la Visita */}
      <div className="bg-[#131110] border border-[#2a2520] p-6 space-y-6">
        <div>
          <h2 className="text-lg text-[#f3ece1] font-display font-light tracking-wide mb-1">Operativa</h2>
          <p className="text-sm text-[#a89e90] font-sans">
            Duración estándar de un servicio. Sirve para calcular capacidad del {terms.businessTypeName.toLowerCase()}.
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-xs uppercase tracking-widest text-[#a89e90] font-mono">Duración (Minutos)</label>
          <input
            type="number"
            min="5"
            max="480"
            name="visitDurationMin"
            value={formData.visitDurationMin}
            onChange={handleChange}
            placeholder="Opcional (Ej. 40)"
            className="w-full max-w-[200px] bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] p-3 focus:outline-none transition-colors font-mono"
          />
          <p className="text-xs text-[#5c554c] mt-1">Déjalo en blanco si no quieres capturar la hora de inicio de las visitas.</p>
        </div>
      </div>

      <button
        type="submit"
        disabled={loading}
        style={{ backgroundColor: terms.accentColor }}
        className="w-full sm:w-auto text-[#0a0807] hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed font-mono text-sm tracking-[0.2em] uppercase py-4 px-8 transition-colors flex items-center justify-center min-w-[200px] font-bold"
      >
        {loading ? "Guardando..." : "Guardar Cambios"}
      </button>
    </form>
  );
}
