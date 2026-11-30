import { createAgentUIStreamResponse, ToolLoopAgent, type LanguageModel, type UIMessage } from "ai";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { isPartnerBudgetStop } from "@lavega/adapters";
import type {
  CompanyFundamentals,
  FundamentalsProvider,
  SignalsProviderService,
  SignalsSnapshot,
} from "@lavega/core";
import { fetchSignals, unavailableSignalsProvider } from "@lavega/core";
import type { MarketDataConsentStore } from "./marketDataConsent.js";
import { resolvePortfolioChatModel } from "./portfolioChat.js";
import type { SystemOneProvider } from "./systemOne.js";
import {
  assertResearchSigningConfigured,
  explainStockJudgments,
  isStockResearchAgentId,
  judgeStockResearch,
  normalizeResearchSymbol,
  runGenerateResearchFollowUps,
  runStockResearch,
  signResearchReport,
  stockResearchChatInstructions,
  verifyResearchReport,
  type StockResearchReport,
} from "./stockResearch.js";

export type StockResearchRouteDependencies = {
  resolveTenantId: () => string | Promise<string>;
  consent: MarketDataConsentStore;
  fundamentals: FundamentalsProvider;
  signals?: SignalsProviderService;
  chatModel?: LanguageModel;
  judge?: SystemOneProvider;
  tokenSecret?: string;
  now?: () => number;
};
function validatedMessages(value: unknown): UIMessage[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 40)
    throw new Error("Conversation requires 1–40 messages");
  if (JSON.stringify(value).length > 30_000)
    throw new Error("Conversation exceeds 30,000 character limit");
  const messages = value.map((item) => {
    if (
      !item ||
      typeof item.id !== "string" ||
      (item.role !== "user" && item.role !== "assistant") ||
      !Array.isArray(item.parts) ||
      item.parts.length === 0 ||
      !item.parts.every(
        (part: { type?: unknown; text?: unknown }) =>
          part?.type === "text" && typeof part.text === "string",
      )
    )
      throw new Error("Conversation messages must contain text only");
    return {
      id: item.id,
      role: item.role,
      parts: item.parts.map((part: { text: string }) => ({ type: "text", text: part.text })),
    } as UIMessage;
  });
  const last = messages.at(-1)!;
  if (last.role !== "user" || !last.parts.some((part) => part.type === "text" && part.text.trim()))
    throw new Error("Conversation message is required");
  return messages;
}
export function attachStockResearchRoutes<T extends Hono>(
  app: T,
  deps: StockResearchRouteDependencies,
): T {
  app.use(
    "/api/agents/research/*",
    bodyLimit({
      maxSize: 256_000,
      onError: (c) => c.json({ problems: ["Research request exceeds size limit"] }, 413),
    }),
  );
  app.post("/api/agents/research/run", async (c) => {
    const parsed = await c.req.json().catch(() => ({}));
    const body = parsed && typeof parsed === "object" ? parsed : {};
    let symbol: string;
    try {
      symbol = normalizeResearchSymbol(body.symbol);
    } catch (error) {
      return c.json({ problems: [(error as Error).message] }, 400);
    }
    try {
      const tenantId = await deps.resolveTenantId();
      if (!(await deps.consent.get(tenantId)).accepted)
        return c.json(
          { problems: ["Allow Yahoo Finance market data before researching a stock"] },
          403,
        );
      assertResearchSigningConfigured(deps.tokenSecret);
      // No partner slot within the request's budget: the same answer as a ticker
      // Yahoo does not know, not a failure of the request.
      const [company, signals] = await Promise.all([
        deps.fundamentals
          .fetch(symbol)
          .catch((error: unknown) => (isPartnerBudgetStop(error) ? null : Promise.reject(error))),
        fetchSignals(
          deps.signals ?? unavailableSignalsProvider("Signals are not configured"),
          symbol,
        ),
      ]);
      if (!company)
        return c.json({ problems: ["No company financials found for this ticker"] }, 404);
      const report = await runStockResearch({
        company,
        tenantId,
        signals,
        provider: deps.judge,
        model: deps.chatModel,
        now: deps.now?.(),
      });
      return c.json({
        report,
        reportToken: await signResearchReport(report, tenantId, deps.tokenSecret),
      });
    } catch (error) {
      return c.json(
        { problems: [error instanceof Error ? error.message : "Stock research failed"] },
        502,
      );
    }
  });
  app.post("/api/agents/research/run/stream", async (c) => {
    const parsed = await c.req.json().catch(() => ({}));
    const body = parsed && typeof parsed === "object" ? parsed : {};
    let symbol: string;
    try {
      symbol = normalizeResearchSymbol(body.symbol);
    } catch (error) {
      return c.json({ problems: [(error as Error).message] }, 400);
    }
    /* Everything a plain JSON answer can carry is decided before the response
     * switches to text/event-stream: once the stream opens, a failure has to
     * travel as an event, and these deserve a real status code. */
    let tenantId: string;
    let company: CompanyFundamentals;
    let signalsPromise: Promise<SignalsSnapshot>;
    try {
      tenantId = await deps.resolveTenantId();
      if (!(await deps.consent.get(tenantId)).accepted)
        return c.json(
          { problems: ["Allow Yahoo Finance market data before researching a stock"] },
          403,
        );
      assertResearchSigningConfigured(deps.tokenSecret);
      /* Started before the provider call and awaited after `fundamentals` is
       * sent, so a slow signal feed never delays the first streamed stage. */
      signalsPromise = fetchSignals(
        deps.signals ?? unavailableSignalsProvider("Signals are not configured"),
        symbol,
      );
      const fetched = await deps.fundamentals
        .fetch(symbol)
        .catch((error: unknown) => (isPartnerBudgetStop(error) ? null : Promise.reject(error)));
      if (!fetched)
        return c.json({ problems: ["No company financials found for this ticker"] }, 404);
      company = fetched;
    } catch (error) {
      return c.json(
        { problems: [error instanceof Error ? error.message : "Stock research failed"] },
        502,
      );
    }
    const signal = c.req.raw.signal;
    return streamSSE(c, async (stream) => {
      /* One writer, so abort and close checks stay in one place and a client
       * that left mid-stage stops the work before the next paid call. */
      const send = async (event: string, data: unknown): Promise<boolean> => {
        if (signal.aborted || stream.aborted || stream.closed) return false;
        await stream.writeSSE({ event, data: JSON.stringify(data) });
        return true;
      };
      try {
        if (!(await send("fundamentals", { symbol: company.symbol, company }))) return;
        const signals = await signalsPromise;
        const typed = await judgeStockResearch({
          company,
          tenantId,
          signals,
          provider: deps.judge,
          now: deps.now?.(),
        });
        const report: StockResearchReport = {
          symbol: company.symbol,
          company,
          signals,
          ...typed,
        };
        const reportToken = await signResearchReport(report, tenantId, deps.tokenSecret);
        if (
          !(await send("signals", {
            symbol: company.symbol,
            judgments: typed.judgments,
            marketSignals: signals,
            model: typed.model,
            generatedAt: typed.generatedAt,
            expiresAt: typed.expiresAt,
            reportToken,
          }))
        )
          return;
        /* The two slow model calls share one round trip. Each already recovers
         * on its own, so one dead provider cannot hold back the other stage. */
        const [reasons, questions] = await Promise.all([
          explainStockJudgments(company, typed.judgments, deps.chatModel),
          runGenerateResearchFollowUps(company, typed.judgments, deps.chatModel),
        ]);
        if (signal.aborted || stream.aborted) return;
        const enrichedJudgments = typed.judgments.map((judgment) => ({
          ...judgment,
          reasoning: reasons[judgment.agentId] ?? judgment.reasoning,
        }));
        /* Re-signed, not reused: the chat route must be able to verify exactly
         * the reasoning the reader is looking at. */
        const enrichedToken = await signResearchReport(
          { ...report, judgments: enrichedJudgments },
          tenantId,
          deps.tokenSecret,
        );
        if (
          !(await send("reasons", {
            reasons,
            judgments: enrichedJudgments,
            reportToken: enrichedToken,
          }))
        )
          return;
        if (!(await send("followUps", { questions }))) return;
        await send("done", { ok: true });
      } catch (error) {
        if (signal.aborted || stream.aborted) return;
        try {
          await send("error", {
            message: error instanceof Error ? error.message : "Stock research failed",
          });
        } catch {
          /* The client left while the failure was being reported. */
        }
      }
    });
  });
  app.post("/api/agents/research/conversation", async (c) => {
    const parsed = await c.req.json().catch(() => ({}));
    const body = parsed && typeof parsed === "object" ? parsed : {};
    if (!isStockResearchAgentId(body.agentId))
      return c.json({ problems: ["Unknown research lens"] }, 400);
    try {
      const tenantId = await deps.resolveTenantId();
      if (!(await deps.consent.get(tenantId)).accepted)
        return c.json(
          { problems: ["Allow Yahoo Finance market data before discussing a stock"] },
          403,
        );
      let report;
      let messages;
      try {
        report = await verifyResearchReport(
          body.reportToken,
          tenantId,
          deps.tokenSecret,
          deps.now?.(),
        );
        messages = validatedMessages(body.messages);
      } catch (error) {
        return c.json(
          { problems: [error instanceof Error ? error.message : "Invalid research conversation"] },
          400,
        );
      }
      const agent = new ToolLoopAgent({
        model: deps.chatModel ?? resolvePortfolioChatModel(),
        instructions: stockResearchChatInstructions(report, body.agentId),
      });
      return await createAgentUIStreamResponse({
        agent,
        uiMessages: messages,
        abortSignal: c.req.raw.signal,
        onError: () => "The research lens could not answer. Try again.",
      });
    } catch (error) {
      return c.json(
        { problems: [error instanceof Error ? error.message : "Research conversation failed"] },
        502,
      );
    }
  });
  return app;
}
