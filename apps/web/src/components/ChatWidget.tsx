import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { streamChat } from "../api.js";
import { getChatEnabled, setChatEnabled } from "../settings.js";
import { apiErrorText } from "../copy/apiErrors.js";
import { readAppLocale, useAppLocale } from "../appLocale.js";
import { chatCopy } from "../copy/chat.js";
import Button from "./ui/Button.js";

type ChatMsg = { role: "user" | "assistant"; content: string };

type ChatWidgetProps = {
  view: string;
  context: { tab: string; context: Record<string, unknown> };
  configured: boolean;
};

/** Floating LaVega assistant. Opt-in and local-first: nothing leaves the
 *  browser until the owner enables the assistant AND sends a message. Each turn
 *  forwards only the active tab's pre-computed context (via buildTabContext) plus
 *  the conversation to our own server (POST /api/agent/chat) — never Mistral
 *  directly. Default OFF; the consent gate below explains what is sent. */
export default function ChatWidget({ view, context, configured }: ChatWidgetProps) {
  const [locale] = useAppLocale();
  const t = chatCopy[locale];
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState<boolean>(() => getChatEnabled());
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  /* Failures live apart from `messages`: that list is what the next turn sends
   * to the server, and an error string must never travel back to Mistral. */
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const wasOpen = useRef(false);
  const wasStreaming = useRef(false);

  // Abort any in-flight stream when the widget unmounts (e.g. Vergrendel), so a
  // late chunk can't call setState on a gone component.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Keep the newest message in view as it streams in.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming, open, error]);

  // Focus goes into the panel on open (the input once consent is given) and
  // back to the launcher on close.
  useEffect(() => {
    if (open) (inputRef.current ?? panelRef.current)?.focus();
    else if (wasOpen.current) launcherRef.current?.focus();
    wasOpen.current = open;
  }, [open, enabled]);

  // readOnly keeps focus during a stream; hand it back to the input once done.
  useEffect(() => {
    if (wasStreaming.current && !streaming) inputRef.current?.focus();
    wasStreaming.current = streaming;
  }, [streaming]);

  function enableAssistant() {
    setChatEnabled(true);
    setEnabled(true);
  }

  function disableAssistant() {
    abortRef.current?.abort();
    setChatEnabled(false);
    setEnabled(false);
    setStreaming(false);
    setMessages([]);
    setError(null);
  }

  function send() {
    const text = input.trim();
    if (!enabled || !configured || !text || streaming) return;

    // Payload = the conversation INCLUDING this new user turn, but excluding the
    // empty assistant placeholder we append to the UI to stream into.
    const outgoing: ChatMsg[] = [...messages, { role: "user", content: text }];
    setError(null);
    setMessages([...outgoing, { role: "assistant", content: "" }]);
    setInput("");
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const appendToLast = (chunk: string) =>
      setMessages((prev) => {
        if (prev.length === 0) return prev;
        const copy = prev.slice();
        const last = copy[copy.length - 1];
        copy[copy.length - 1] = { ...last, content: last.content + chunk };
        return copy;
      });
    const fail = (text: string) => {
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        return last?.role === "assistant" && last.content === "" ? prev.slice(0, -1) : prev;
      });
      setError(text);
      setStreaming(false);
    };

    void streamChat(
      { tab: context.tab, messages: outgoing, context: context.context },
      {
        onChunk: (t) => appendToLast(t),
        onError: (m, code) => {
          fail(code ? apiErrorText(readAppLocale(), code, m) : m);
        },
        onDone: () => setStreaming(false),
      },
      controller.signal,
    ).catch((err: unknown) => {
      if (controller.signal.aborted) return; // unmounted / user closed — ignore
      fail(err instanceof Error ? err.message : String(err));
    });
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift+Enter inserts a newline.
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  function onPanelKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
    }
  }

  const lastMsg = messages[messages.length - 1];
  const showTyping = streaming && lastMsg?.role === "assistant" && lastMsg.content === "";
  const canSend = enabled && configured && input.trim().length > 0 && !streaming;

  return (
    <div className="chat-widget" data-view={view}>
      {open && (
        <div
          className="chat-panel"
          role="dialog"
          aria-label={t.dialogLabel}
          tabIndex={-1}
          ref={panelRef}
          onKeyDown={onPanelKeyDown}
        >
          <div className="chat-header">
            <span className="chat-header-title">{t.title}</span>
            {configured && enabled && (
              <button type="button" className="chat-off" onClick={disableAssistant}>
                {t.disable}
              </button>
            )}
            <button
              type="button"
              className="chat-close"
              aria-label={t.closeLabel}
              onClick={() => setOpen(false)}
            >
              ✕
            </button>
          </div>

          {!configured ? (
            <div className="chat-body">
              <div className="chat-notice">
                <p>{t.unavailable}</p>
              </div>
            </div>
          ) : !enabled ? (
            <div className="chat-body">
              <div className="chat-notice">
                <p>{t.consent}</p>
                <Button variant="primary" onClick={enableAssistant}>
                  {t.enable}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="chat-body" ref={listRef} role="log" aria-live="polite">
                {messages.length === 0 && !showTyping && (
                  <p className="chat-empty">{t.empty}</p>
                )}
                {messages.map((m, i) =>
                  m.content === "" ? null : (
                    <div
                      key={i}
                      className={`chat-msg ${m.role === "user" ? "chat-msg-user" : "chat-msg-assistant"}`}
                    >
                      {m.content}
                    </div>
                  ),
                )}
                {error && (
                  <div className="chat-msg chat-msg-assistant" role="alert">
                    ⚠️ {error}
                  </div>
                )}
                {showTyping && <div className="chat-typing">{t.thinking}</div>}
              </div>

              <div className="chat-input-row">
                <textarea
                  className="chat-input"
                  rows={1}
                  ref={inputRef}
                  aria-label={t.inputLabel}
                  placeholder={t.placeholder}
                  value={input}
                  readOnly={streaming}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={onKeyDown}
                />
                <Button variant="primary" className="chat-send" disabled={!canSend} onClick={send}>
                  {t.send}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      <button
        type="button"
        ref={launcherRef}
        className="chat-launcher"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {t.launcher}
      </button>
    </div>
  );
}
