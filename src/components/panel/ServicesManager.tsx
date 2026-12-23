"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getTenantTerms } from "@/lib/tenant-dictionary";

interface ServiceForm {
  id?: string;
  name: string;
  requiredCuts: number;
}

interface ServicesManagerProps {
  vertical?: string | null;
  customTerms?: string | null;
}

export default function ServicesManager({ vertical, customTerms }: ServicesManagerProps) {
  const terms = getTenantTerms(vertical, customTerms);
  const router = useRouter();
  const [services, setServices] = useState<ServiceForm[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch("/api/barbershop/services", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "No se pudieron cargar los servicios.");
        if (!cancelled && Array.isArray(data.services)) {
          setServices(
            data.services.map((svc: { id: string; name: string; requiredCuts: number }) => ({
              id: svc.id,
              name: svc.name,
              requiredCuts: svc.requiredCuts,
            }))
          );
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "No se pudieron cargar los servicios.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSave = async () => {
    setError(null);
    setSuccess(false);

    if (services.length === 0) {
      setError("Debe haber al menos un servicio.");
      return;
    }
    const cleaned = services.map((svc) => ({
      ...(svc.id ? { id: svc.id } : {}),
      name: svc.name.trim(),
      requiredCuts: Math.max(1, Number(svc.requiredCuts) || 1),
    }));
    if (cleaned.some((svc) => !svc.name)) {
      setError(`El servicio #${cleaned.findIndex((s) => !s.name) + 1} debe tener un nombre.`);
      return;
    }
    if (new Set(cleaned.map((s) => s.name.toLowerCase())).size !== cleaned.length) {
      setError("No puede haber dos servicios con el mismo nombre.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/barbershop/services", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ services: cleaned }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "No se pudieron guardar los servicios.");
      if (Array.isArray(data.services)) {
        setServices(
          data.services.map((svc: { id: string; name: string; requiredCuts: number }) => ({
            id: svc.id,
            name: svc.name,
            requiredCuts: svc.requiredCuts,
          }))
        );
      }
      setSuccess(true);
      router.refresh();
      setTimeout(() => setSuccess(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron guardar los servicios.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-[#131110] border border-[#2a2520] p-6 space-y-5">
      <div>
        <h2 className="text-lg text-[#f3ece1] font-display font-light tracking-wide mb-1">
          Servicios del Negocio
        </h2>
        <p className="text-sm text-[#a89e90] font-sans">
          Por defecto tu negocio tiene 1 servicio. Agrega más si ofreces varios
          (ej. &quot;Lavado de carro&quot; y &quot;Cambio de aceite&quot;) y define la meta
          de cada uno. El contador de fidelidad se lleva por separado por servicio.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="p-3 bg-red-500/10 border border-red-500/30 text-red-400 text-sm font-mono"
        >
          {error}
        </div>
      )}
      {success && (
        <div
          role="status"
          className="p-3 bg-green-500/10 border border-green-500/30 text-green-400 text-sm font-mono"
        >
          Servicios guardados correctamente.
        </div>
      )}

      {loading ? (
        <p className="font-mono text-xs text-[#a89e90] animate-pulse">
          Cargando servicios...
        </p>
      ) : (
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
                placeholder="Nombre del servicio"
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
                  className="w-full bg-[#131110] border border-[#2a2520] text-[#f3ece1] p-2.5 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#d97644]"
                />
              )}
              {services.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setServices((prev) =>
                      prev.length > 1 ? prev.filter((_, i) => i !== index) : prev
                    )
                  }
                  title="Quitar servicio"
                  className="min-h-11 px-3 py-2 font-mono text-xs text-red-400 hover:text-red-300"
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
                  requiredCuts: prev[0]?.requiredCuts || 5,
                },
              ])
            }
            className="min-h-11 px-3 py-2 border border-[#2a2520] bg-[#0a0807] text-[#f3ece1] font-mono text-[11px] uppercase tracking-wider hover:border-[#d97644] transition-colors"
          >
            + Agregar servicio
          </button>
          <p className="text-xs text-[#5c554c]">
            {services.length > 1
              ? "Cada servicio tiene su propia meta. Al aprobar un check-in, el personal elige el servicio realizado."
              : `Con 1 solo servicio se usa la meta global configurada en los ajustes de ${terms.brandName}.`}
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={handleSave}
        disabled={loading || saving}
        style={{ backgroundColor: terms.accentColor }}
        className="w-full sm:w-auto min-h-11 text-[#0a0807] hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed font-mono text-xs tracking-[0.2em] uppercase py-3 px-6 transition-colors font-bold"
      >
        {saving ? "Guardando..." : "Guardar Servicios"}
      </button>
    </div>
  );
}
