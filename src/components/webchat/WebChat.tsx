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
  staffId: string | null;
  rewardUnitSingular: string;
  rewardUnitPlural: string;
}

type Phase = "loading" | "phone" | "name" | "chat";

interface ChatMessage {
  id: string;
  role: "bot" | "user";
  text: string;
  time: string;
}

interface PersistedChat {
  token: string;
  name: string;
  whatsapp: string;
  messages: ChatMessage[];
  visitId: string | null;
  visitStatus: string | null;
  sessionState: string;
  notifiedKey: string | null;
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

export default function WebChat({
  barbershopId,
  barbershopName,
  staffId,
  rewardUnitSingular,
  rewardUnitPlural,
}: WebChatProps) {
  const storageKey = `barberos:webchat:${barbershopId}`;

  const [phase, setPhase] = useState<Phase>("loading");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [phone, setPhone] = useState("");
  const [pendingPhone, setPendingPhone] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [replyInput, setReplyInput] = useState("");

  const [token, setToken] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [visitId, setVisitId] = useState<string | null>(null);
  const [visitStatus, setVisitStatus] = useState<string | null>(null);
  const [sessionState, setSessionState] = useState("IDLE");

  const notifiedKeyRef = useRef<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const appendMessage = useCallback((role: "bot" | "user", text: string) => {
    setMessages((prev) => [...prev, makeMessage(role, text)]);
  }, []);

  const appendMessages = useCallback(
    (items: { role: "bot" | "user"; text: string }[]) => {
      setMessages((prev) => [
        ...prev,
        ...items.map((item) => makeMessage(item.role, item.text)),
      ]);
    },
    []
  );

  // Restaurar sesión del chat (recarga / volver a abrir la página)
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
            setCustomerName(parsed.name || "");
            setWhatsapp(parsed.whatsapp || "");
            setMessages(parsed.messages);
            setVisitId(parsed.visitId || null);
            setVisitStatus(parsed.visitStatus || null);
            setSessionState(parsed.sessionState || "IDLE");
            notifiedKeyRef.current = parsed.notifiedKey || null;
            setPhase("chat");
            return;
          }
        }
        localStorage.removeItem(storageKey);
      } catch {
        // Si falla el almacenamiento, seguimos con el flujo normal
      }

      setMessages([
        makeMessage(
          "bot",
          `¡Hola! 👋 Bienvenido a ${barbershopName}. Para registrar tu visita, ingresa tu número de WhatsApp.`
        ),
      ]);
      setPhase("phone");
    }, 0);

    return () => clearTimeout(timer);
  }, [barbershopName, storageKey]);

  // Persistir el chat mientras está activo
  useEffect(() => {
    if (phase !== "chat" || !token) return;
    try {
      const payload: PersistedChat = {
        token,
        name: customerName,
        whatsapp,
        messages,
        visitId,
        visitStatus,
        sessionState,
        notifiedKey: notifiedKeyRef.current,
        createdAt: Date.now(),
      };
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch {
      // Ignorar cuota / modo privado
    }
  }, [
    phase,
    token,
    customerName,
    whatsapp,
    messages,
    visitId,
    visitStatus,
    sessionState,
    storageKey,
  ]);

  // Auto-scroll al último mensaje
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  // Enfocar el input correspondiente al cambiar de paso
  useEffect(() => {
    if (phase === "loading") return;
    const id = setTimeout(() => inputRef.current?.focus(), 80);
    return () => clearTimeout(id);
  }, [phase]);

  const doCheckIn = useCallback(
    async (sessionToken: string, name: string) => {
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
      setCustomerName(name);
      setVisitId(data.visitId || null);
      setVisitStatus("PENDING");
      setSessionState("IDLE");
      appendMessages([
        { role: "user", text: data.userMessage },
        { role: "bot", text: data.reply },
      ]);
      setPhase("chat");
    },
    [barbershopId, staffId, appendMessages]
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
        const cuts = Number(data.cutsCount || 0);
        const cutsLabel = cuts === 1 ? rewardUnitSingular : rewardUnitPlural;
        const greeting = displayName
          ? `¡Hola de nuevo, ${displayName}! 👋`
          : "¡Hola de nuevo! 👋";
        const detail =
          cuts > 0
            ? ` Ya te tenía registrado con ${cuts} ${cutsLabel}.`
            : " Ya te tenía registrado.";
        appendMessage("bot", `${greeting}${detail}`);
        await doCheckIn(data.token, displayName);
      } else {
        setPendingPhone(phone);
        appendMessage(
          "bot",
          "No encontré ese número por aquí. ¿Cómo te llamas?"
        );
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
      appendMessage(
        "bot",
        `¡Gracias, ${trimmedName}!  Ya te registré.`
      );
      await doCheckIn(data.token, data.name || trimmedName);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo registrar tu nombre."
      );
    } finally {
      setBusy(false);
    }
  };

  // Polling del estado de la visita: detecta aprobación / rechazo del barbero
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
        const data = await res.json();
        if (cancelled) return;

        if (data.visitId) setVisitId(data.visitId);
        if (data.status) setVisitStatus(data.status);
        if (data.sessionState) setSessionState(data.sessionState);

        if (data.visitId && data.status) {
          const key = `${data.visitId}:${data.status}`;
          if (
            data.status !== "PENDING" &&
            data.message &&
            notifiedKeyRef.current !== key
          ) {
            notifiedKeyRef.current = key;
            appendMessage("bot", data.message);
          }
        }
      } catch {
        // Reintentar en el siguiente ciclo
      }
    };

    tick();
    const interval = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [phase, token, barbershopId, appendMessage]);

  const handleReplySubmit = async (event: FormEvent) => {
    event.preventDefault();
    const text = replyInput.trim();
    if (!text || busy || !token) return;

    setError(null);
    setBusy(true);
    appendMessage("user", text);
    setReplyInput("");
    try {
      const res = await fetch(`/api/webchat/${barbershopId}/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "No se pudo enviar tu mensaje.");
      }
      if (typeof data.sessionState === "string") {
        setSessionState(data.sessionState);
      }
      if (Array.isArray(data.replies) && data.replies.length > 0) {
        appendMessages(
          data.replies.map((reply: string) => ({ role: "bot", text: reply }))
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo enviar tu mensaje."
      );
    } finally {
      setBusy(false);
    }
  };

  const canReply =
    phase === "chat" &&
    visitStatus !== "REJECTED" &&
    (sessionState === "AWAITING_STAFF" ||
      sessionState === "AWAITING_RATING" ||
      sessionState === "AWAITING_FEEDBACK");

  const chatPlaceholder =
    visitStatus === "REJECTED"
      ? "Chat finalizado"
      : sessionState === "AWAITING_STAFF"
      ? "Escribe el número o nombre de quien te atendió…"
      : sessionState === "AWAITING_RATING"
      ? "Escribe un número del 1 al 5…"
      : sessionState === "AWAITING_FEEDBACK"
      ? "Cuéntanos qué podemos mejorar…"
      : visitStatus === "PENDING"
      ? "Espera a que el barbero confirme tu check-in…"
      : "¡Proceso completado! Gracias 🙌";

  const statusLabel =
    phase !== "chat"
      ? "En línea"
      : visitStatus === "PENDING"
      ? "Check-in pendiente de confirmación"
      : visitStatus === "REJECTED"
      ? "Check-in no validado"
      : sessionState === "IDLE"
      ? "Proceso completado"
      : "Esperando tu respuesta";

  return (
    <main className="min-h-dvh bg-[#0a0807] flex justify-center sm:py-6">
      <div className="w-full sm:max-w-md flex flex-col h-dvh sm:h-[calc(100dvh-3rem)] bg-[#131110] sm:border sm:border-[#2a2520] sm:rounded-2xl overflow-hidden">
        {/* Cabecera tipo WhatsApp */}
        <header className="flex items-center gap-3 px-4 py-3 bg-[#131110] border-b border-[#2a2520]">
          <div
            aria-hidden="true"
            className="h-11 w-11 shrink-0 rounded-full bg-[#d97644] text-[#0a0807] flex items-center justify-center text-xl font-bold"
          >
            ✂️
          </div>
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

        {/* Mensajes */}
        <div
          role="log"
          aria-live="polite"
          aria-label="Conversación"
          className="flex-1 overflow-y-auto px-3 py-4 space-y-2 bg-[#0a0807]"
        >
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${
                msg.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              <div
                className={`max-w-[85%] px-3 py-2 text-[15px] leading-relaxed whitespace-pre-line break-words shadow-sm ${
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

          {busy && (
            <div className="flex justify-start">
              <div
                aria-label="Escribiendo…"
                className="bg-[#1c1917] border border-[#2a2520] text-[#f3ece1] rounded-2xl rounded-tl-sm px-3 py-2 text-sm"
              >
                Escribiendo…
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Compositor */}
        <div className="border-t border-[#2a2520] bg-[#131110] p-3">
          {error && (
            <p
              role="alert"
              className="mb-2 rounded-lg border border-[#7f1d1d] bg-[#2a1212] px-3 py-2 text-sm text-[#fca5a5]"
            >
              {error}
            </p>
          )}

          {phase === "phone" && (
            <form onSubmit={handlePhoneSubmit} className="flex items-end gap-2">
              <div className="flex-1">
                <label
                  htmlFor="webchat-phone"
                  className="block text-xs font-medium text-[#a8a29e] mb-1"
                >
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
                  className="w-full min-h-11 rounded-xl border border-[#2a2520] bg-[#1c1917] px-3 text-base text-[#f3ece1] placeholder:text-[#8a8178] focus:outline-none focus:ring-2 focus:ring-[#d97644] disabled:opacity-60"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !phone.trim()}
                className="min-h-11 min-w-11 px-4 rounded-xl bg-[#d97644] text-[#0a0807] font-semibold text-sm hover:bg-[#e08554] focus:outline-none focus:ring-2 focus:ring-[#f3ece1] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {busy ? "…" : "Continuar"}
              </button>
            </form>
          )}

          {phase === "name" && (
            <form onSubmit={handleNameSubmit} className="flex items-end gap-2">
              <div className="flex-1">
                <label
                  htmlFor="webchat-name"
                  className="block text-xs font-medium text-[#a8a29e] mb-1"
                >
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
                  className="w-full min-h-11 rounded-xl border border-[#2a2520] bg-[#1c1917] px-3 text-base text-[#f3ece1] placeholder:text-[#8a8178] focus:outline-none focus:ring-2 focus:ring-[#d97644] disabled:opacity-60"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !nameInput.trim()}
                className="min-h-11 min-w-11 px-4 rounded-xl bg-[#d97644] text-[#0a0807] font-semibold text-sm hover:bg-[#e08554] focus:outline-none focus:ring-2 focus:ring-[#f3ece1] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {busy ? "…" : "Continuar"}
              </button>
            </form>
          )}

          {phase === "chat" && (
            <form onSubmit={handleReplySubmit} className="flex items-end gap-2">
              <label htmlFor="webchat-reply" className="sr-only">
                Escribe tu respuesta
              </label>
              <input
                ref={inputRef}
                id="webchat-reply"
                type="text"
                value={replyInput}
                onChange={(e) => setReplyInput(e.target.value)}
                placeholder={chatPlaceholder}
                disabled={!canReply || busy}
                className="flex-1 min-h-11 rounded-full border border-[#2a2520] bg-[#1c1917] px-4 text-base text-[#f3ece1] placeholder:text-[#8a8178] focus:outline-none focus:ring-2 focus:ring-[#d97644] disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!canReply || busy || !replyInput.trim()}
                aria-label="Enviar mensaje"
                className="min-h-11 min-w-11 h-11 w-11 shrink-0 rounded-full bg-[#d97644] text-[#0a0807] font-bold hover:bg-[#e08554] focus:outline-none focus:ring-2 focus:ring-[#f3ece1] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                ➤
              </button>
            </form>
          )}

          {phase === "loading" && (
            <p className="text-sm text-[#a8a29e] text-center py-2">
              Cargando chat…
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
