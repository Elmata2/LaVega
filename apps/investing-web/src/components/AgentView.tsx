import { useChat } from "@ai-sdk/react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { findMentions, type InvestingDashboardData } from "@lavega/core";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@lavega/ui";
import { AgentMessageText } from "./AgentMessageText.js";
import { AgentThreads } from "./AgentThreads.js";
import { DashboardError } from "./DashboardError.js";
import { EmptyState } from "./EmptyState.js";
import { LoadingCard } from "./LoadingCard.js";
import { MentionInput, MentionText } from "./MentionInput.js";
import { AgentCatalogProblem } from "./PortfolioAgentCard.js";
import { fetchThreadMessages } from "../lib/agentMemory.js";
import {
  chatErrorMessage,
  currentThreadId,
  selectThread,
  startNewThread,
  useAgentCatalog,
} from "../lib/portfolioAgents.js";
import { forgetThread, portfolioChat } from "../lib/portfolioChat.js";
import type { ResearchPresetContext } from "../lib/researchPresets.js";
import { useDashboard } from "../lib/dashboardResource.js";

export function AgentView() {
  const { agentId } = useParams();
  const dashboard = useDashboard();
  const { catalog, reload } = useAgentCatalog();
  const [input, setInput] = useState("");
  /* Sorted once per dashboard payload, not on every keystroke and streamed
   *  message. Only the count is read, but the copy and sort are over every
   *  position. */
  const dashboardPositions = dashboard.status === "ready" ? dashboard.data.positions : null;
  const contextPositions = useMemo(
    () =>
      dashboardPositions
        ? [...dashboardPositions].sort(
            (left, right) => (right.marketValue ?? -Infinity) - (left.marketValue ?? -Infinity),
          )
        : ([] as InvestingDashboardData["positions"]),
    [dashboardPositions],
  );

  const agents = catalog.status === "ready" ? catalog.agents : [];
  const agent = agents.find((item) => item.id === agentId);
  /* From the URL, not the catalog: the chat is created on first render,
   *  before the catalog has loaded, and keeps the agent it was made with. */
  const personaId = agentId ?? "";
  /* The persona's current thread lives in portfolioAgents; this only
   *  re-renders when it changes. */
  const [, setThreadVersion] = useState(0);
  const threadId = currentThreadId(personaId);
  const [openError, setOpenError] = useState<string | null>(null);
  const openRequestRef = useRef<{ id: number; controller: AbortController } | null>(null);
  const { messages, sendMessage, status, error } = useChat({
    chat: portfolioChat(personaId, threadId),
  });
  const sending = status === "submitted" || status === "streaming";
  /* Refetch the list when a turn starts (a new thread appears) and when its
   * reply settles (the thread moves to the top). */
  const threadsKey = `${threadId}:${status === "ready" ? messages.length : "busy"}`;

  useEffect(() => {
    return () => {
      openRequestRef.current?.controller.abort();
      openRequestRef.current = null;
    };
  }, [personaId]);

  function showThread(next: string) {
    openRequestRef.current?.controller.abort();
    openRequestRef.current = null;
    selectThread(personaId, next);
    setThreadVersion((value) => value + 1);
    setOpenError(null);
  }

  async function openThread(next: string) {
    if (next === threadId) return;
    openRequestRef.current?.controller.abort();
    const requestId = (openRequestRef.current?.id ?? 0) + 1;
    const controller = new AbortController();
    openRequestRef.current = { id: requestId, controller };
    try {
      const loaded = await fetchThreadMessages(next, controller.signal);
      if (controller.signal.aborted || openRequestRef.current?.id !== requestId) return;
      portfolioChat(personaId, next, loaded);
      showThread(next);
    } catch (reason) {
      if (controller.signal.aborted || openRequestRef.current?.id !== requestId) return;
      setOpenError(reason instanceof Error ? reason.message : "Conversation could not be opened.");
    }
  }

  function threadDeleted(deleted: string) {
    forgetThread(deleted);
    if (deleted === threadId) showThread(startNewThread(personaId));
  }
  /* A reply that is still in tool steps has no text yet; the status line
   * stands in for it rather than an empty bubble. */
  const bubbles = messages
    .map((message) => ({
      id: message.id,
      role: message.role,
      /* A tagged agent's reply is named; the page's own agent is not. */
      speaker:
        agents.find(
          (item) =>
            item.id === (message.metadata as { agentId?: unknown } | undefined)?.agentId &&
            item.id !== agentId,
        )?.displayName ?? null,
      text: message.parts.map((part) => (part.type === "text" ? part.text : "")).join(""),
    }))
    .filter((message) => message.text.length > 0);

  /* The first tag in the last question answers it, by the same rule the
   * server uses to pick the responder — full, first or last name. */
  const lastQuestion = bubbles.filter((message) => message.role === "user").at(-1)?.text ?? "";
  const responderId = findMentions(lastQuestion, agents)[0]?.id;
  const responder = agents.find((item) => item.id === responderId) ?? agent;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = input.trim();
    if (!agent || !question || sending) return;
    setInput("");
    void sendMessage({ text: question });
  }

  if (dashboard.status === "loading" || catalog.status === "loading") return <LoadingCard />;
  if (dashboard.status === "error") return <DashboardError message={dashboard.message} />;
  if (catalog.status === "error" || catalog.status === "empty") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Agents unavailable</CardTitle>
        </CardHeader>
        <CardContent>
          <AgentCatalogProblem
            message={
              catalog.status === "error" ? catalog.message : "No portfolio agents available."
            }
            onRetry={reload}
          />
        </CardContent>
      </Card>
    );
  }
  /* Only a resolved catalog can say an id is unknown. */
  if (!agent) {
    return <EmptyState title="Agent not found" description="Choose an agent from the overview." />;
  }

  /* The portfolio chat reads the whole portfolio: no single instrument, and the
   * agent recalls the owner's Thesis through its own memory tools. */
  const presetContext: ResearchPresetContext = {
    symbol: null,
    name: null,
    hasPortfolioTools: true,
    positionCount: contextPositions.length,
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
      <section className="flex min-h-[620px] flex-col rounded-card border border-border bg-card">
        <div className="border-b border-border px-5 py-5 sm:px-6">
          <Link to="/" className="text-sm font-semibold text-accent hover:underline">
            ← Back to overview
          </Link>
          <h2 className="mt-6 font-display text-5xl">{agent.displayName}</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{agent.investingStyle}</p>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-6 sm:px-6" aria-live="polite">
          <div className="flex justify-start">
            <p className="max-w-[86%] whitespace-pre-line rounded-tile bg-secondary px-4 py-3 text-sm leading-6 text-foreground">
              I am {agent.displayName}. I look at your positions through this lens. Ask a question
              about a holding, concentration, return or risk.
            </p>
          </div>
          {bubbles.map((message) => (
            <div
              key={message.id}
              className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
            >
              {message.role === "user" ? (
                <p className="max-w-[86%] whitespace-pre-line rounded-tile bg-accent px-4 py-3 text-sm leading-6 text-accent-foreground">
                  <MentionText text={message.text} agents={agents} />
                </p>
              ) : (
                <div className="max-w-[86%] rounded-tile bg-secondary px-4 py-3 text-sm leading-6 text-foreground">
                  {message.speaker && (
                    <p className="mb-1 text-xs font-semibold text-accent">{message.speaker}</p>
                  )}
                  <AgentMessageText text={message.text} />
                </div>
              )}
            </div>
          ))}
          {sending && bubbles.at(-1)?.role !== "assistant" && (
            <p role="status" className="text-sm text-muted-foreground">
              {responder?.displayName ?? agent.displayName} is reading positions…
            </p>
          )}
        </div>
        <form onSubmit={submit} className="border-t border-border p-4 sm:p-5">
          <label htmlFor="agent-message" className="sr-only">
            Ask {agent.displayName}
          </label>
          <div className="rounded-tile border border-border bg-background p-2 focus-within:ring-2 focus-within:ring-ring">
            <MentionInput
              id="agent-message"
              value={input}
              onChange={setInput}
              agents={agents}
              selfId={agent.id}
              placeholder="Ask about your positions… or @ another agent"
              className="block max-h-40 w-full resize-none bg-transparent px-2 py-1.5 text-sm leading-6 outline-hidden"
              disabled={sending}
            />
            <div className="mt-1 flex justify-end">
              <Button type="submit" size="sm" disabled={sending || input.trim().length === 0}>
                Send
              </Button>
            </div>
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-negative">
              {chatErrorMessage(error)}
            </p>
          )}
          {openError && (
            <p role="alert" className="mt-3 text-sm text-negative">
              {openError}
            </p>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            Educational analysis. No personal investment advice.
          </p>
        </form>
      </section>
      <aside
        aria-label="Conversation context"
        className="flex min-h-0 flex-col rounded-card border border-border bg-card p-5 lg:sticky lg:top-5 lg:max-h-[calc(100vh-2.5rem)]"
      >
        <AgentThreads
          agentId={agent.id}
          activeThreadId={threadId}
          refreshKey={threadsKey}
          onOpen={(next) => void openThread(next)}
          onNew={() => showThread(startNewThread(agent.id))}
          onDeleted={threadDeleted}
          presetContext={presetContext}
          availablePersonas={agents.map((item) => item.id)}
          presetDisabled={sending}
          presetDisabledReason={
            sending ? "Wait for the current reply to finish before running a skill." : null
          }
          onRunPreset={(prompt) => {
            if (sending) return;
            void sendMessage({ text: prompt });
          }}
        />
        <div className="flex items-end justify-between gap-3">
          <div>
            <h3 className="font-display text-3xl">Your positions</h3>
          </div>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {contextPositions.length}
          </span>
        </div>
        <div className="mt-4 min-h-0 max-h-96 flex-1 space-y-1.5 overflow-y-auto pr-1 lg:max-h-none">
          {contextPositions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No positions available.</p>
          ) : (
            contextPositions.map((position) => (
              <Link
                key={`${position.symbol}-${position.entity}`}
                to={`/positions/${encodeURIComponent(position.symbol)}`}
                className="pressable flex items-center justify-between gap-3 rounded-tile bg-secondary/60 px-3 py-2.5 hover:bg-secondary"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">
                    {position.description ?? position.symbol}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {position.symbol} · {position.quantity.toLocaleString("en-GB")} shares
                  </span>
                </span>
                <span className="shrink-0 text-right text-xs font-semibold tabular-nums">
                  {position.marketValue === null
                    ? "Unknown"
                    : position.marketValue.toLocaleString("en-GB", {
                        style: "currency",
                        currency: dashboard.data.presentationCurrency,
                        maximumFractionDigits: 0,
                      })}
                </span>
              </Link>
            ))
          )}
        </div>
        <Link
          to="/positions"
          className="pressable mt-3 shrink-0 text-center text-xs font-semibold text-accent hover:underline"
        >
          View all positions →
        </Link>
      </aside>
    </div>
  );
}
