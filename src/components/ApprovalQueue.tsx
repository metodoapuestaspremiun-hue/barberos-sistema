"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface PendingVisit {
  id: string;
  createdAt: string;
  customer: {
    id: string;
    whatsapp: string;
    name: string;
  };
}

interface ServiceOption {
  id: string;
  name: string;
  requiredCuts: number;
}

interface ApprovalQueueProps {
  barbershopId: string | null;
}

export default function ApprovalQueue({ barbershopId }: ApprovalQueueProps) {
  const [pendingVisits, setPendingVisits] = useState<PendingVisit[]>([]);
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [selectedServiceId, setSelectedServiceId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<string | null>(null);
  const router = useRouter();

  useEffect(() => {
    if (!barbershopId) return;

    const fetchServices = async () => {
      try {
        const res = await fetch("/api/barbershop/services", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data.services)) {
          setServices(data.services);
          if (data.services.length === 1) {
            setSelectedServiceId(data.services[0].id);
          }
        }
      } catch (err) {
        console.error("Error fetching services:", err);
      }
    };
    fetchServices();
  }, [barbershopId]);

  useEffect(() => {
    if (!barbershopId) return;

    const fetchPending = async () => {
      try {
        const response = await fetch(`/api/visits/pending?barbershopId=${barbershopId}`);
        if (response.ok) {
          const data = await response.json();
          setPendingVisits(data);
        }
      } catch (error) {
        console.error("Error fetching pending visits:", error);
      }
    };

    let interval: NodeJS.Timeout | null = null;

    const startPolling = () => {
      if (interval) clearInterval(interval);
      fetchPending();
      // Polling cada 4 segundos (optimizado para consumo Vercel)
      interval = setInterval(fetchPending, 4000);
    };

    const stopPolling = () => {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopPolling();
      } else {
        startPolling();
      }
    };

    if (!document.hidden) {
      startPolling();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [barbershopId]);

  const handleApprove = async (visitId: string) => {
    setError(null);
    if (services.length > 1 && !selectedServiceId) {
      setError("Selecciona qué servicio se realizó.");
      return;
    }
    setIsProcessing(visitId);
    try {
      const response = await fetch("/api/visits/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visitId,
          ...(selectedServiceId ? { serviceId: selectedServiceId } : {}),
        }),
      });
      if (response.ok) {
        setPendingVisits((prev) => prev.filter((v) => v.id !== visitId));
        if (services.length > 1) setSelectedServiceId("");
        router.refresh(); // Refresca datos del Dashboard en vivo
      } else {
        const data = await response.json().catch(() => ({}));
        setError(data.error || "No se pudo aprobar el check-in.");
      }
    } catch (error) {
      console.error("Error approving visit:", error);
      setError("Error de conexión.");
    } finally {
      setIsProcessing(null);
    }
  };

  const handleReject = async (visitId: string) => {
    setIsProcessing(visitId);
    try {
      const response = await fetch("/api/visits/reject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visitId }),
      });
      if (response.ok) {
        setPendingVisits((prev) => prev.filter((v) => v.id !== visitId));
        router.refresh(); // Refresca datos del Dashboard en vivo
      }
    } catch (error) {
      console.error("Error rejecting visit:", error);
    } finally {
      setIsProcessing(null);
    }
  };

  if (!barbershopId) return null;

  if (pendingVisits.length === 0) {
    return null;
  }

  // Tomamos el primero de la cola para procesar uno a uno
  const currentVisit = pendingVisits[0];
  const disabled = isProcessing === currentVisit.id;

  return (
    <div className="fixed bottom-4 left-4 right-4 md:left-auto md:right-4 md:w-96 z-50 animate-bounce-short">
      <div
        className="p-6 bg-[#131110] border border-[#d97644] shadow-2xl relative overflow-hidden"
        style={{
          boxShadow: "0 0 30px rgba(217,118,68,0.15)",
        }}
      >
        {/* Glow sutil */}
        <div
          className="absolute -top-10 -right-10 w-24 h-24 rounded-full pointer-events-none"
          style={{
            background: "radial-gradient(circle, rgba(217,118,68,0.15) 0%, transparent 70%)",
          }}
        />

        <div className="flex justify-between items-start mb-4">
          <div>
            <span className="font-mono text-[9px] tracking-[0.3em] uppercase text-[#d97644] block mb-1">
              ● Solicitud de Check-In
            </span>
            <h4 className="font-display text-2xl font-light text-[#f3ece1]">
              {currentVisit.customer.name}
            </h4>
          </div>
          <span className="font-mono text-[10px] text-[#5c554c]">
            {new Date(currentVisit.createdAt).toLocaleTimeString("es-EC", {
              timeZone: "America/Guayaquil",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        </div>

        <div className="mb-4">
          <p className="font-mono text-lg tracking-wider text-[#a89e90] bg-[#0a0807] border border-[#2a2520] px-3 py-2 text-center">
            +{currentVisit.customer.whatsapp}
          </p>
        </div>

        {services.length > 1 && (
          <div className="mb-4 space-y-1.5">
            <label
              htmlFor="approve-service"
              className="block font-mono text-[10px] tracking-wider uppercase text-[#d97644]"
            >
              Servicio realizado *
            </label>
            <select
              id="approve-service"
              value={selectedServiceId}
              onChange={(e) => setSelectedServiceId(e.target.value)}
              disabled={disabled}
              className="w-full min-h-11 px-3 py-2 font-mono text-xs bg-[#0a0807] border border-[#2a2520] text-[#f3ece1] focus:outline-none focus:ring-2 focus:ring-[#d97644] disabled:opacity-60"
            >
              <option value="">-- Selecciona el servicio --</option>
              {services.map((svc) => (
                <option key={svc.id} value={svc.id}>
                  {svc.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="mb-3 rounded border border-[#7f1d1d] bg-[#2a1212] px-3 py-2 font-mono text-[11px] text-[#fca5a5]"
          >
            {error}
          </p>
        )}

        <div className="flex gap-4">
          <button
            onClick={() => handleApprove(currentVisit.id)}
            disabled={disabled || (services.length > 1 && !selectedServiceId)}
            className="flex-1 py-4 font-mono text-xs tracking-[0.25em] uppercase text-[#0a0807] bg-[#d97644] hover:bg-[#e8854f] active:scale-[0.98] transition-all disabled:opacity-50 font-bold"
          >
            {disabled ? "PROCESANDO..." : "APROBAR"}
          </button>
          <button
            onClick={() => handleReject(currentVisit.id)}
            disabled={disabled}
            className="px-6 py-4 font-mono text-xs tracking-[0.25em] uppercase text-[#5c554c] hover:text-[#f3ece1] border border-[#2a2520] hover:border-[#d97644] active:scale-[0.98] transition-all disabled:opacity-50"
          >
            RECHAZAR
          </button>
        </div>
      </div>
    </div>
  );
}
