"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

interface WebChatProps {
  barbershopId: string;
  barbershopName: string;
  barbershopLogoUrl?: string | null;
  staffId: string | null;
  rewardUnitSingular?: string;
  rewardUnitPlural?: string;
}

type Phase = "loading" | "phone" | "name" | "chat";

interface ChatMessage {
  id: string;
  role: "bot" | "user";
  text: string;
  time: string;
}

interface WebChatStaff {
  id: string;
  name: string;
  role: string;
  photoUrl: string | null;
}

interface WebChatProgress {
  serviceName: string | null;
  current: number;
  target: number;
  remaining: number;
  completed: boolean;
  total: number;
  isMultiService: boolean;
}

type FlowStep =
  | "NONE"
  | "PENDING"
  | "REJECTED"
  | "STAFF"
  | "RATING"
  | "FEEDBACK"
  | "REVIEW"
  | "DONE";

interface FlowState {
  hasVisit: boolean;
  visitId: string | null;
  status: string | null;
  sessionState: string;
  step: FlowStep;
  message: string | null;
  progress: WebChatProgress | null;
  assignedStaff: WebChatStaff | null;
  staffOptions: WebChatStaff[];
  rating: number | null;
  comment: string | null;
  reviewUrl: string | null;
  serviceName: string | null;
  customer: {
    name: string;
    whatsapp: string;
  };
}

interface PersistedChat {
  token: string;
  name: string;
  whatsapp: string;
  messages: ChatMessage[];
  flowState: FlowState | null;
  createdAt: number;
}

const STORAGE_TTL_MS = 12 * 60 * 60 * 1000;

function nowTime() {
  return new Date().toLocaleTimeString("es-EC", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function newId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function makeMessage(role: "bot" | "user", text: string): ChatMessage {
  return { id: newId(), role, text, time: nowTime() };
}

function ratingLabel(rating: number) {
  if (rating >= 5) return "Excelente";
  if (rating === 4) return "Muy bueno";
  if (rating === 3) return "Bueno";
  if (rating === 2) return "Regular";
  return "Malo";
}

function GoogleGIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function BusinessLogo({
  logoUrl,
  name,
  size = "md",
}: {
  logoUrl?: string | null;
  name: string;
  size?: "sm" | "md" | "lg";
}) {
  const sizeClass =
    size === "lg" ? "h-20 w-20 text-4xl" : size === "sm" ? "h-10 w-10 text-lg" : "h-11 w-11 text-xl";
  if (logoUrl) {
    return (
      <div
        className={`${sizeClass} shrink-0 rounded-full overflow-hidden bg-[#0a0807] border border-[#2a2520]`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={logoUrl}
          alt={`Logo de ${name}`}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }
  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} shrink-0 rounded-full bg-[#d97644] text-[#0a0807] flex items-center justify-center font-bold`}
    >
      ✂️
    </div>
  );
}

function StaffPhoto({
  staff,
  size = 64,
}: {
  staff: WebChatStaff;
  size?: number;
}) {
  if (staff.photoUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="shrink-0 rounded-2xl overflow-hidden border-2 border-[#d97644] bg-[#0a0807]"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={staff.photoUrl}
          alt={staff.name}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }
  return (
    <div
      style={{ width: size, height: size }}
      aria-hidden="true"
      className="shrink-0 rounded-2xl border-2 border-[#d97644] bg-[#1c1917] text-[#f3ece1] flex items-center justify-center font-display text-2xl"
    >
      {staff.name.charAt(0).toUpperCase() || "?"}
    </div>
  );
}

function ProgressCard({ progress }: { progress: WebChatProgress }) {
  const pct = Math.min(100, (progress.current / Math.max(1, progress.target)) * 100);
  return (
    <div className="bg-[#131110] border border-[#2a2520] rounded-2xl p-4 space-y-3 shadow-lg">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] uppercase tracking-widest text-[#a8a29e]">
          {progress.serviceName
            ? `Progreso · ${progress.serviceName}`
            : "Tu progreso"}
        </span>
        <span className="font-display text-xl text-[#f3ece1]">
          {progress.current}
          <span className="text-[#a8a29e] text-sm"> / {progress.target}</span>
        </span>
      </div>

      {progress.target <= 12 ? (
        <div
          className="flex flex-wrap items-center gap-2"
          role="img"
          aria-label={`${progress.current} de ${progress.target} completados`}
        >
          {Array.from({ length: progress.target }).map((_, index) => {
            const filled = index < progress.current;
            return (
              <span
                key={index}
                className={`h-6 w-6 sm:h-7 sm:w-7 rounded-full border-2 flex items-center justify-center transition-all ${
                  filled
                    ? "bg-[#d97644] border-[#d97644] shadow-[0_0_12px_rgba(217,118,68,0.45)]"
                    : "bg-[#0a0807] border-[#2a2520]"
                }`}
              >
                {filled && (
                  <span className="text-[10px] font-bold text-[#0a0807]">✓</span>
                )}
              </span>
            );
          })}
        </div>
      ) : (
        <div className="h-3 rounded-full bg-[#0a0807] border border-[#2a2520] overflow-hidden">
          <div
            className="h-full rounded-full bg-[#d97644] transition-all duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {progress.completed ? (
        <p className="text-sm font-semibold text-amber-300">
          🎉 ¡Premio disponible!
        </p>
      ) : (
        <p className="text-xs text-[#a8a29e]">
          Te faltan{" "}
          <span className="font-semibold text-[#f3ece1]">
            {progress.remaining}
          </span>{" "}
          para tu premio
        </p>
      )}
    </div>
  );
}

export default function WebChat({
  barbershopId,
  barbershopName,
  barbershopLogoUrl,
  staffId,
}: WebChatProps) {
  const storageKey = `barberos:webchat:${barbershopId}`;

  const [phase, setPhase] = useState<Phase>("loading");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [flowState, setFlowState] = useState<FlowState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [phone, setPhone] = useState("");
  const [pendingPhone, setPendingPhone] = useState("");
  const [nameInput, setNameInput] = useState("");

  const [token, setToken] = useState<string | null>(null);
  const [whatsapp, setWhatsapp] = useState("");

  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedRating, setSelectedRating] = useState(0);
  const [commentText, setCommentText] = useState("");

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const appendMessage = useCallback((role: "bot" | "user", text: string) => {
    setMessages((prev) => [...prev, makeMessage(role, text)]);
  }, []);

  // Restaurar sesión del chat (misma lógica de respaldo local)
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PersistedChat>;
          const isFresh =
            typeof parsed.createdAt === "number" &&
            Date.now() - parsed.createdAt < STORAGE_TTL_MS;
          if (
            isFresh &&
            typeof parsed.token === "string" &&
            Array.isArray(parsed.messages)
          ) {
            setToken(parsed.token);
            setWhatsapp(parsed.whatsapp || "");
            setMessages(parsed.messages);
            setFlowState(parsed.flowState || null);
            setPhase("chat");
            return;
          }
        }
        localStorage.removeItem(storageKey);
      } catch {
        // Continuar con el flujo normal si no hay almacenamiento
      }
      setPhase("phone");
    }, 0);

    return () => clearTimeout(timer);
  }, [storageKey]);

  // Persistir la conversación
  useEffect(() => {
    if (phase !== "chat" || !token) return;
    try {
      const payload: PersistedChat = {
        token,
        name: flowState?.customer?.name || "",
        whatsapp: flowState?.customer?.whatsapp || whatsapp,
        messages,
        flowState,
        createdAt: Date.now(),
      };
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch {
      // Ignorar cuota / modo privado
    }
  }, [phase, token, whatsapp, messages, flowState, storageKey]);

  // Auto-scroll al último mensaje / tarjeta
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, flowState, actionBusy]);

  // Enfocar el input de identificación
  useEffect(() => {
    if (phase !== "phone" && phase !== "name") return;
    const id = setTimeout(() => inputRef.current?.focus(), 80);
    return () => clearTimeout(id);
  }, [phase]);

  const doCheckIn = useCallback(
    async (sessionToken: string, name: string, greeting: string) => {
      const res = await fetch(`/api/webchat/${barbershopId}/checkin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: sessionToken, staffId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "No se pudo registrar tu check-in.");
      }

      setToken(sessionToken);
      setMessages((prev) => [
        ...prev,
        makeMessage("bot", greeting),
        makeMessage("user", data.userMessage),
      ]);
      setFlowState({
        hasVisit: true,
        visitId: data.visitId || null,
        status: "PENDING",
        sessionState: "IDLE",
        step: "PENDING",
        message: null,
        progress: null,
        assignedStaff: null,
        staffOptions: [],
        rating: null,
        comment: null,
        reviewUrl: null,
        serviceName: null,
        customer: {
          name: name || data.customer?.name || "",
          whatsapp: data.customer?.whatsapp || "",
        },
      });
      setPhase("chat");
    },
    [barbershopId, staffId]
  );

  const handlePhoneSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);

    const digits = phone.replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) {
      setError("Ingresa un número de WhatsApp válido (ej: 0991234567).");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/webchat/${barbershopId}/identify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "No se pudo verificar tu número.");
      }

      if (data.found && data.token) {
        const displayName = data.name || "";
        const greeting = displayName
          ? `¡Hola de nuevo, ${displayName}! 👋 Ya te tenía registrado.`
          : "¡Hola de nuevo! 👋 Ya te tenía registrado.";
        setWhatsapp(data.whatsapp || digits);
        await doCheckIn(data.token, displayName, greeting);
      } else {
        setPendingPhone(phone);
        setPhase("name");
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo verificar tu número."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleNameSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);

    const trimmedName = nameInput.trim();
    if (trimmedName.length < 2 || trimmedName.length > 50) {
      setError("Escribe tu nombre (entre 2 y 50 caracteres).");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`/api/webchat/${barbershopId}/identify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: pendingPhone, name: trimmedName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "No se pudo registrar tu nombre.");
      }
      if (!data.token) {
        throw new Error("No se pudo crear tu registro. Intenta de nuevo.");
      }
      setWhatsapp(data.whatsapp || "");
      await doCheckIn(
        data.token,
        data.name || trimmedName,
        `¡Listo, ${data.name || trimmedName}! 👋`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo registrar tu nombre."
      );
    } finally {
      setBusy(false);
    }
  };

  // Polling del estado de la visita (aprobación, técnico, progreso, calificación)
  useEffect(() => {
    if (phase !== "chat" || !token) return;
    let cancelled = false;

    const tick = async () => {
      try {
        const res = await fetch(
          `/api/webchat/${barbershopId}/status?token=${encodeURIComponent(token)}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = (await res.json()) as FlowState;
        if (cancelled) return;
        setFlowState(data);
      } catch {
        // Reintentar en el siguiente ciclo
      }
    };

    tick();
    const interval = setInterval(tick, 2500);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [phase, token, barbershopId]);

  const sendAction = async (
    text: string,
    userBubble?: string
  ): Promise<boolean> => {
    if (!token || actionBusy) return false;
    setActionError(null);
    setActionBusy(true);
    if (userBubble) appendMessage("user", userBubble);
    try {
      const res = await fetch(`/api/webchat/${barbershopId}/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "No se pudo enviar tu respuesta.");
      }
      if (data.state) {
        setFlowState(data.state);
      }
      return true;
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "No se pudo enviar tu respuesta."
      );
      return false;
    } finally {
      setActionBusy(false);
    }
  };

  const handleStaffSelect = async (staff: WebChatStaff) => {
    await sendAction(staff.name, `Me atendió ${staff.name}`);
  };

  const handleRatingSubmit = async () => {
    if (selectedRating < 1) {
      setActionError("Toca las estrellas para calificar.");
      return;
    }
    const ok = await sendAction(
      String(selectedRating),
      `Calificación: ${selectedRating} ${"⭐".repeat(selectedRating)}`
    );
    if (ok) setSelectedRating(0);
  };

  const handleCommentSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const text = commentText.trim();
    if (!text) {
      setActionError("Escribe tu comentario.");
      return;
    }
    const ok = await sendAction(text, text);
    if (ok) setCommentText("");
  };

  const statusLabel = (() => {
    if (!flowState) return "En línea";
    switch (flowState.step) {
      case "PENDING":
        return "Esperando confirmación";
      case "REJECTED":
        return "Check-in no validado";
      case "STAFF":
      case "RATING":
        return "Califica tu servicio";
      case "FEEDBACK":
        return "Cuéntanos tu experiencia";
      case "REVIEW":
        return "¡Gracias por tu visita!";
      case "DONE":
        return "Proceso completado";
      default:
        return "En línea";
    }
  })();

  if (phase === "loading") {
    return (
      <main className="min-h-dvh bg-[#0a0807] flex items-center justify-center p-6">
        <p className="font-mono text-xs text-[#a8a29e] animate-pulse">
          Cargando…
        </p>
      </main>
    );
  }

  // Pantallas grandes de identificación ANTES del chat
  if (phase === "phone" || phase === "name") {
    return (
      <main className="min-h-dvh bg-[#0a0807] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-[#131110] border border-[#2a2520] rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
          <div className="flex flex-col items-center text-center gap-3">
            <BusinessLogo
              logoUrl={barbershopLogoUrl}
              name={barbershopName}
              size="lg"
            />
            <h1 className="font-display text-2xl font-light text-[#f3ece1]">
              {barbershopName}
            </h1>
            <p className="text-sm text-[#a8a29e] leading-relaxed max-w-xs">
              {phase === "phone"
                ? "Ingresa tu número de WhatsApp para identificarte."
                : "No reconocí ese número. ¿Cómo te llamas?"}
            </p>
          </div>

          {phase === "phone" ? (
            <form onSubmit={handlePhoneSubmit} className="space-y-4">
              <label htmlFor="webchat-phone" className="sr-only">
                Tu número de WhatsApp
              </label>
              <input
                ref={inputRef}
                id="webchat-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Ej: 0991234567"
                disabled={busy}
                className="w-full h-16 rounded-2xl border-2 border-[#2a2520] bg-[#0a0807] px-4 text-center text-2xl font-mono tracking-wider text-[#f3ece1] placeholder:text-[#6b635a] focus:outline-none focus:border-[#d97644] disabled:opacity-60"
              />
              {error && (
                <p
                  role="alert"
                  className="rounded-xl border border-[#7f1d1d] bg-[#2a1212] px-3 py-2 text-sm text-[#fca5a5]"
                >
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={busy || !phone.trim()}
                className="w-full h-14 rounded-2xl bg-[#d97644] text-[#0a0807] font-bold text-base hover:bg-[#e08554] focus:outline-none focus:ring-2 focus:ring-[#f3ece1] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {busy ? "Verificando…" : "Continuar"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleNameSubmit} className="space-y-4">
              <label htmlFor="webchat-name" className="sr-only">
                Tu nombre
              </label>
              <input
                ref={inputRef}
                id="webchat-name"
                type="text"
                autoComplete="name"
                maxLength={50}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Escribe tu nombre"
                disabled={busy}
                className="w-full h-16 rounded-2xl border-2 border-[#2a2520] bg-[#0a0807] px-4 text-center text-2xl text-[#f3ece1] placeholder:text-[#6b635a] focus:outline-none focus:border-[#d97644] disabled:opacity-60"
              />
              {error && (
                <p
                  role="alert"
                  className="rounded-xl border border-[#7f1d1d] bg-[#2a1212] px-3 py-2 text-sm text-[#fca5a5]"
                >
                  {error}
                </p>
              )}
              <button
                type="submit"
                disabled={busy || !nameInput.trim()}
                className="w-full h-14 rounded-2xl bg-[#d97644] text-[#0a0807] font-bold text-base hover:bg-[#e08554] focus:outline-none focus:ring-2 focus:ring-[#f3ece1] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {busy ? "Guardando…" : "Continuar"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setPhase("phone");
                }}
                disabled={busy}
                className="w-full min-h-11 text-xs font-mono uppercase tracking-widest text-[#a8a29e] hover:text-[#f3ece1] transition-colors"
              >
                Cambiar número
              </button>
            </form>
          )}
        </div>
      </main>
    );
  }

  const step = flowState?.step || "NONE";

  return (
    <main className="min-h-dvh bg-[#0a0807] flex justify-center sm:py-6">
      <div className="w-full sm:max-w-md flex flex-col h-dvh sm:h-[calc(100dvh-3rem)] bg-[#131110] sm:border sm:border-[#2a2520] sm:rounded-2xl overflow-hidden">
        {/* Cabecera */}
        <header className="flex items-center gap-3 px-4 py-3 bg-[#131110] border-b border-[#2a2520]">
          <BusinessLogo
            logoUrl={barbershopLogoUrl}
            name={barbershopName}
            size="md"
          />
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-semibold text-[#f3ece1] truncate">
              {barbershopName}
            </h1>
            <p className="text-xs text-[#a8a29e] flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block h-2 w-2 rounded-full bg-emerald-400"
              />
              <span className="truncate">{statusLabel}</span>
            </p>
          </div>
        </header>

        {/* Contenido: mensajes + tarjetas visuales del flujo */}
        <div
          role="log"
          aria-live="polite"
          aria-label="Conversación"
          className="flex-1 overflow-y-auto px-3 py-4 space-y-3 bg-[#0a0807]"
        >
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${
                msg.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              <div
                className={`max-w-[85%] px-3.5 py-2.5 text-[15px] leading-relaxed whitespace-pre-line break-words shadow-sm ${
                  msg.role === "user"
                    ? "bg-[#d97644] text-[#0a0807] rounded-2xl rounded-tr-sm"
                    : "bg-[#1c1917] text-[#f3ece1] border border-[#2a2520] rounded-2xl rounded-tl-sm"
                }`}
              >
                <p>{msg.text}</p>
                <p
                  className={`mt-1 text-[10px] text-right ${
                    msg.role === "user" ? "text-[#0a0807]/70" : "text-[#a8a29e]"
                  }`}
                >
                  {msg.time}
                </p>
              </div>
            </div>
          ))}

          {/* Tarjeta: esperando confirmación del check-in */}
          {step === "PENDING" && (
            <div className="bg-[#131110] border border-[#2a2520] rounded-2xl p-4 flex items-center gap-3 shadow-lg">
              <span
                aria-hidden="true"
                className="h-5 w-5 shrink-0 rounded-full border-2 border-[#d97644] border-t-transparent animate-spin"
              />
              <div>
                <p className="text-sm font-medium text-[#f3ece1]">
                  Check-in enviado
                </p>
                <p className="text-xs text-[#a8a29e]">
                  Esperando confirmación en caja…
                </p>
              </div>
            </div>
          )}

          {/* Tarjeta: rechazado */}
          {step === "REJECTED" && (
            <div className="bg-[#131110] border border-[#7f1d1d] rounded-2xl p-4 text-sm text-[#fca5a5] shadow-lg">
              {flowState?.message ||
                "No pudimos validar tu check-in. Por favor, acércate a la caja. ✂️"}
            </div>
          )}

          {/* Tarjetas del flujo aprobado */}
          {step !== "PENDING" && step !== "REJECTED" && step !== "NONE" && flowState && (
            <>
              {flowState.progress && (
                <ProgressCard progress={flowState.progress} />
              )}

              {/* Selección de técnico (solo si el negocio tiene equipo y no vino asignado) */}
              {step === "STAFF" && (
                <div className="bg-[#131110] border border-[#2a2520] rounded-2xl p-4 space-y-3 shadow-lg">
                  <p className="font-display text-lg text-[#f3ece1] text-center">
                    ¿Quién te atendió hoy?
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {flowState.staffOptions.map((staff) => (
                      <button
                        key={staff.id}
                        type="button"
                        onClick={() => handleStaffSelect(staff)}
                        disabled={actionBusy}
                        className="flex flex-col items-center gap-2 p-3 rounded-2xl border border-[#2a2520] bg-[#0a0807] hover:border-[#d97644] focus:outline-none focus:ring-2 focus:ring-[#d97644] disabled:opacity-60 transition-colors"
                      >
                        <StaffPhoto staff={staff} size={64} />
                        <span className="text-sm font-medium text-[#f3ece1] text-center">
                          {staff.name}
                        </span>
                      </button>
                    ))}
                  </div>
                  {actionError && (
                    <p
                      role="alert"
                      className="rounded-xl border border-[#7f1d1d] bg-[#2a1212] px-3 py-2 text-xs text-[#fca5a5]"
                    >
                      {actionError}
                    </p>
                  )}
                </div>
              )}

              {/* Card del técnico que atendió + estrellas interactivas */}
              {step === "RATING" && (
                <>
                  {flowState.assignedStaff && (
                    <div className="bg-[#131110] border border-[#2a2520] rounded-2xl p-4 flex items-center gap-3 shadow-lg">
                      <StaffPhoto staff={flowState.assignedStaff} size={72} />
                      <div className="min-w-0">
                        <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-[#d97644]">
                          Te atendió
                        </p>
                        <p className="font-display text-xl font-light text-[#f3ece1] truncate">
                          {flowState.assignedStaff.name}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="bg-[#131110] border border-[#2a2520] rounded-2xl p-4 space-y-3 text-center shadow-lg">
                    <div>
                      <p className="font-display text-lg font-light text-[#f3ece1] leading-snug">
                        {flowState.serviceName
                          ? `¿Cómo calificas tu servicio de ${flowState.serviceName}?`
                          : "¿Cómo calificas tu atención?"}
                      </p>
                      <p className="mt-1 text-[11px] text-[#a8a29e]">
                        Toca las estrellas para calificar
                      </p>
                    </div>

                    <div
                      className="flex items-center justify-center gap-1"
                      role="group"
                      aria-label="Calificación de 1 a 5 estrellas"
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => {
                            setSelectedRating(n);
                            setActionError(null);
                          }}
                          disabled={actionBusy}
                          aria-label={`${n} estrella${n === 1 ? "" : "s"}`}
                          aria-pressed={n <= selectedRating}
                          className={`h-12 w-12 flex items-center justify-center text-4xl sm:text-[44px] leading-none transition-transform active:scale-90 disabled:opacity-60 ${
                            n <= selectedRating
                              ? "text-amber-400 drop-shadow-[0_0_10px_rgba(251,191,36,0.5)] scale-105"
                              : "text-[#3a3530] hover:text-amber-400/70"
                          }`}
                        >
                          ★
                        </button>
                      ))}
                    </div>

                    {selectedRating > 0 && (
                      <p className="text-xs font-mono text-amber-300">
                        {ratingLabel(selectedRating)} · {selectedRating}/5
                      </p>
                    )}

                    {actionError && (
                      <p
                        role="alert"
                        className="rounded-xl border border-[#7f1d1d] bg-[#2a1212] px-3 py-2 text-xs text-[#fca5a5]"
                      >
                        {actionError}
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={handleRatingSubmit}
                      disabled={actionBusy || selectedRating === 0}
                      className="w-full min-h-12 rounded-xl bg-[#d97644] text-[#0a0807] font-bold text-sm hover:bg-[#e08554] focus:outline-none focus:ring-2 focus:ring-[#f3ece1] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                      {actionBusy ? "Enviando…" : "Enviar calificación"}
                    </button>
                  </div>
                </>
              )}

              {/* Último paso: comentario (1-4 estrellas) */}
              {step === "FEEDBACK" && (
                <form
                  onSubmit={handleCommentSubmit}
                  className="bg-[#131110] border border-[#2a2520] rounded-2xl p-4 space-y-3 shadow-lg"
                >
                  <p className="font-display text-lg font-light text-[#f3ece1]">
                    ¿Qué podemos mejorar?
                  </p>
                  <textarea
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    rows={3}
                    maxLength={500}
                    placeholder="Escribe tu comentario…"
                    disabled={actionBusy}
                    aria-label="Tu comentario"
                    className="w-full rounded-xl border border-[#2a2520] bg-[#0a0807] p-3 text-sm text-[#f3ece1] placeholder:text-[#6b635a] focus:outline-none focus:ring-2 focus:ring-[#d97644] resize-none disabled:opacity-60"
                  />
                  {actionError && (
                    <p
                      role="alert"
                      className="rounded-xl border border-[#7f1d1d] bg-[#2a1212] px-3 py-2 text-xs text-[#fca5a5]"
                    >
                      {actionError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={actionBusy || !commentText.trim()}
                    className="w-full min-h-12 rounded-xl bg-[#d97644] text-[#0a0807] font-bold text-sm hover:bg-[#e08554] focus:outline-none focus:ring-2 focus:ring-[#f3ece1] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    {actionBusy ? "Enviando…" : "Enviar comentario"}
                  </button>
                </form>
              )}

              {/* Último paso: reseña en Google (5 estrellas) */}
              {step === "REVIEW" && (
                <div className="bg-[#131110] border border-[#2a2520] rounded-2xl p-5 space-y-4 text-center shadow-lg">
                  <div className="mx-auto h-12 w-12 rounded-full bg-white flex items-center justify-center shadow">
                    <GoogleGIcon size={26} />
                  </div>
                  <div>
                    <p className="font-display text-xl font-light text-[#f3ece1]">
                      ¡Gracias por tu 5 ⭐!
                    </p>
                    <p className="text-sm text-[#a8a29e] mt-1">
                      ¿Nos ayudas con una reseña en Google?
                    </p>
                  </div>
                  {flowState.reviewUrl && (
                    <a
                      href={flowState.reviewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-2 w-full min-h-12 rounded-xl bg-white text-[#1f1f1f] font-semibold text-sm hover:bg-[#f3ece1] focus:outline-none focus:ring-2 focus:ring-[#d97644] transition-colors"
                    >
                      <GoogleGIcon size={18} />
                      Escribir reseña en Google ↗
                    </a>
                  )}
                </div>
              )}

              {/* Proceso terminado */}
              {step === "DONE" && (
                <div className="bg-[#131110] border border-[#2a2520] rounded-2xl p-5 text-center space-y-2 shadow-lg">
                  <div className="text-3xl" aria-hidden="true">
                    🙌
                  </div>
                  <p className="font-display text-lg font-light text-[#f3ece1]">
                    ¡Gracias por tu visita!
                  </p>
                  {flowState.comment && (
                    <p className="text-xs text-[#a8a29e]">
                      Comentario recibido ✅
                    </p>
                  )}
                </div>
              )}
            </>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>
    </main>
  );
}
