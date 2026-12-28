"use client";

import { useEffect, useState } from "react";
import PushSubscriptionButton from "@/components/PushSubscriptionButton";
import StaffManager from "@/components/panel/StaffManager";
import ServicesManager from "@/components/panel/ServicesManager";
import { getTenantTerms } from "@/lib/tenant-dictionary";

export default function WhatsAppContent({
  vertical,
  customTerms,
}: {
  vertical?: string | null;
  customTerms?: string | null;
}) {
  const [status, setStatus] = useState<"LOADING" | "CONNECTED" | "WAITING_QR" | "DISCONNECTED" | "ERROR">("LOADING");
  const [provider, setProvider] = useState<"EVOLUTION" | "ZERNIO">("EVOLUTION");
  const [qrcode, setQrcode] = useState<string | null>(null);
  const [connectedNumber, setConnectedNumber] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [barbershopId, setBarbershopId] = useState<string | null>(null);
  const terms = getTenantTerms(vertical, customTerms);

  const [loadingQR, setLoadingQR] = useState(false);

  const fetchStatus = async (): Promise<{
    status: "CONNECTED" | "WAITING_QR" | "DISCONNECTED" | "ERROR";
    provider: "EVOLUTION" | "ZERNIO";
  }> => {
    try {
      const res = await fetch("/api/barbershop/status");
      if (res.ok) {
        const data = await res.json();
        const nextProvider: "EVOLUTION" | "ZERNIO" =
          data.provider === "ZERNIO" ? "ZERNIO" : "EVOLUTION";
        setStatus(data.status);
        setProvider(nextProvider);
        setConnectedNumber(data.whatsappConnected);
        if (data.barbershopId) {
          setBarbershopId(data.barbershopId);
        }
        return { status: data.status, provider: nextProvider };
      } else {
        setStatus("ERROR");
      }
    } catch {
      setStatus("ERROR");
    }
    return { status: "ERROR", provider: "EVOLUTION" };
  };

  const fetchQR = async () => {
    setLoadingQR(true);
    try {
      const res = await fetch("/api/barbershop/qr");
      if (res.ok) {
        const data = await res.json();
        if (data.qrcode) {
          setQrcode(data.qrcode);
          setStatus("WAITING_QR");
        }
      }
    } catch (err) {
      console.error("Error cargando QR:", err);
    } finally {
      setLoadingQR(false);
    }
  };

  useEffect(() => {
    let isMounted = true;
    const init = async () => {
      const result = await fetchStatus();
      if (
        isMounted &&
        result.status !== "CONNECTED" &&
        result.provider !== "ZERNIO"
      ) {
        fetchQR();
      }
    };

    let statusInterval: NodeJS.Timeout | null = null;
    let qrInterval: NodeJS.Timeout | null = null;

    const startPolling = () => {
      stopPolling();
      // Si ya está conectado, no necesitamos hacer polling continuo agresivo
      if (status === "CONNECTED") return;

      statusInterval = setInterval(async () => {
        const result = await fetchStatus();
        if (result.status === "CONNECTED") {
          setQrcode(null);
          stopPolling();
        }
      }, 6000);

      if (provider !== "ZERNIO") {
        qrInterval = setInterval(async () => {
          fetchQR();
        }, 30000);
      }
    };

    const stopPolling = () => {
      if (statusInterval) clearInterval(statusInterval);
      if (qrInterval) clearInterval(qrInterval);
      statusInterval = null;
      qrInterval = null;
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopPolling();
      } else if (status !== "CONNECTED") {
        startPolling();
      }
    };

    if (!document.hidden) {
      init();
      if (status !== "CONNECTED") {
        startPolling();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      isMounted = false;
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [status, provider]);

  const handleManualCheck = async () => {
    setChecking(true);
    await fetchStatus();
    setChecking(false);
  };

  return (
    <div className="space-y-8">
      <div className="border border-[#2a2520] bg-[#131110] p-8 space-y-6 relative overflow-hidden">
        {status === "CONNECTED" && (
          <div
            className="absolute -top-24 -left-24 w-48 h-48 rounded-full pointer-events-none"
            style={{
              background: "radial-gradient(circle, rgba(74,222,128,0.06) 0%, transparent 70%)",
            }}
          />
        )}

        <div className="flex justify-between items-center border-b border-[#2a2520] pb-4">
          <span className="font-mono text-xs tracking-[0.2em] uppercase text-[#5c554c]">
            Estado de Conexión
          </span>
          <div className="flex items-center gap-2">
            <span
              style={status === "WAITING_QR" ? { backgroundColor: terms.accentColor } : undefined}
              className={`w-2.5 h-2.5 rounded-full ${
                status === "CONNECTED"
                  ? "bg-green-500 animate-pulse"
                  : status === "WAITING_QR"
                  ? "animate-pulse"
                  : "bg-red-500"
              }`}
            />
            <span className="font-mono text-xs uppercase tracking-wider text-[#f3ece1]">
              {status === "LOADING" && "Cargando..."}
              {status === "CONNECTED" && "Conectado"}
              {status === "WAITING_QR" && "Esperando Escaneo"}
              {status === "DISCONNECTED" && "Desconectado"}
              {status === "ERROR" && "Error de Conexión"}
            </span>
          </div>
        </div>

        {status === "CONNECTED" ? (
          <div className="space-y-4 text-center py-6">
            <div className="w-16 h-16 bg-green-950/40 border border-green-800 text-green-400 rounded-full flex items-center justify-center mx-auto text-2xl">
              ✓
            </div>
            <h3 className="font-display text-2xl font-light text-[#f3ece1]">
              ¡Tu WhatsApp está conectado!
            </h3>
            {connectedNumber && (
              <p className="font-mono text-sm text-[#a89e90]">
                Número vinculado: <span style={{ color: terms.accentColor }}>+{connectedNumber}</span>
              </p>
            )}
            {provider === "ZERNIO" && (
              <p className="font-mono text-xs text-[#5c554c]">
                Conexión vía WhatsApp Cloud API (Zernio)
              </p>
            )}
            <p className="font-mono text-xs text-[#5c554c] max-w-sm mx-auto leading-relaxed">
              El sistema está listo y procesará los mensajes de fidelización y check-in que envíen tus clientes.
            </p>
          </div>
        ) : (
          <div className="space-y-6 flex flex-col items-center">
            {provider === "ZERNIO" ? (
              <p className="font-mono text-xs text-[#a89e90] text-center max-w-md leading-relaxed">
                Este negocio usa WhatsApp Cloud API (Zernio). La conexión no se realiza por QR de Evolution; revisa el estado en Zernio o pulsa “Actualizar Estado”.
              </p>
            ) : (
              <>
                <p className="font-mono text-xs text-[#a89e90] text-center max-w-md leading-relaxed">
                  Escanea el código QR desde la aplicación de WhatsApp de tu celular (Dispositivos Vinculados) para activar el sistema de fidelidad de tu {terms.businessTypeName.toLowerCase()}.
                </p>

                {qrcode ? (
                  <div className="bg-[#f3ece1] p-4 border border-[#2a2520] relative">
                    <img
                      src={qrcode}
                      alt="WhatsApp QR Code"
                      className="w-64 h-64"
                    />
                  </div>
                ) : (
                  <div className="w-64 h-64 bg-[#0a0807] border border-[#2a2520] flex flex-col items-center justify-center gap-3">
                    <span style={{ borderColor: terms.accentColor, borderTopColor: 'transparent' }} className="w-6 h-6 border-2 rounded-full animate-spin" />
                    <span className="font-mono text-[10px] text-[#5c554c] tracking-widest uppercase">
                      Generando QR...
                    </span>
                  </div>
                )}

                <div className="text-center space-y-2">
                  <p className="font-mono text-[10px] text-[#5c554c] uppercase tracking-wider">
                    Si el código expira, usa el botón de abajo para recargar uno nuevo.
                  </p>
                </div>
              </>
            )}
          </div>
        )}

        <div className="flex justify-between items-center pt-4 border-t border-[#2a2520]">
          {status !== "CONNECTED" && provider !== "ZERNIO" ? (
            <button
              onClick={fetchQR}
              disabled={loadingQR}
              style={{ color: terms.accentColor, borderColor: `${terms.accentColor}66` }}
              className="px-4 py-2 font-mono text-[10px] tracking-[0.2em] uppercase border transition-all disabled:opacity-50 hover:brightness-125"
            >
              {loadingQR ? "Generando QR..." : "🔄 Recargar Código QR"}
            </button>
          ) : (
            <div />
          )}
          <button
            onClick={handleManualCheck}
            disabled={checking}
            className="px-4 py-2 font-mono text-[10px] tracking-[0.2em] uppercase text-[#a89e90] border border-[#2a2520] hover:border-[#f3ece1] transition-all disabled:opacity-50"
          >
            {checking ? "Verificando..." : "Actualizar Estado"}
          </button>
        </div>
      </div>

      <StaffManager vertical={vertical} customTerms={customTerms} />

      <ServicesManager vertical={vertical} customTerms={customTerms} />

      {barbershopId && (
        <PushSubscriptionButton barbershopId={barbershopId} />
      )}
    </div>
  );
}
