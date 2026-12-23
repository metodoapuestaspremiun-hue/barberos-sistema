"use client";

import { useEffect, useState } from "react";
import { getTenantTerms, capitalizeFirst } from "@/lib/tenant-dictionary";

interface StaffMember {
  id: string;
  name: string;
  role?: string;
}

interface ServiceOption {
  id: string;
  name: string;
  requiredCuts: number;
}

interface RegisterVisitModalProps {
  isOpen: boolean;
  onClose: () => void;
  barbershopId?: string;
  vertical?: string | null;
  customTerms?: string | null;
}

export default function RegisterVisitModal({
  isOpen,
  onClose,
  barbershopId = "",
  vertical,
  customTerms,
}: RegisterVisitModalProps) {
  const terms = getTenantTerms(vertical, customTerms);
  const unitSingular = terms.rewardUnitSingular.toLowerCase();
  const unitSingularCap = capitalizeFirst(terms.rewardUnitSingular);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [staffId, setStaffId] = useState("");
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(false);
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [serviceId, setServiceId] = useState("");
  const [loadingServices, setLoadingServices] = useState(false);
  const [isCF, setIsCF] = useState(false);

  const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [message, setMessage] = useState("");

  // Cargar lista de barberos al abrir el modal
  useEffect(() => {
    if (!isOpen || !barbershopId) return;

    async function loadStaff() {
      setLoadingStaff(true);
      try {
        const res = await fetch(`/api/staff?barbershopId=${encodeURIComponent(barbershopId)}`);
        const data = await res.json();
        if (data.success && Array.isArray(data.staff)) {
          setStaffList(data.staff);
          // Si solo hay un barbero, autoseleccionarlo
          if (data.staff.length === 1) {
            setStaffId(data.staff[0].id);
          }
        }
      } catch (err) {
        console.error("[RegisterVisitModal] Error cargando barberos:", err);
      } finally {
        setLoadingStaff(false);
      }
    }

    loadStaff();
  }, [isOpen, barbershopId]);

  // Cargar servicios activos al abrir el modal
  useEffect(() => {
    if (!isOpen || !barbershopId) return;

    async function loadServices() {
      setLoadingServices(true);
      try {
        const res = await fetch("/api/barbershop/services", { cache: "no-store" });
        const data = await res.json();
        if (res.ok && Array.isArray(data.services)) {
          setServices(data.services);
          if (data.services.length === 1) {
            setServiceId(data.services[0].id);
          }
        }
      } catch (err) {
        console.error("[RegisterVisitModal] Error cargando servicios:", err);
      } finally {
        setLoadingServices(false);
      }
    }

    loadServices();
  }, [isOpen, barbershopId]);

  if (!isOpen) return null;

  const handleSetCF = () => {
    setIsCF(true);
    setPhone("");
    setName("Consumidor Final");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (staffList.length > 0 && !staffId) {
      setStatus("error");
      setMessage(`⚠️ Debes seleccionar un ${terms.staffSingular.toLowerCase()} para registrar el ${unitSingular}.`);
      return;
    }

    if (services.length > 1 && !serviceId) {
      setStatus("error");
      setMessage("⚠️ Debes seleccionar el servicio realizado.");
      return;
    }

    if (!barbershopId) {
      setStatus("error");
      setMessage("Error: No se ha configurado el negocio");
      return;
    }

    setStatus("loading");
    setMessage("");

    const isAnonymousVisit = isCF || !phone.trim();

    try {
      const response = await fetch("/api/visits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barbershopId,
          staffId: staffId || undefined,
          serviceId: serviceId || undefined,
          customerWhatsapp: isAnonymousVisit ? undefined : phone.trim(),
          customerName: name.trim() || undefined,
          checkinMethod: isAnonymousVisit ? "BARBER_ASSISTED_ANONYMOUS" : "BARBER_ASSISTED_KNOWN",
        }),
      });

      if (response.status === 201) {
        setStatus("success");
        setMessage(
          isAnonymousVisit
            ? `✨ ${unitSingularCap} registrado para ${terms.staffSingular} (Consumidor Final).`
            : `✨ ${unitSingularCap} registrado con éxito. WhatsApp enviado.`
        );
        setTimeout(() => {
          handleClose();
        }, 1800);
      } else {
        const data = await response.json();
        setStatus("error");
        setMessage(data.error || `Error al registrar el ${unitSingular}`);
      }
    } catch {
      setStatus("error");
      setMessage("Error de conexión");
    }
  };

  const handleClose = () => {
    if (status !== "loading") {
      onClose();
      setPhone("");
      setName("");
      setStaffId("");
      setServiceId(services.length === 1 ? services[0].id : "");
      setIsCF(false);
      setStatus("idle");
      setMessage("");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(10,8,7,0.85)", backdropFilter: "blur(4px)" }}
      onClick={handleClose}
    >
      <div
        className="w-full max-w-lg p-6 sm:p-8 space-y-6 max-h-[90vh] overflow-y-auto"
        style={{ backgroundColor: "#131110", border: "1px solid #2a2520" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#2a2520] pb-4">
          <div>
            <p
              style={{ color: terms.accentColor }}
              className="font-mono text-[10px] tracking-[0.3em] uppercase"
            >
              Módulo de Caja
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-light text-[#f3ece1]">
              Registrar Nuevo {unitSingularCap}
            </h2>
          </div>
          <button
            onClick={handleClose}
            className="text-[#5c554c] hover:text-[#f3ece1] font-mono text-lg"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* 1. SELECCIÓN DE BARBERO (OBLIGATORIO) */}
          <div>
            <label
              style={{ color: terms.accentColor }}
              className="block font-mono text-xs tracking-[0.2em] uppercase mb-2 font-medium"
            >
              {terms.staffSingular} / Atendido Por <span className="text-red-400">*</span>
            </label>
            {loadingStaff ? (
              <div className="p-3 font-mono text-xs text-[#5c554c] bg-[#0a0807] border border-[#2a2520] animate-pulse">
                Cargando {terms.staffTitle.toLowerCase()}...
              </div>
            ) : staffList.length === 0 ? (
              <div className="p-3 font-mono text-xs text-[#a89e90] bg-[#0a0807] border border-[#2a2520]">
                Este negocio trabaja sin {terms.staffTitle.toLowerCase()} registrados. El servicio se registrará sin asignar equipo.
              </div>
            ) : (
              <select
                value={staffId}
                onChange={(e) => setStaffId(e.target.value)}
                className="w-full py-3 px-4 font-mono text-sm bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] focus:outline-none focus:border-[#d97644] transition-colors"
                disabled={status === "loading"}
                required
              >
                <option value="">-- Selecciona un {terms.staffSingular} (Requerido) --</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    💈 {s.name} {s.role ? `(${s.role})` : ""}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* 1.5 SELECCIÓN DE SERVICIO (SOLO SI EL NEGOCIO TIENE 2+ SERVICIOS) */}
          {services.length > 1 && (
            <div>
              <label
                htmlFor="visit-service"
                style={{ color: terms.accentColor }}
                className="block font-mono text-xs tracking-[0.2em] uppercase mb-2 font-medium"
              >
                Servicio realizado <span className="text-red-400">*</span>
              </label>
              {loadingServices ? (
                <div className="p-3 font-mono text-xs text-[#5c554c] bg-[#0a0807] border border-[#2a2520] animate-pulse">
                  Cargando servicios...
                </div>
              ) : (
                <select
                  id="visit-service"
                  value={serviceId}
                  onChange={(e) => setServiceId(e.target.value)}
                  className="w-full py-3 px-4 font-mono text-sm bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] focus:outline-none focus:border-[#d97644] transition-colors"
                  disabled={status === "loading"}
                  required
                >
                  <option value="">-- Selecciona el servicio --</option>
                  {services.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* 2. BOTÓN RÁPIDO CONSUMIDOR FINAL */}
          <div className="p-4 bg-[#0a0807] border border-[#2a2520] space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-xs text-[#a89e90]">¿Cliente Ocasional o Anónimo?</span>
              <button
                type="button"
                onClick={handleSetCF}
                style={
                  isCF
                    ? { backgroundColor: terms.accentColor, borderColor: terms.accentColor, color: "#0a0807" }
                    : { color: terms.accentColor, borderColor: `${terms.accentColor}66` }
                }
                className={`px-3 py-1.5 font-mono text-[10px] tracking-wider uppercase border transition-colors ${
                  isCF ? "font-bold" : "bg-[#131110] hover:brightness-125"
                }`}
              >
                {isCF ? "✓ Consumidor Final (CF)" : "🛒 Marcar Consumidor Final (CF)"}
              </button>
            </div>
            <p className="font-mono text-[10px] text-[#5c554c]">
              Si no se ingresa WhatsApp o se selecciona CF, el {unitSingular} se asigna directamente a {terms.staffSingular.toLowerCase()} sin requerir datos.
            </p>
          </div>

          {/* 3. NOMBRE DEL CLIENTE (OPCIONAL) */}
          <div>
            <label
              htmlFor="name"
              className="block font-mono text-xs tracking-[0.2em] uppercase text-[#5c554c] mb-1"
            >
              Nombre del Cliente <span className="text-[10px] opacity-70">(Opcional)</span>
            </label>
            <input
              id="name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (isCF && e.target.value !== "Consumidor Final") setIsCF(false);
              }}
              placeholder="Ej. Carlos Pérez"
              className="w-full px-4 py-2.5 font-mono text-sm bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] placeholder-[#5c554c] focus:outline-none focus:border-[#d97644] transition-colors"
              disabled={status === "loading"}
            />
          </div>

          {/* 4. WHATSAPP DEL CLIENTE (OPCIONAL) */}
          <div>
            <label
              htmlFor="phone"
              className="block font-mono text-xs tracking-[0.2em] uppercase text-[#5c554c] mb-1"
            >
              WhatsApp del Cliente <span className="text-[10px] opacity-70">(Opcional)</span>
            </label>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 font-mono text-[#5c554c]">
                +
              </span>
              <input
                id="phone"
                type="tel"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  if (e.target.value.trim()) setIsCF(false);
                }}
                placeholder="593963410409"
                className="w-full pl-8 pr-4 py-2.5 font-mono text-sm bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] placeholder-[#5c554c] focus:outline-none focus:border-[#d97644] transition-colors"
                disabled={status === "loading"}
              />
            </div>
          </div>

          {message && (
            <div
              className={`p-3 border font-mono text-xs ${
                status === "success"
                  ? "bg-green-950/30 text-green-400 border-green-800"
                  : "bg-red-950/30 text-red-400 border-red-800"
              }`}
            >
              {message}
            </div>
          )}

          {/* BOTONES DE ACCIÓN */}
          <div className="flex flex-col sm:flex-row gap-3 pt-3">
            <button
              type="submit"
              disabled={status === "loading"}
              style={{ backgroundColor: terms.accentColor }}
              className="font-mono text-xs tracking-[0.2em] uppercase text-[#0a0807] px-6 py-3 hover:brightness-110 transition-all disabled:opacity-50"
            >
              {status === "loading" ? "Registrando..." : `Registrar ${unitSingularCap}`}
            </button>
            <button
              type="button"
              onClick={handleClose}
              disabled={status === "loading"}
              className="px-6 py-3 font-mono text-xs tracking-[0.2em] uppercase text-[#5c554c] hover:text-[#a89e90] transition-colors disabled:opacity-50"
            >
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
