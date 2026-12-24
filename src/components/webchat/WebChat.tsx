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

type PromptKind = "approval" | "staff" | "rating" | "feedback" | "review" | "done";

// Mapa explícito: el prompt usa minúsculas y el FlowStep del servidor mayúsculas.
const FLOW_STEP_BY_KIND: Record<PromptKind, FlowStep | null> = {
  approval: null,
  staff: "STAFF",
  rating: "RATING",
  feedback: "FEEDBACK",
  review: "REVIEW",
  done: "DONE",
};

interface ChatMessage {
  id: string;
  role: "bot" | "user";
  text: string;
  time: string;
  prompt?: {
    kind: PromptKind;
    visitId: string | null;
  };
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

// Una sesión de chat a medias dura 30 minutos; al completar el flujo se borra
// de inmediato para que el siguiente escaneo del QR empiece un check-in nuevo.
const STORAGE_TTL_MS = 30 * 60 * 1000;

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

function currentTimestamp() {
  return Date.now();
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



export default function WebChat({
  barbershopId,
  barbershopName,
  barbershopLogoUrl,
  staffId,
}: WebChatProps) {
  const storageKey = `barberos:webchat:v4:${barbershopId}`;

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
  const actionBusyRef = useRef(false);
  const lastActionAtRef = useRef(0);
  const pollSeqRef = useRef(0);
  const initialSyncDoneRef = useRef(false);
  const submitBusyRef = useRef(false);

  const appendMessage = useCallback((role: "bot" | "user", text: string) => {
    setMessages((prev) => [...prev, makeMessage(role, text)]);
  }, []);

  // Convierte cada paso del flujo en un mensaje del sistema dentro de la
  // conversación (burbuja bot), sin duplicarlos si ya existen.
  const syncPrompts = useCallback((state: FlowState) => {
    if (!state.hasVisit || state.status !== "APPROVED") return;
    const visitKey = state.visitId || "visit";
    const wanted: { kind: PromptKind; text: string }[] = [];

    const laterSteps: FlowStep[] = ["STAFF", "RATING", "FEEDBACK", "REVIEW", "DONE"];
    if (!laterSteps.includes(state.step)) return;

    wanted.push({
      kind: "approval",
      text: state.serviceName
        ? `✂️ ¡Tu check-in ha sido aprobado!\n📋 ${state.serviceName}`
        : "✂️ ¡Tu check-in ha sido aprobado!",
    });

    if (state.step === "STAFF") {
      wanted.push({ kind: "staff", text: "¿Quién te atendió hoy?" });
    } else if (state.step === "RATING") {
      wanted.push({
        kind: "rating",
        text: state.serviceName
          ? `Del 1 al 5, ¿cómo calificas tu servicio de ${state.serviceName} hoy? ⭐`
          : "Del 1 al 5, ¿cómo calificas tu atención hoy? ⭐",
      });
    } else if (state.step === "FEEDBACK") {
      wanted.push({ kind: "feedback", text: "¿Qué podemos mejorar?" });
    } else if (state.step === "REVIEW") {
      wanted.push({
        kind: "review",
        text: "¡Gracias por tu 5 ⭐! ¿Nos ayudas con una reseña en Google?",
      });
    } else if (state.step === "DONE") {
      wanted.push({ kind: "done", text: "¡Gracias por tu visita! 🙌" });
    }

    setMessages((prev) => {
      const existing = new Set(
        prev
          .filter((m) => m.prompt)
          .map((m) => `${m.prompt!.visitId || ""}:${m.prompt!.kind}`)
      );
      const additions: ChatMessage[] = [];
      for (const item of wanted) {
        const key = `${visitKey}:${item.kind}`;
        if (existing.has(key)) continue;
        existing.add(key);
        additions.push({
          id: newId(),
          role: "bot",
          text: item.text,
          time: nowTime(),
          prompt: { kind: item.kind, visitId: state.visitId },
        });
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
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
          const alreadyCompleted =
            parsed.flowState?.step === "DONE" ||
            parsed.flowState?.step === "REVIEW";
          if (
            isFresh &&
            !alreadyCompleted &&
            typeof parsed.token === "string" &&
            Array.isArray(parsed.messages)
          ) {
            setToken(parsed.token);
            setWhatsapp(parsed.whatsapp || "");
            setMessages(parsed.messages);
            setFlowState(parsed.flowState || null);
            if (parsed.flowState) syncPrompts(parsed.flowState);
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
  }, [storageKey, syncPrompts]);

  // Limpiar la sesión y empezar un check-in nuevo desde cero.
  const startNewCheckIn = () => {
    actionBusyRef.current = false;
    submitBusyRef.current = false;
    pollSeqRef.current += 1;
    initialSyncDoneRef.current = false;
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Ignorar
    }
    setToken(null);
    setWhatsapp("");
    setMessages([]);
    setFlowState(null);
    setSelectedRating(0);
    setCommentText("");
    setActionError(null);
    setError(null);
    setPhone("");
    setPendingPhone("");
    setNameInput("");
    setBusy(false);
    setActionBusy(false);
    setPhase("phone");
  };

  // Persistir la conversación solo mientras el flujo sigue en curso.
  // Al completarlo se limpia: el próximo escaneo del QR inicia de cero.
  useEffect(() => {
    if (phase !== "chat" || !token) return;
    if (flowState?.step === "DONE" || flowState?.step === "REVIEW") {
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // Ignorar
      }
      return;
    }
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

      initialSyncDoneRef.current = true;
      setToken(sessionToken);
      // Iniciar la conversación limpia para este check-in (evita prompts de
      // visitas anteriores queden mezclados).
      setMessages([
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
    if (submitBusyRef.current) return;
    setError(null);

    const digits = phone.replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) {
      setError("Ingresa un número de WhatsApp válido (ej: 0991234567).");
      return;
    }

    submitBusyRef.current = true;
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
      submitBusyRef.current = false;
      setBusy(false);
    }
  };

  const handleNameSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitBusyRef.current) return;
    setError(null);

    const trimmedName = nameInput.trim();
    if (trimmedName.length < 2 || trimmedName.length > 50) {
      setError("Escribe tu nombre (entre 2 y 50 caracteres).");
      return;
    }

    submitBusyRef.current = true;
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
      submitBusyRef.current = false;
      setBusy(false);
    }
  };

  // Consulta de estado optimizada:
  // - Si no hay estado cargado (sesión vieja restaurada): 1 consulta completa.
  // - Solo se hace polling MIENTRAS el check-in está PENDING (esperando al
  //   barbero), con endpoint ligero de 1 consulta cada 5s.
  // - Aprobado/rechazado o en calificación: CERO polling (las respuestas del
  //   usuario ya devuelven el estado nuevo en el POST /message).
  const flowStep = flowState?.step;
  useEffect(() => {
    if (phase !== "chat" || !token) return;
    let cancelled = false;

    const fetchFullState = async () => {
      const seq = pollSeqRef.current;
      try {
        const res = await fetch(
          `/api/webchat/${barbershopId}/status?token=${encodeURIComponent(token)}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = (await res.json()) as FlowState;
        if (cancelled || seq !== pollSeqRef.current) return;
        setFlowState(data);
        syncPrompts(data);
      } catch {
        // Reintentar después si sigue PENDING
      }
    };

    // Al abrir/restaurar el chat, sincronizar SIEMPRE 1 vez con el servidor
    // para recuperar sesiones que quedaron en un estado viejo o atascado.
    if (!initialSyncDoneRef.current) {
      initialSyncDoneRef.current = true;
      fetchFullState();
      return () => {
        cancelled = true;
      };
    }

    if (!flowState) {
      fetchFullState();
      return () => {
        cancelled = true;
      };
    }

    if (flowStep !== "PENDING") {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const POLL_MS = 5000;

    const schedule = (delay: number) => {
      if (cancelled) return;
      if (timer) clearTimeout(timer);
      if (document.hidden) return;
      timer = setTimeout(check, delay);
    };

    const check = async () => {
      if (cancelled) return;
      if (actionBusyRef.current || document.hidden) {
        schedule(POLL_MS);
        return;
      }
      try {
        const res = await fetch(
          `/api/webchat/${barbershopId}/status?token=${encodeURIComponent(
            token
          )}&light=1`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          schedule(POLL_MS);
          return;
        }
        const data = (await res.json()) as { status?: string | null };
        if (cancelled) return;
        if (data.status && data.status !== "PENDING") {
          // Cambió el estado (aprobado/rechazado): traer el estado completo 1 vez
          await fetchFullState();
          return;
        }
      } catch {
        // Reintentar
      }
      schedule(POLL_MS);
    };

    const handleVisibility = () => {
      if (!document.hidden) schedule(500);
    };

    document.addEventListener("visibilitychange", handleVisibility);
    schedule(POLL_MS);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [phase, token, barbershopId, flowStep, flowState, syncPrompts]);

  const sendAction = async (
    text: string,
    userBubble?: string
  ): Promise<boolean> => {
    if (!token || actionBusyRef.current) return false;
    actionBusyRef.current = true;
    lastActionAtRef.current = currentTimestamp();
    pollSeqRef.current += 1;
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
        syncPrompts(data.state);
      }
      return true;
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "No se pudo enviar tu respuesta."
      );
      return false;
    } finally {
      actionBusyRef.current = false;
      lastActionAtRef.current = currentTimestamp();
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

  // El control interactivo se muestra en la burbuja más reciente de ese tipo,
  // sin depender de que el visitId guardado coincida (evita quedar trabado si
  // hubo un check-in anterior o una sesión restaurada).
  const lastPromptIdByKind = new Map<PromptKind, string>();
  messages.forEach((msg) => {
    if (msg.prompt) lastPromptIdByKind.set(msg.prompt.kind, msg.id);
  });

  return (
    <main className="min-h-dvh bg-[#0a0807] flex justify-center sm:py-6">
      <div className="w-full sm:max-w-md flex flex-col h-dvh sm:h-[calc(100dvh-3rem)] bg-[#131110] sm:border sm:border-[#2a2520] sm:rounded-2xl overflow-hidden">
        {/* Cabecera fija con progreso siempre visible debajo del nombre */}
        <header className="bg-[#131110] border-b border-[#2a2520] shrink-0">
          <div className="flex items-center gap-3 px-4 py-3">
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
            <button
              type="button"
              onClick={startNewCheckIn}
              disabled={actionBusy}
              aria-label="Iniciar nuevo check-in"
              title="Iniciar nuevo check-in"
              className="shrink-0 min-h-11 px-3 rounded-xl border border-[#2a2520] bg-[#0a0807] text-[11px] font-mono uppercase tracking-wider text-[#a8a29e] hover:text-[#f3ece1] hover:border-[#d97644] focus:outline-none focus:ring-2 focus:ring-[#d97644] disabled:opacity-50 transition-colors"
            >
              ↻ Nuevo
            </button>
          </div>

          {flowState?.progress && (() => {
            const p = flowState.progress;
            const pct = Math.min(
              100,
              (p.current / Math.max(1, p.target)) * 100
            );
            return (
              <div className="px-4 pb-3">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-mono text-[10px] uppercase tracking-widest text-[#a8a29e] truncate">
                    Progreso{p.serviceName ? ` · ${p.serviceName}` : ""}
                  </span>
                  <span className="font-mono text-xs text-[#f3ece1] shrink-0">
                    {p.current}/{p.target}
                    {p.completed ? " 🎁" : ""}
                  </span>
                </div>
                <div
                  className="h-1.5 rounded-full bg-[#0a0807] border border-[#2a2520] overflow-hidden"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={p.target}
                  aria-valuenow={p.current}
                  aria-label="Progreso de fidelidad"
                >
                  <div
                    className="h-full rounded-full bg-[#d97644] transition-all duration-500"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })()}
        </header>

        {/* Contenido: conversación (mensajes del sistema + respuestas) */}
        <div
          role="log"
          aria-live="polite"
          aria-label="Conversación"
          className="flex-1 overflow-y-auto px-3 py-4 space-y-3 bg-[#0a0807]"
        >
          {messages.map((msg) => {
            if (msg.prompt) {
              const kind = msg.prompt.kind;
              const active =
                flowState !== null &&
                FLOW_STEP_BY_KIND[kind] === flowState.step &&
                lastPromptIdByKind.get(kind) === msg.id;
              return (
                <div key={msg.id} className="flex justify-start">
                  <div className="max-w-[90%] px-3.5 py-2.5 text-[15px] leading-relaxed shadow-sm bg-[#1c1917] text-[#f3ece1] border border-[#2a2520] rounded-2xl rounded-tl-sm">
                    <p className="whitespace-pre-line break-words">{msg.text}</p>

                    {active && kind === "staff" && flowState && (
                      <div className="mt-3 space-y-2">
                        {flowState.staffOptions.length === 0 && (
                          <div className="space-y-2">
                            <p className="text-xs text-[#a8a29e]">
                              No se pudieron cargar los técnicos.
                            </p>
                            <button
                              type="button"
                              onClick={() => window.location.reload()}
                              className="w-full min-h-11 rounded-xl border border-[#2a2520] bg-[#0a0807] text-xs font-mono uppercase tracking-wider text-[#f3ece1] hover:border-[#d97644]"
                            >
                              Reintentar
                            </button>
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                          {flowState.staffOptions.map((staff) => (
                            <button
                              key={staff.id}
                              type="button"
                              onClick={() => handleStaffSelect(staff)}
                              disabled={actionBusy}
                              className="flex flex-col items-center gap-1.5 p-2.5 rounded-xl border border-[#2a2520] bg-[#0a0807] hover:border-[#d97644] focus:outline-none focus:ring-2 focus:ring-[#d97644] disabled:opacity-60 transition-colors"
                            >
                              <StaffPhoto staff={staff} size={56} />
                              <span className="text-xs font-medium text-[#f3ece1] text-center">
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

                    {active && kind === "rating" && flowState && (
                      <div className="mt-3 space-y-2">
                        {flowState.assignedStaff && (
                          <div className="flex items-center gap-3 rounded-xl bg-[#0a0807] border border-[#2a2520] p-2.5">
                            <StaffPhoto
                              staff={flowState.assignedStaff}
                              size={56}
                            />
                            <div className="min-w-0">
                              <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-[#d97644]">
                                Te atendió
                              </p>
                              <p className="font-display text-lg font-light text-[#f3ece1] truncate">
                                {flowState.assignedStaff.name}
                              </p>
                            </div>
                          </div>
                        )}

                        <p className="text-[11px] text-[#a8a29e]">
                          Toca las estrellas para calificar
                        </p>

                        <div
                          className="flex items-center justify-center gap-0.5"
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
                              className={`h-11 w-11 flex items-center justify-center text-4xl leading-none transition-transform active:scale-90 disabled:opacity-60 ${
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
                          <p className="text-xs font-mono text-amber-300 text-center">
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
                          className="w-full min-h-11 rounded-xl bg-[#d97644] text-[#0a0807] font-bold text-sm hover:bg-[#e08554] focus:outline-none focus:ring-2 focus:ring-[#f3ece1] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                        >
                          {actionBusy ? "Enviando…" : "Enviar calificación"}
                        </button>
                      </div>
                    )}

                    {active && kind === "feedback" && (
                      <form
                        onSubmit={handleCommentSubmit}
                        className="mt-3 space-y-2"
                      >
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
                          className="w-full min-h-11 rounded-xl bg-[#d97644] text-[#0a0807] font-bold text-sm hover:bg-[#e08554] focus:outline-none focus:ring-2 focus:ring-[#f3ece1] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                        >
                          {actionBusy ? "Enviando…" : "Enviar comentario"}
                        </button>
                      </form>
                    )}

                    {active && kind === "review" && flowState?.reviewUrl && (
                      <a
                        href={flowState.reviewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-3 flex items-center justify-center gap-2 w-full min-h-11 rounded-xl bg-white text-[#1f1f1f] font-semibold text-sm hover:bg-[#f3ece1] focus:outline-none focus:ring-2 focus:ring-[#d97644] transition-colors px-3"
                      >
                        <GoogleGIcon size={18} />
                        Escribir reseña en Google ↗
                      </a>
                    )}

                    {active && kind === "done" && flowState?.comment && (
                      <p className="mt-1 text-xs text-[#a8a29e]">
                        Comentario recibido ✅
                      </p>
                    )}

                    <p className="mt-1 text-[10px] text-right text-[#a8a29e]">
                      {msg.time}
                    </p>
                  </div>
                </div>
              );
            }

            return (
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
                      msg.role === "user"
                        ? "text-[#0a0807]/70"
                        : "text-[#a8a29e]"
                    }`}
                  >
                    {msg.time}
                  </p>
                </div>
              </div>
            );
          })}

          {step === "PENDING" && (
            <div className="flex justify-start">
              <div className="max-w-[85%] px-3.5 py-2.5 text-[15px] leading-relaxed shadow-sm bg-[#1c1917] text-[#f3ece1] border border-[#2a2520] rounded-2xl rounded-tl-sm flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 rounded-full border-2 border-[#d97644] border-t-transparent animate-spin"
                />
                <p>Check-in enviado. Esperando confirmación en caja…</p>
              </div>
            </div>
          )}

          {step === "REJECTED" && (
            <div className="flex justify-start">
              <div className="max-w-[85%] px-3.5 py-2.5 text-[15px] leading-relaxed shadow-sm bg-[#1c1917] text-[#fca5a5] border border-[#7f1d1d] rounded-2xl rounded-tl-sm">
                {flowState?.message ||
                  "No pudimos validar tu check-in. Por favor, acércate a la caja. ✂️"}
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>
    </main>
  );
}
