import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StatedAnswers } from "./plan/optimalisatieStated";
import type {
  Account,
  Rule,
  Tx,
  ScheduledFlow,
  VatSettings,
  Invoice,
  RewardsBalance,
  LearnedFact,
  EntityProfile,
  EntityScope,
  AdvisorProfileStore,
  ProfileRead,
  TransferPair,
  Bill,
  BillDecisions,
  BillOccurrence,
  Valuation,
  VaultDocument,
  ImportSession,
} from "@lavega/core";
import type { PlanResult } from "@lavega/core";
import {
  addDays,
  capacityFor,
  computeRoom,
  emptyProfile,
  resolveRoom,
  type CardFileInput,
} from "@lavega/core";
import { fxNeedSignature, syncFxHistory } from "./fxHistory.js";
import { runTravelTermsPoll, type TravelTermsPollState } from "./travelTermsPoll.js";
import {
  ingest,
  accountIsLiability,
  checkDocumentUpload,
  detectStatementMetadata,
  findDocumentBySha,
  matchStatementAccount,
  removeDocument,
  upsertDocument,
  applyGenericImport,
  revertImport,
  dropAccountValuations,
  mergeValuations,
  normalizeValuation,
  valuationId,
  withCurrentBalances,
  mergeImportedAccounts,
  withLinkedAt,
  ownAccounts,
  parseOwnName,
  assignTxIds,
  scheduledFlowsForScope,
  scheduledInvoiceFlows,
  generateBillOccurrences,
  regenerateBillOccurrences,
  scheduleChanged,
  runBillMatcher,
  EMPTY_BILL_DECISIONS,
  reconcileInvoices,
  applyCategorizations,
  applyCategoryChoice,
  findDuplicateAccounts,
  mergeAccounts,
  upsertFacts,
  renameFactSubject,
  productOf,
  makeFact,
  planTravel,
  countryCurrency,
  accountsInScope,
  entitySummaries,
  setEntityScope as classifyEntity,
  TRAVEL_AGENT,
  NL_SAVINGS_RATES,
  RATES_AS_OF,
  applyTransferDecisions,
  autoConfirmTransfers,
  commitProfile,
  confirmTransfer,
  reconcileTransfers,
  rejectTransfer,
  suggestTransfers,
  upgradeRules,
} from "@lavega/core";
import type { CategoryDecision } from "@lavega/core";
import {
  createEncryptedStorage,
  mapEbAccount,
  type EbAccount,
  type EbBalance,
  type EbTransaction,
  pickEbBalance,
  pickEbBalanceDate,
  mapEbTransaction,
  ebAccountKey,
  createRatesProvider,
  type RatesResult,
} from "@lavega/adapters";
import { CATALOGUE_ENTRIES, CATALOGUE_RATES } from "./catalogue-rates";
import { applyStatedPackages } from "./intake/state";
import { withPickedPackage } from "./plan/heldCards";
import { API_BASE, agentApi, onAgentFeedChange } from "./api.js";
import { CONTENT_CONTAINER_CLASS } from "./module-grid.js";
import { Shell } from "./components/Shell.js";
import { HomePopups } from "./components/HomePopups.js";
import CardFileDialog from "./components/import/CardFileDialog.js";
import { CardFileContext, type OpenCardFile } from "./components/import/CardFileContext.js";
import type { CardTarget } from "./lib/cardFileImport.js";
import { createAccountEditor } from "./lib/accountPatch.js";
import { balancePatch } from "./lib/saveBalance.js";
import { commitToStorage, type FoldRefsState } from "./lib/commitCardFiles.js";
import { focusAfterFileDialog } from "./lib/focusAfterFile.js";
import { statedCardPlaceholders } from "./plan/statedPlaceholders";
import { OTHER_CARD } from "./intake/wizard/cardOptions";
import { wizardCopy } from "./copy/wizard.js";
import { AccountSidebar } from "./components/AccountSidebar.js";
import { SHOW_INVOICE_FORWARDING, initialScope, isArchivedView, isArchivedWidget } from "./archive";
import { pathForView, takePendingEbParams, viewFromPathname, type View } from "./appRoutes";
import { gateState } from "./vault-gate.js";
import { wizardFirst } from "./intake/wizardGate";
import type { GateState } from "./vault-gate.js";
import { hasLegacyData, migrateToVault } from "./migrate.js";
import { loadVaultKey, vaultOwnerName, VaultKeyUnavailable, type VaultOwner } from "./vaultKey.js";
import { signOut } from "./authClient.js";
import useIdleLock from "./useIdleLock";
import {
  getBufferCents,
  setBufferCents,
  getHomeCountry,
  storedHomeCountry,
  getDefaultEntity,
  setHomeCountry,
  getHomeRegion,
  setHomeRegion,
  getOwnerName,
  setOwnerName,
  ownerDisplayName,
  getEnabledModules,
  getFxConversionMode,
  setFxConversionMode,
  getShareNetWorthEnabled,
  setShareNetWorthEnabled,
  getShareNetWorthPendingDelete,
  setShareNetWorthPendingDelete,
  SHARE_NET_WORTH_KEY,
  SHARE_NET_WORTH_PENDING_DELETE_KEY,
  clearLegacyN8nLocalStorage,
  type OwnerName,
  type ConversionMode,
} from "./settings.js";
import {
  computeShareableTotalCents,
  deleteNetWorthTotal,
  setNetWorthShareSuspended,
  putNetWorthTotal,
  todayIso,
} from "./netWorthShare.js";
import { txIdsForAccount, txDiff } from "./accountActions.js";
import {
  txsForAccounts,
  flowsForScope,
  entityOptionsFor,
  screenOnSwitch,
  type ParkedScreens,
  type ScopeScreen,
} from "./scope.js";
import { mergeScheduledFlows } from "./scheduled-flows.js";
import { travelFacts } from "./api.js";
import VaultGate from "./components/VaultGate";
import { markOnboardingSeen, onboardingSeen, showOnboarding } from "./onboarding.js";
import {
  autoRefreshDue,
  autoRefreshTrigger,
  type EbRefreshTrigger,
  everConnectedBank,
  lastEbRefreshAt,
  markAllBanksRead,
  markBankConnected,
  markEbRefreshAttempted,
} from "./ebAutoRefresh.js";
import { TopBarActions } from "./components/TopBar";
import CardLink from "./components/ui/CardLink.js";
import Button from "./components/ui/Button.js";
import StatusLine from "./components/ui/StatusLine.js";
import { createCategorizeSaver, diffPatch, type RulePatch } from "./categorize-persist";
import {
  enabledModules as resolveModules,
  navModules,
  useOverviewWidgets,
  WIDGETS,
  type ModuleId,
} from "./components/moduleRegistry";
import IntakeWizard from "./views/IntakeWizard";
import AboutYou from "./views/AboutYou";
import PlanRoute from "./plan/PlanRoute";
import type { UsePlanInput } from "./plan/usePlan";
import { intakeCopy } from "./copy/intake.js";
import Overzicht from "./views/Overzicht";
import { AssistantPanel } from "./assistant/AssistantPanel";
import Transacties from "./views/Transacties";
import Regels from "./views/Regels";
import Rekeningen from "./views/Rekeningen";
import Forecast from "./views/Forecast";
import OptimalisatieRoute from "./plan/OptimalisatieRoute";
import Valuta from "./views/Valuta";
import Belasting from "./views/Belasting";
import Bills from "./views/Bills";
import type { DocumentNotice } from "./components/documents/DocumentsCard.js";
import type { GenericImportRequest } from "./components/import/GenericImportCard.js";
import Facturen from "./views/Facturen";
import Punten from "./views/Punten";
import Koppelingen from "./views/Koppelingen";
import Backup from "./views/Backup";
import Profiel from "./views/Profiel";
import AgentFeed from "./views/AgentFeed";
import type { N8nNotice, PendingInvoice } from "./n8n.js";
import { adminCopy } from "./copy/admin.js";
import { useAppLocale } from "./appLocale.js";
import { useAgentMirror } from "./agent/useAgentMirror.js";
import { createFeedStore } from "./agent/feedStore.js";
import { useUnreadMeldingen } from "./agent/unread.js";
import { shellCopy } from "./copy/shell.js";
import { importSessionCopy } from "./copy/importSession.js";
import { type BankRefreshFailureReason, type ShellNotice } from "./shellNotice.js";
import { localDate, useLocalDate } from "./localDate.js";

export type { View } from "./appRoutes";

// Single storage instance for the app's lifetime; putAccounts/putTxs upsert
// (keyPath "key" / "id"), so re-importing the same account/tx is safe. Data is
// at rest only in the encrypted vault — the app never touches the legacy
// plaintext `lavega` DB directly (that's migrate.ts's job, once, at setup).
const storage = createEncryptedStorage();

// Public savings-rate benchmark (same source Optimalisatie uses).
const RATES_URL: string | undefined =
  import.meta.env.VITE_RATES_URL ??
  (import.meta.env.DEV ? "http://localhost:8787/api/rates" : undefined);

/* "rules" has NO nav entry: Regels is a setting, so it renders inline in
 * Profiel and nothing calls setView("rules"). Its branch below is gone. The
 * union still lists it only because copy/shell.ts types its page-title
 * table as Record<View, string> and still has a "Regels" entry — dropping the
 * member there is one line in a file this change does not own, and that title
 * map is a label lookup, not a way to reach the view. Path `/app/rules` still
 * resolves for completeness.
 *
 * "koppelingen" and "backup" look equally orphaned and are NOT: Facturen sends
 * you to Koppelingen ("Koppelingen instellen", Facturen.tsx:480), and the
 * post-migration screen sends you to Back-up ("Maak nu een back-up",
 * VaultGate.tsx:284 → onBackup → setView("backup")). Both also render inline in
 * Profiel; these two are the deep links into them, so their branches stay. */

// The vault stores pending n8n rows as opaque `unknown[]` (packages/adapters
// cannot import apps/web's PendingInvoice/N8nNotice types), so a load off
// disk is untrusted the same way n8n.ts's own queue parsing treats network
// JSON as untrusted — narrow before trusting it rather than casting blindly.
function isPendingInvoiceLike(v: unknown): v is PendingInvoice {
  return (
    !!v &&
    typeof v === "object" &&
    typeof (v as { messageId?: unknown }).messageId === "string" &&
    (v as { messageId: string }).messageId.length > 0
  );
}
function isN8nNoticeLike(v: unknown): v is N8nNotice {
  return (
    !!v &&
    typeof v === "object" &&
    typeof (v as { messageId?: unknown }).messageId === "string" &&
    (v as { messageId: string }).messageId.length > 0 &&
    typeof (v as { kind?: unknown }).kind === "string"
  );
}

/** The stated card ids from the read profile; none while it is not readable. */
function statedOf(
  read: ProfileRead | "loading" | "error",
  key: "statedCards" | "statedDebitCards",
): readonly string[] | undefined {
  if (read === "loading" || read === "error" || read.kind !== "ok") return undefined;
  return read.store.current[key]?.value;
}

/** The card answers from the intake wizard, for Optimalisatie. Undefined while
 *  the profile is not readable, or when it holds no card answer at all. */
function cardAnswersOf(read: ProfileRead | "loading" | "error"): StatedAnswers | undefined {
  if (read === "loading" || read === "error" || read.kind !== "ok") return undefined;
  const p = read.store.current;
  if (
    p.statedCards === undefined &&
    p.statedDebitCards === undefined &&
    p.statedPackages === undefined &&
    p.intake.noCards !== true
  )
    return undefined;
  return {
    credit: p.statedCards?.value ?? [],
    debit: p.statedDebitCards?.value ?? [],
    packages: p.statedPackages?.value ?? [],
    repayment: p.cardRepayment?.value ?? null,
    balances: p.cardBalances?.value ?? [],
    noCards: p.intake.noCards === true,
    statedAt: p.statedCards?.at ?? p.statedDebitCards?.at ?? null,
  };
}

/** Replace-or-append one transfer decision by its content id. Confirming and
 *  rejecting write the SAME row (a pair is in exactly one state), so a plain
 *  append could leave a confirmed and a rejected copy of one pair behind — and
 *  the matcher would then read the rejection memory AND the confirmed pair. */
function upsertTransferPair(pairs: TransferPair[], pair: TransferPair): TransferPair[] {
  return [...pairs.filter((p) => p.id !== pair.id), pair];
}

type AsyncOpKind =
  | "bank-refresh"
  | "bank-link"
  | "card-files"
  | "document-upload"
  | "generic-import"
  | "delete-account"
  | "merge-accounts"
  | "travel-terms";

export default function App({ owner = { kind: "device" } }: { owner?: VaultOwner }) {
  const [gate, setGate] = useState<GateState>("loading");
  const [openAttempt, setOpenAttempt] = useState(0);
  const vaultGenerationRef = useRef(0);
  const [accounts, setAccounts] = useState<Account[]>([]);
  // The latest list for every account writer: `accountEditor` keeps this ref and
  // React state synchronously aligned on every edit, bulk sync, delete, and load.
  const accountsRef = useRef<readonly Account[]>(accounts);
  const accountEditor = useMemo(
    () =>
      createAccountEditor({
        ref: accountsRef,
        setState: setAccounts,
        put: (a) => storage.putAccounts(a),
        remove: (k) => storage.deleteAccount(k),
      }),
    [],
  );
  const [txs, setTxs] = useState<Tx[]>([]);
  // Ref-counted, typed async-op tracker so finishing one write never re-arms
  // useIdleLock or autoRefreshDue while another write is still in flight.
  const activeOpsRef = useRef(new Map<number, AsyncOpKind>());
  const nextOpIdRef = useRef(1);
  const [activeOps, setActiveOps] = useState<readonly AsyncOpKind[]>([]);
  const busy = activeOps.length > 0;
  const withBusyOp = useCallback(
    async <T,>(kind: AsyncOpKind, fn: () => Promise<T>): Promise<T> => {
      const id = nextOpIdRef.current++;
      activeOpsRef.current.set(id, kind);
      setActiveOps([...activeOpsRef.current.values()]);
      try {
        return await fn();
      } finally {
        activeOpsRef.current.delete(id);
        setActiveOps([...activeOpsRef.current.values()]);
      }
    },
    [],
  );
  const [locale] = useAppLocale();
  const shell = shellCopy[locale];
  /* Which entity an import files its accounts under. The personal half, because
   * that is what most statements are and because core's hard default for an
   * unclassified entity is personal — so imported accounts land in the half the
   * app opens on instead of in a "BV1" nobody asked for. He can retype it
   * before importing, and change it per account in Rekeningen afterwards.
   *
   * The WORD follows the reader's language, but only the first time: see
   * `getDefaultEntity` for why an entity name that tracks the current locale
   * would split one entity into two the moment someone switches. */
  const [entity, setEntity] = useState(() => getDefaultEntity(shellCopy[locale].scope.personal));
  const [problems, setProblems] = useState<ShellNotice[]>([]);
  const [fileDialog, setFileDialog] = useState<{
    open: boolean;
    card: CardTarget | null;
    choices: CardTarget[];
    onDone?: (count: number) => void;
    /** Bumped per opening: a fresh dialog instance, so no state carries over. */
    session: number;
  }>({ open: false, card: null, choices: [], session: 0 });
  const [rules, setRules] = useState<Rule[]>([]);
  // The newest txs/rules, for the categorise saver (it must build and write its
  // patch against the CURRENT lists, not a render closure). Assigned on every
  // render; the saver also advances them itself after each commit.
  const txsRef = useRef(txs);
  txsRef.current = txs;
  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  const categorizeSaver = useRef<ReturnType<typeof createCategorizeSaver> | null>(null);
  categorizeSaver.current ??= createCategorizeSaver({
    getTxs: () => txsRef.current,
    getRules: () => rulesRef.current,
    updateTxs: (fn) => {
      txsRef.current = fn(txsRef.current);
      setTxs(fn);
    },
    updateRules: (fn) => {
      rulesRef.current = fn(rulesRef.current);
      setRules(fn);
    },
    putTxs: (t) => storage.putTxs(t),
    putRules: (r) => storage.putRules(r),
  });
  // Stored transfer decisions only (confirmed pairs + rejection memory); a
  // suggestion is derived from the ledger on read, never kept here.
  const [transfers, setTransfers] = useState<TransferPair[]>([]);
  // Set when an account merge/delete dropped transfer pairs whose legs no
  // longer both exist. Rekeningen shows the count under its duplicate banner —
  // silently orphaning a pair is the failure this exists to prevent.
  const [transferLinksDropped, setTransferLinksDropped] = useState<number | null>(null);
  const [scheduledFlows, setScheduledFlows] = useState<ScheduledFlow[]>([]);
  // The latest plan computed on the Plan page; only its card figures reach the
  // daily-message mirror (see agent/mirror.ts).
  const [agentPlan, setAgentPlan] = useState<PlanResult | null>(null);
  // Bills + their materialized occurrences (#286). Occurrences are derived from
  // the series and stored, because matching/second-half work keys on their
  // identity; materialization runs lazily on unlock and writes ONE vault save.
  const [bills, setBills] = useState<Bill[]>([]);
  const [billOccurrences, setBillOccurrences] = useState<BillOccurrence[]>([]);
  // Stored payment decisions only (allocations, marks, rejection memory, price
  // history). Suggestions are derived from the ledger on read, exactly like
  // transfer suggestions; only what the owner or the exact tier decided is kept.
  const [billDecisions, setBillDecisions] = useState<BillDecisions>(EMPTY_BILL_DECISIONS);
  // Dated absolute valuations (WS3.1, issue #291). Account-keyed absolute
  // amounts; derived from them, never stored separately, is the daily series.
  const [valuations, setValuations] = useState<Valuation[]>([]);
  // Statement METADATA only (WS3.4/#293). The sealed bytes live in their own
  // IndexedDB store, so an upload never rewrites the vault ciphertext.
  const [documents, setDocuments] = useState<VaultDocument[]>([]);
  const [documentNotice, setDocumentNotice] = useState<DocumentNotice | null>(null);
  /** How many documents the last erase removed, for the card's one line. */
  const [documentErased, setDocumentErased] = useState<number | null>(null);
  // Generic import sessions (WS3.6, issue #294): which rows one import created,
  // so a revert removes exactly those.
  const [importSessions, setImportSessions] = useState<ImportSession[]>([]);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [vatSettings, setVatSettings] = useState<VatSettings[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [rewards, setRewards] = useState<RewardsBalance[]>([]);
  // The adviser profile, from the vault. "loading" until read; "error" if the
  // read itself threw (the intake then stays closed rather than starting empty
  // over something it could not read).
  const [profileRead, setProfileRead] = useState<ProfileRead | "loading" | "error">("loading");
  // Invoice rows fetched from his own n8n and not yet decided on. Held HERE,
  // not in the Facturen view: that webhook empties its queue as it responds, so
  // these rows are the only copy in existence and must not die when the view
  // unmounts on a navigation. They DO live in the vault now — Facturen.tsx
  // durably writes them on every fetch/confirm/reject/dismiss, the same vault
  // methods getAutoBookedInvoices uses — so this state is just the in-memory
  // mirror loaded on unlock (see the "Load persisted data" effect below).
  // Vergrendel clears the mirror, not the vault copy: `setPendingInvoices([])`
  // in handleLock only drops what's rendered, and the next unlock reloads it.
  const [pendingInvoices, setPendingInvoices] = useState<PendingInvoice[]>([]);
  // Meldingen uit n8n: mail die WEL over een factuur ging maar er geen is (staat
  // klaar bij de leverancier, aanmaning, onleesbaar). Ze horen hier om dezelfde
  // reden als de rijen hierboven, en overleven een herlaad op dezelfde manier:
  // de vault-kopie blijft staan, alleen deze in-memory spiegel wordt geleegd bij
  // Vergrendel. Ze bevatten geen bedrag en kunnen dus nooit een boeking worden.
  const [pendingNotices, setPendingNotices] = useState<N8nNotice[]>([]);
  // What the agents have learned (and what he corrected). Lives in the vault.
  const [facts, setFacts] = useState<LearnedFact[]>([]);
  // The owner's own privé/zakelijk classification, one row per entity. Lives in
  // the vault (storage.getEntityProfiles). An entity with no row is personal —
  // core's hard default, never a guess: `suggestEntityScope` only prefills the
  // picker in the profile, it never resolves on its own.
  const [entityProfiles, setEntityProfiles] = useState<EntityProfile[]>([]);
  // Public savings benchmark for the travel block's "where to keep it" step.
  // Same provider Optimalisatie uses (localStorage-cached), so no double fetch
  // cost; falls back to the bundled snapshot when the rates server is down.
  const [rates, setRates] = useState<RatesResult>({
    rates: [...NL_SAVINGS_RATES],
    asOf: RATES_AS_OF,
    source: "bundled",
  });
  // The country that drives the tax rules and the market whose card terms the
  // travel agent looks up. A local preference, edited in the profile — held in
  // state so changing it re-renders everything that reads it.
  const [homeCountry, setHomeCountryState] = useState<string>(() => getHomeCountry());
  // Whether that value came from a real choice or is the silent NL fallback —
  // TravelBlock needs this to say so, since onboarding's country question is
  // skippable and `homeCountry` above cannot distinguish "NL" from "never said".
  const [homeCountryChosen, setHomeCountryChosen] = useState<boolean>(
    () => storedHomeCountry() !== "",
  );
  // The level beneath it: "Texas" and "New York" are not the same tax question,
  // and a country code cannot carry that. "" = he has not said, which nothing
  // may read as a region. Typed by hand, always — LaVega never infers location.
  const [homeRegion, setHomeRegionState] = useState<string>(() => getHomeRegion());
  function handleHomeCountryChange(code: string) {
    setHomeCountry(code);
    setHomeCountryState(getHomeCountry()); // read back: setHomeCountry rejects a non-ISO code
    setHomeCountryChosen(storedHomeCountry() !== "");
    // A region belongs to a country. Keeping "Texas" while the country becomes
    // Duitsland would leave a value on screen that means nothing anywhere.
    setHomeRegion("");
    setHomeRegionState("");
  }
  function handleHomeRegionChange(region: string) {
    setHomeRegion(region);
    setHomeRegionState(getHomeRegion()); // read back: the store trims and caps
  }
  // Whether a non-EUR balance/transaction counts toward the euro totals
  // (converted at the day's ECB rate) or stays out of them, as before FX
  // support existed. A local preference, same pattern as homeCountry — held in
  // App so every consuming view re-renders when it flips.
  const [fxConversionMode, setFxConversionModeState] = useState<ConversionMode>(() =>
    getFxConversionMode(),
  );
  function handleFxConversionModeChange(mode: ConversionMode) {
    setFxConversionMode(mode);
    setFxConversionModeState(mode);
  }
  /* Share of Totale positie into LaVega Investing's net worth. On is the
   * default (an unset key reads as on). Two flags, not one, because turning it
   * off must not leave data behind: `shareNetWorthEnabledStored` is the
   * preference and is written "0" the instant the owner switches off (an
   * explicit off must survive a failed DELETE or a reset);
   * `shareNetWorthPendingDelete` is set at the same moment and stays until the
   * DELETE it triggers succeeds. It is the sole trigger for the retry effect below, which is also what
   * runs the very first attempt — so "toggle off" and "retry on next
   * unlock/app start" are the same code path, never two.
   *
   * The EFFECTIVE state everything else reads is `shareNetWorthEnabled`
   * (derived): pending delete always means "not sharing". */
  const [shareNetWorthEnabledStored, setShareNetWorthEnabledStoredState] = useState<boolean>(() =>
    getShareNetWorthEnabled(),
  );
  const [shareNetWorthPendingDelete, setShareNetWorthPendingDeleteState] = useState<boolean>(() =>
    getShareNetWorthPendingDelete(),
  );
  // Sharing needs a signed-in account: a device-only vault has no Investing
  // side to send to, so nothing leaves the browser whatever the default is.
  const shareNetWorthEnabled =
    owner.kind === "account" && shareNetWorthEnabledStored && !shareNetWorthPendingDelete;
  function handleShareNetWorthEnabledChange(on: boolean) {
    if (on) {
      setShareNetWorthEnabled(true);
      setShareNetWorthEnabledStoredState(true);
      setShareNetWorthPendingDelete(false);
      setShareNetWorthPendingDeleteState(false);
      return;
    }
    // The explicit off is written NOW, not after the DELETE lands: an unset key
    // reads as ON, so a failed or interrupted DELETE (offline, tab closed, then
    // a personal-data reset that removes the pending marker) must never leave
    // "unset" behind. `pendingDelete` stays only as the retry marker.
    setShareNetWorthEnabled(false);
    setShareNetWorthEnabledStoredState(false);
    setShareNetWorthPendingDelete(true);
    setShareNetWorthPendingDeleteState(true);
  }
  // The one place a DELETE for this feature is ever sent. Runs once when
  // pendingDelete first becomes true (the owner just switched off) and again
  // on every later unlock while it is still true (a previous attempt
  // failed) — until it succeeds, at which point the stored preference is
  // finally allowed to flip off too.
  useEffect(() => {
    if (gate !== "ready" || !shareNetWorthPendingDelete || owner.kind !== "account") return;
    let cancelled = false;
    void deleteNetWorthTotal().then((outcome) => {
      if (cancelled || outcome !== "deleted" || !getShareNetWorthPendingDelete()) return;
      setShareNetWorthEnabled(false);
      setShareNetWorthEnabledStoredState(false);
      setShareNetWorthPendingDelete(false);
      setShareNetWorthPendingDeleteState(false);
    });
    return () => {
      cancelled = true;
    };
  }, [gate, shareNetWorthPendingDelete, owner.kind]);
  // Cross-tab sync. Another tab can switch sharing off — and have its DELETE
  // succeed — while THIS tab's React state still holds the old value; without
  // this, this tab's own next sync/import/FX-mode change would read a stale
  // "enabled" and PUT again, resurrecting the total the other tab just
  // removed. `storage` fires in every OTHER tab/window when localStorage
  // changes (never the tab that wrote it), so a matching key here re-reads
  // both flags and syncs this tab's state to match. This is a UI/effect-level
  // safety net, not the only guard: putNetWorthTotal itself re-reads both
  // flags from storage immediately before sending, inside its queued task
  // (netWorthShare.ts), so a PUT already queued when the other tab's DELETE
  // lands is stopped there even before this effect gets a chance to run.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== SHARE_NET_WORTH_KEY && event.key !== SHARE_NET_WORTH_PENDING_DELETE_KEY)
        return;
      setShareNetWorthEnabledStoredState(getShareNetWorthEnabled());
      setShareNetWorthPendingDeleteState(getShareNetWorthPendingDelete());
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  // ECB daily rates, keyed by currency then by date — the vault's own copy,
  // refreshed in the background (see the "Load persisted data" effect below).
  // Empty until the vault loads it; `toEur` returns null on a lookup miss, so
  // an empty history just means every conversion is unresolved yet, not wrong.
  const [fxHistory, setFxHistoryState] = useState<Record<string, Record<string, number>>>({});
  // The owner's own name, shown at the top of his profile. A local preference —
  // it stays in this browser, out of the vault, and out of every model prompt.
  const [ownerName, setOwnerNameState] = useState<OwnerName>(() => getOwnerName());
  function handleOwnerNameChange(next: OwnerName) {
    setOwnerNameState(next); // keep the field exactly as typed, spaces and all
    setOwnerName(next);
  }
  // Whether the server has a MISTRAL_API_KEY (drives the AI features'
  // "not configured" state). Fetched once; defaults false on any error.
  const [llmConfigured, setLlmConfigured] = useState(false);
  /** Bank linking (Enable Banking) is set up on the server. Null until known, false when the
   *  request fails: the intake's last step then leads with the file upload. */
  const [ebConfigured, setEbConfigured] = useState<boolean | null>(null);
  // A question raised elsewhere in the UI (e.g. the per-category "vs.
  // gemiddelde" button). The floating chat widget that consumed it is
  // deliberately not rendered for now (his UI review: "remove it, decide later
  // what it becomes"), so the question is parked here until it comes back —
  // the component file and this wiring stay so that is a one-line change.
  // Providers the server said it is still looking up. The travel block needs
  // this to say "still searching" instead of "nothing came back" — two very
  // different sentences that used to be one.
  const [travelTermsPoll, setTravelTermsPoll] = useState<TravelTermsPollState>({ status: "idle" });
  const pendingTerms = travelTermsPoll.status === "idle" ? [] : travelTermsPoll.pending;
  const termsAsked = travelTermsPoll.status === "idle" ? 0 : travelTermsPoll.asked;
  const termsGaveUp = travelTermsPoll.status === "gave-up";
  const travelPollAbortRef = useRef<AbortController | null>(null);
  const travelPollGenRef = useRef(0);
  const cancelTravelTermsPoll = useCallback(() => {
    travelPollAbortRef.current?.abort();
    travelPollAbortRef.current = null;
    travelPollGenRef.current += 1;
    setTravelTermsPoll({ status: "idle" });
  }, []);
  useEffect(
    () => () => {
      travelPollAbortRef.current?.abort();
      travelPollAbortRef.current = null;
      travelPollGenRef.current += 1;
    },
    [],
  );
  // The owner's own module selection: which modules sit in the top nav. A local
  // preference (settings.ts); the registry resolves an unset/stale stored list
  // and guarantees Overzicht is in it.
  // Profiel no longer has a picker, so a stored choice is read and honoured, not written here.
  const [modules] = useState<ModuleId[]>(() => resolveModules(getEnabledModules()));
  // "Widget toevoegen" only shows while the add area has a box to show.
  const [widgetsOn] = useOverviewWidgets();
  const canAddWidget = WIDGETS.some((w) => !isArchivedWidget(w.id) && !widgetsOn.includes(w.id));
  // The phone drawer (and later the assistant sheet) covers the page: no pop-up opens under it.
  const [overlayOpen, setOverlayOpen] = useState(false);
  // "Widget toevoegen" in the header: bring Home's add area into view. The add
  // boxes are the only place a widget is switched on.
  function handleAddWidget() {
    setView("overview");
    requestAnimationFrame(() => {
      const area = document.querySelector<HTMLElement>("[data-add-area]");
      area?.scrollIntoView?.({ block: "center" });
      area?.querySelector<HTMLElement>("[data-add-heading]")?.focus();
    });
  }

  const [view, setViewState] = useState<View>(
    () => viewFromPathname(window.location.pathname) ?? "overview",
  );
  const setView = useCallback((requested: View) => {
    const next = isArchivedView(requested) ? "overview" : requested;
    setViewState(next);
    const nextPath = pathForView(next);
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", `${nextPath}${window.location.search}`);
    }
  }, []);
  useEffect(() => {
    // Unknown `/app/…` still mounts the app; snap URL to the resolved view.
    const resolved = viewFromPathname(window.location.pathname) ?? "overview";
    const canonical = pathForView(resolved);
    if (window.location.pathname !== canonical) {
      window.history.replaceState({}, "", `${canonical}${window.location.search}`);
    }
    const onPop = () => setViewState(viewFromPathname(window.location.pathname) ?? "overview");
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // Once per app load: a browser that set an n8n webhook URL/token before the
  // 2026-09-08 vault migration, and never reopened Koppelingen since, still
  // has that token sitting in plaintext localStorage — the exact XSS exposure
  // that migration closed. Koppelingen no longer reads or writes those keys
  // at all (the whole vault-backed webhook feature is gone), so there is
  // nothing left to migrate; this only finishes deleting them. Safe to run on
  // every load — once the keys are gone, it is a no-op.
  useEffect(() => {
    clearLegacyN8nLocalStorage();
  }, []);
  // The shell's own filter: whose money is on screen. Starts on the classification
  // core defaults to, so a vault that has never been classified opens showing
  // everything it has rather than an empty page.
  const [scope, setScope] = useState<EntityScope>(() => initialScope());
  /* Of dit een VERSE kluis is, gezet op het moment dat de instelstap nog te
   * beslissen valt. Niet afgeleid uit "heeft hij al rekeningen": iemand kan een
   * lege kluis hebben en toch een bestaande gebruiker zijn, en die mag deze stap
   * niet opnieuw krijgen. */
  const [freshVault, setFreshVault] = useState(false);
  /** Which wizard run the intake view opens: 2 only from the Overview invite. */
  const [intakeRound, setIntakeRound] = useState<1 | 2>(1);
  const [onboarded, setOnboarded] = useState(onboardingSeen);
  /* Een verse kluis opent de intake-wizard op de eerste vraag, niet
   * de oude instelstap. `showOnboarding` blijft de poort: alleen een verse kluis
   * die dit apparaat nog niet zag, dus een bestaande gebruiker krijgt hier niets
   * en ziet de uitnodiging als pop-up op Home. De vlag gaat meteen om; de intake
   * onthoudt zelf waar hij was en hervat via die uitnodiging. */
  useEffect(() => {
    if (gate !== "ready" || !showOnboarding(freshVault, onboarded)) return;
    markOnboardingSeen();
    setOnboarded(true);
    setScope(initialScope());
    setView("intake");
  }, [gate, freshVault, onboarded, setView]);
  // The per-COMPANY scope inside that half ("" = every company in this scope).
  // The chrome no longer sets it (per-company splitting is not a priority), but
  // the plumbing is intact and every view still receives it — Transacties and
  // Rekeningen still filter per company, and Belasting still works per BV.
  const [entityScope, setEntityScope] = useState("");
  // The local calendar day: stable within a day, so the forecast does not shift under
  // the user, and moved on at local midnight so a tab left open does not keep yesterday.
  const asOf = useLocalDate();
  /* The read model: a confirmed pair makes both legs "Eigen overboeking" for
   * every spend aggregation downstream, because MOVED_CATEGORIES already
   * excludes that one category. Derived on read and NEVER persisted — a
   * rejected pair has to restore exactly what each row said before (a manual
   * category, a rule's result), which a stored rewrite could not do. */
  const ledgerTxs = useMemo(() => applyTransferDecisions(txs, transfers), [txs, transfers]);
  const [fEntity, setFEntity] = useState("");
  const [fAccount, setFAccount] = useState("");
  const [fSearch, setFSearch] = useState("");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [fCategory, setFCategory] = useState("");

  /* The switch is a round trip, not a reset. Each half keeps the module it was
   * left on and its own view filters; crossing over parks one screen and
   * restores the other. See scope.ts for why — an empty Zakelijk used to send
   * him to Rekeningen and never bring the Overzicht back, and a filter naming a
   * personal account used to ride along and empty the business half.
   *
   * A ref, not state: the parked screens are read and written at the moment of
   * the switch and nothing renders from them, so they must never cause a
   * render of their own. */
  const parkedScreens = useRef<ParkedScreens>({});
  function currentScreen(): ScopeScreen {
    return { view, fEntity, fAccount, fSearch, fFrom, fTo, fCategory };
  }
  function handleScopeChange(next: EntityScope) {
    if (next === scope) return;
    parkedScreens.current[scope] = currentScreen();
    const screen = screenOnSwitch(parkedScreens.current, next, currentScreen());
    setView(screen.view);
    setFEntity(screen.fEntity);
    setFAccount(screen.fAccount);
    setFSearch(screen.fSearch);
    setFFrom(screen.fFrom);
    setFTo(screen.fTo);
    setFCategory(screen.fCategory);
    setScope(next);
  }

  // Alert buffer (cents): warn when the forecast dips below this, so shortfalls
  // surface early instead of only at €0. Persisted as a local preference.
  const [bufferCents, setBufferCentsState] = useState<number>(() => getBufferCents());
  function handleBufferChange(cents: number) {
    const c = Math.max(0, Math.round(cents));
    setBufferCentsState(c);
    setBufferCents(c);
  }

  // Ask the server once whether the AI assistant is configured (key present).
  // Independent of the vault gate — it sends no account data, just a status GET.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/agent/status`);
        if (!res.ok) return;
        const data = (await res.json()) as { configured?: boolean };
        if (!cancelled) setLlmConfigured(!!data.configured);
      } catch {
        /* default false — widget shows the "not configured" state */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Same for bank linking: a public { configured } status GET, no account data.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/eb/status`);
        if (!res.ok) {
          if (!cancelled) setEbConfigured(false);
          return;
        }
        const data = (await res.json()) as { configured?: boolean };
        if (!cancelled) setEbConfigured(data.configured === true);
      } catch {
        if (!cancelled) setEbConfigured(false); // the wizard offers the upload only
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const resetTransientVaultUi = useCallback(() => {
    setProblems([]);
    setAgentPlan(null);
    cancelTravelTermsPoll();
    setTransferLinksDropped(null);
    setDocumentNotice(null);
    setDocumentErased(null);
    setImportNotice(null);
    setFreshVault(false);
    setIntakeRound(1);
    setFileDialog((d) => ({ open: false, card: null, choices: [], session: d.session + 1 }));
  }, [cancelTravelTermsPoll]);

  const resetVaultScopedState = useCallback(() => {
    accountEditor.replace([]);
    txsRef.current = [];
    rulesRef.current = [];
    setTxs([]);
    setRules([]);
    setTransfers([]);
    setScheduledFlows([]);
    setBills([]);
    setBillOccurrences([]);
    setBillDecisions(EMPTY_BILL_DECISIONS);
    setValuations([]);
    setDocuments([]);
    setImportSessions([]);
    setVatSettings([]);
    setInvoices([]);
    setRewards([]);
    setFacts([]);
    setEntityProfiles([]);
    setFxHistoryState({});
    setPendingInvoices([]);
    setPendingNotices([]);
    setProfileRead("loading");
    cancelTravelTermsPoll();
    resetTransientVaultUi();
  }, [accountEditor, cancelTravelTermsPoll, resetTransientVaultUi]);

  // Another tab cleared the personal data (Back-up > Clear personal data). The
  // storage already dropped its copy and refuses writes; reload into the empty vault.
  // Two phases: "locked" shows a neutral wait state (reloading now could re-open the
  // vault before the other tab deletes it); "destroyed" reloads; "stalled" says so.
  const [tabReset, setTabReset] = useState<"locked" | "stalled" | null>(null);
  useEffect(
    () =>
      storage.onVaultDestroyed((phase) => {
        if (phase === "destroyed") window.location.assign("/app");
        else {
          // Another tab is clearing the personal data: this one must not PUT a
          // total back while it does. Reuses this lock signal, no second one.
          vaultGenerationRef.current += 1;
          resetVaultScopedState();
          setNetWorthShareSuspended(true);
          setTabReset(phase);
        }
      }),
    [resetVaultScopedState],
  );

  // Open the vault with the owner's key (docs/adr/0009-account-held-vault-key.md).
  // Nothing to ask in the normal case; the gate only shows for a one-time
  // password-vault adoption or a key the server could not hand over.
  const vaultName = vaultOwnerName(owner);
  useEffect(() => {
    let current = true;
    setGate("loading");
    (async () => {
      try {
        const result = await storage.open(await loadVaultKey(owner), vaultName);
        // A vault created just now may inherit data from before the vault existed.
        if (result === "created" && (await hasLegacyData())) await migrateToVault(storage);
        if (!current) return;
        if (result === "created") setFreshVault(true);
        setGate(gateState(result));
      } catch (error) {
        if (!current) return;
        if (error instanceof VaultKeyUnavailable && error.reason === "signed-out") {
          window.location.assign("/");
          return;
        }
        setGate({
          error:
            error instanceof VaultKeyUnavailable && error.reason === "unreadable"
              ? "unreadable"
              : "unreachable",
        });
      }
    })();
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultName, openAttempt]);

  // Load persisted data once the vault is unlocked, so a reload (or a fresh
  // unlock after Vergrendel) shows prior imports. Gated on `gate` — never runs
  // against a locked/empty vault, which would just throw. Guarded by both
  // `cancelled` and `vaultGenerationRef` so a mid-load lock or cross-tab reset
  // can never repopulate decrypted state.
  useEffect(() => {
    if (gate !== "ready" || tabReset !== null) return;
    let cancelled = false;
    const gen = vaultGenerationRef.current;
    const isStale = () => cancelled || vaultGenerationRef.current !== gen;
    (async () => {
      let loaded: [
        Account[],
        Tx[],
        Rule[],
        TransferPair[],
        ScheduledFlow[],
        VatSettings[],
        Invoice[],
        RewardsBalance[],
        LearnedFact[],
        EntityProfile[],
        Record<string, Record<string, number>>,
        unknown[],
        unknown[],
        Bill[],
        BillOccurrence[],
        BillDecisions,
        Valuation[],
        VaultDocument[],
        ImportSession[],
      ];
      try {
        loaded = await Promise.all([
          storage.getAccounts(),
          storage.getTxs(),
          storage.getRules(),
          storage.getTransfers(),
          storage.getScheduledFlows(),
          storage.getVatSettings(),
          storage.getInvoices(),
          storage.getRewards(),
          storage.getFacts(),
          storage.getEntityProfiles(),
          storage.getFxHistory(),
          storage.getPendingInvoices(),
          storage.getPendingNotices(),
          storage.getBills(),
          storage.getBillOccurrences(),
          storage.getBillDecisions(),
          storage.getValuations(),
          storage.getDocuments(),
          storage.getImportSessions(),
        ]);
      } catch {
        // A lock or cross-tab destroy mid-load makes storage reads reject;
        // ignore stale reads instead of leaving an unhandled rejection.
        return;
      }
      if (isStale()) return;
      const [
        loadedAccounts,
        loadedTxs,
        loadedRules,
        loadedTransfers,
        loadedFlows,
        loadedVat,
        loadedInvoices,
        loadedRewards,
        loadedFacts,
        loadedProfiles,
        loadedFxHistory,
        loadedPendingInvoices,
        loadedPendingNotices,
        loadedBills,
        loadedOccurrences,
        loadedDecisions,
        loadedValuations,
        loadedDocuments,
        loadedImportSessions,
      ] = loaded;
      accountEditor.replace(loadedAccounts);
      setTxs(loadedTxs);
      // Rows are parsed and upgraded once, at the vault boundary. A row that
      // cannot be used is counted in one warning, never dropped silently — and
      // never allowed to block the rest of the vault from loading.
      const storedRules = upgradeRules(loadedRules);
      if (storedRules.problems.length > 0) {
        console.warn(
          `[regels] ${storedRules.problems.length} stored rule row(s) could not be read.`,
        );
      }
      setRules(storedRules.rules);
      setTransfers(loadedTransfers);
      setScheduledFlows(loadedFlows);
      // Lazy materialization + matching, one vault write: the first unlock
      // after a bill was added (or a schedule edited) fills the 90-day horizon;
      // the exact matcher tier then writes the allocations it is sure of. A
      // second unlock adds nothing and writes nothing.
      const generated = generateBillOccurrences(loadedBills, loadedOccurrences, asOf);
      const matched = runBillMatcher({
        bills: loadedBills,
        occurrences: generated.occurrences,
        decisions: loadedDecisions,
        txs: loadedTxs,
        accounts: loadedAccounts,
        asOf,
      });
      setBills(matched.bills);
      setBillOccurrences(matched.occurrences);
      setBillDecisions(matched.decisions);
      setValuations(loadedValuations);
      setDocuments(loadedDocuments);
      setImportSessions(loadedImportSessions);
      if (generated.added > 0 || matched.changed) {
        try {
          await storage.putBillPlan(matched.bills, matched.occurrences, matched.decisions);
        } catch {
          if (isStale()) return;
        }
        if (isStale()) return;
      }
      setVatSettings(loadedVat);
      setInvoices(loadedInvoices);
      setRewards(loadedRewards);
      setFacts(loadedFacts);
      setEntityProfiles(loadedProfiles);
      setFxHistoryState(loadedFxHistory);
      setPendingInvoices(loadedPendingInvoices.filter(isPendingInvoiceLike));
      setPendingNotices(loadedPendingNotices.filter(isN8nNoticeLike));
      try {
        const profile = await storage.getProfile();
        if (!isStale()) setProfileRead(profile);
      } catch {
        if (!isStale()) setProfileRead("error");
      }
      if (isStale()) return;
      // Fire, don't block: refresh the ECB history against what's ALREADY on
      // screen. A slow or failed fetch must never delay showing the vault's
      // own data — it just leaves fxHistory as it was until this lands. The
      // trailing `.catch` also covers a lock mid-flight: `getFxHistory()`
      // throws once `lock()` has cleared the vault's in-memory data, and that
      // is not an error worth surfacing for a background refresh nobody asked
      // to see finish.
      void syncFxHistory(storage, loadedAccounts, loadedTxs)
        .then(() => (isStale() ? null : storage.getFxHistory()))
        .then((history) => {
          if (history !== null && !isStale()) setFxHistoryState(history);
        })
        .catch(() => {});
    })();
    return () => {
      cancelled = true;
    };
    // `asOf` changes only when the local day rolls over; `accountEditor` is mount-stable.
  }, [gate, tabReset, asOf, accountEditor]);

  /* Which foreign currencies the ledger holds, and how far back each one
   * reaches. Connecting a bank mid-session adds pockets AFTER the unlock
   * effect above has already fetched rates, which left those balances
   * reading "nog geen koers" until the next unlock. A later import of older
   * rows moves a currency's earliest date back, which needs a backfill for
   * the same reason, so the date is part of the signature too. */
  const fxNeed = useMemo(() => fxNeedSignature(accounts, txs), [accounts, txs]);
  /* His own IBANs, for deciding which side of an invoice is him. Every account
   * he holds, not just the ones in scope: an invoice paid into his personal
   * account is still his invoice, and scoping this would silently reintroduce
   * the bug invoiceParty.ts exists to fix. */
  const ownIbans = useMemo(
    () => accounts.map((a) => a.iban).filter((i): i is string => typeof i === "string" && !!i),
    [accounts],
  );

  useEffect(() => {
    if (gate !== "ready" || tabReset !== null || fxNeed === "") return;
    let cancelled = false;
    const gen = vaultGenerationRef.current;
    const isStale = () => cancelled || vaultGenerationRef.current !== gen;
    void syncFxHistory(storage, accounts, txs)
      .then(() => (isStale() ? null : storage.getFxHistory()))
      .then((history) => {
        if (history !== null && !isStale()) setFxHistoryState(history);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // `accounts`/`txs` are read, not depended on: fxNeed is the signature that
    // says a fetch is actually warranted, and re-running on every edit to an
    // unrelated row would hammer the ECB route for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, tabReset, fxNeed]);

  /* THE PERSONAL-TO-INVESTING NET WORTH SHARE, opt-in (docs/investing/
   * DASHBOARD.md). `accounts`/`txs`/`fxHistory` all change on every sync and
   * import, and `gate` becomes "ready" on unlock — so depending on them here
   * is what gives "after each sync/import, and on unlock" without a second
   * copy of this call at every import/sync/unlock site. A null total (no
   * balance known at all) sends nothing; a PARTIAL total (at least one
   * balance known) still sends, exactly like Overzicht's own figure.
   *
   * `shareNetWorthEnabled` already folds in pendingDelete (see above), so no
   * PUT is ever sent while a delete is outstanding. `todayIso()` is read here
   * rather than from the mount-time `asOf`, so a tab left open past midnight
   * shares under the day this effect actually runs. */
  useEffect(() => {
    if (gate !== "ready" || !shareNetWorthEnabled) return;
    const today = todayIso();
    const totalCents = computeShareableTotalCents(accounts, txs, today, {
      fxHistory,
      mode: fxConversionMode,
    });
    if (totalCents === null) return;
    void putNetWorthTotal(today, totalCents).catch(() => {});
  }, [gate, shareNetWorthEnabled, accounts, txs, fxHistory, fxConversionMode]);

  // Public savings-rate benchmark for the travel block's "where to keep it"
  // step. Public data, not user data; failing is harmless (bundled snapshot).
  useEffect(() => {
    let alive = true;
    createRatesProvider({ url: RATES_URL, catalogueRates: CATALOGUE_RATES })
      .getRates()
      .then((r) => alive && setRates(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // After returning from an Enable Banking authorisation, the browser lands on
  // the SPA with ?eb=<session> (or ?eb_error=). normalizeAppLocation (Root.tsx,
  /* WAT ER MET EEN BANKANTWOORD GEBEURT — één keer opgeschreven.
   *
   * De koppeling en het verversen lezen dezelfde rekeningen op dezelfde manier
   * in. Toen dit inline in het koppel-effect stond, was de enige manier om
   * verversen toe te voegen een tweede kopie hiervan, en de interessante bug
   * zou daarna het verschil tussen die twee zijn geweest. Geeft terug wat er
   * binnenkwam, zodat de aanroeper de melding kan opbouwen. */
  async function ingestEbItems(
    aspsp: string,
    items: Array<{ account: EbAccount; balances: EbBalance[]; transactions: EbTransaction[] }>,
  ): Promise<{ accounts: number; txs: number }> {
    /* DE ECHTE KLOK, en nadrukkelijk niet `asOf`.
     *
     * `asOf` verandert alleen om middernacht, zodat de prognose binnen een dag
     * niet onder je handen verschuift. Precies goed daarvoor, en hier niet
     * scherp genoeg: dit blok bestaat om een tabblad dat dagen
     * openstaat vier keer per dag te verversen, en dan zou "opgehaald op" de
     * dag noemen waarop het tabblad openging in plaats van de dag waarop we
     * het vroegen. Dat is dezelfde fout die dit veld moest wegnemen, één as
     * verderop. */
    const fetchedOn = localDate();
    const newAccounts: Account[] = [];
    const rawTxs: Array<Omit<Tx, "id">> = [];
    for (const item of items) {
      /* De DATUM erbij, en niet alleen het bedrag. Rekeningen zegt per
       * rekening "stand van <dag>", en zonder deze derde parameter stond daar
       * "datum onbekend" terwijl Enable Banking hem gewoon meestuurt — wij
       * gooiden weg wat de bank vertelde en zeiden daarna dat we het niet
       * wisten. Ontbreekt hij bij de bank, dan blijft hij leeg: de dag van
       * ophalen invullen zou een saldo van drie weken oud als dat van vandaag
       * laten lezen. */
      const acc = mapEbAccount(
        { ...item.account, aspsp },
        pickEbBalance(item.balances),
        pickEbBalanceDate(item.balances) ?? undefined,
      );
      acc.entity = entity;
      /* WIJ HEBBEN HET NU GEVRAAGD, en dat is het enige moment dat we hier
       * kunnen bewijzen. Zonder dit zou een ververste rekening zonder
       * bank-saldodatum nog steeds "gekoppeld op <toen>" tonen naast een bedrag
       * van vanochtend. */
      acc.balanceFetchedAt = fetchedOn;
      newAccounts.push(acc);
      const key = ebAccountKey(item.account);
      for (const t of item.transactions ?? []) rawTxs.push(mapEbTransaction(t, key, acc.currency));
    }
    const { addedAccounts, addedTxs, ft } = await categorizeSaver.current!.enqueue(async () => {
      const curTxs = await storage.getTxs();
      let addedAccounts = 0;
      await accountEditor.upsertMany((current) => {
        const curList = [...current];
        /* HET KOPPELMOMENT, hier en nergens anders. Dit is letterlijk het moment
         * waarop de rekening binnenkomt, dus dit is de enige plek waar het
         * eerlijk te stempelen valt. `curList` is de stand van vóór deze
         * koppeling: alleen wat daar niet in stond is nieuw. Een rekening die er
         * al was houdt haar eigen koppelmoment (of blijft zonder, als dat er nooit
         * was) — zie `withLinkedAt`. */
        const mergedAccounts = withLinkedAt(
          curList,
          mergeImportedAccounts(curList, newAccounts),
          asOf,
        );
        const existingKeys = new Set(curList.map((a) => a.key));
        addedAccounts = mergedAccounts.filter((a) => !existingKeys.has(a.key)).length;
        return { upsert: mergedAccounts };
      });
      const mergedTxs = ingest(curTxs, assignTxIds(rawTxs));
      const { upserts } = txDiff(curTxs, mergedTxs);
      /* WAT ER NIEUW IS, niet wat de bank stuurde. Bij een koppeling is dat
       * hetzelfde getal, maar bij een verversing stuurt de bank elke keer een vol
       * jaar terug: melden dat er 812 transacties zijn binnengekomen terwijl er
       * drie nieuw waren, is een onwaarheid op de plek die net om vertrouwen
       * vraagt. `ingest` dedupliceert op een inhoud-afgeleide id, dus het
       * verschil in lengte IS het aantal nieuwe rijen. */
      const addedTxs = mergedTxs.length - curTxs.length;
      if (upserts.length > 0) await storage.putTxs(upserts);
      const ft = await storage.getTxs();
      txsRef.current = ft;
      setTxs(ft);
      return { addedAccounts, addedTxs, ft };
    });
    // Reconcile invoices against the freshly linked bank txs (same as file import).
    const curInvoices = await storage.getInvoices();
    const reconciled = reconcileInvoices(curInvoices, ft);
    if (JSON.stringify(reconciled) !== JSON.stringify(curInvoices)) await saveInvoices(reconciled);
    return { accounts: addedAccounts, txs: addedTxs };
  }

  /* VERVERSEN — het antwoord op "mijn saldo is van de dag dat ik koppelde".
   *
   * Binnen de toestemmingstermijn is dit gewoon dezelfde lezing nog een keer,
   * dus het loopt door `ingestEbItems` en niet langs een tweede pad. De server
   * houdt de sessies vast; de browser hoeft geen sessie-id te bewaren en vraagt
   * alleen "ververs wat van mij is".
   *
   * Een verlopen toestemming wordt GENOEMD. Stil overslaan zou de gebruiker
   * laten kijken naar een saldo dat niet meer bijwerkt zonder te zeggen welke
   * bank opnieuw gekoppeld moet worden. */
  /** @param silent - true for the timer's own pass: report only what changed,
   *  a lapsed consent, or a failure. A banner on every open that says nothing
   *  happened trains the eye to skip the banner that one day does. */
  async function handleRefreshBank(silent = false, trigger: EbRefreshTrigger = "user") {
    await withBusyOp("bank-refresh", async () => {
      try {
        const res = await fetch(`${API_BASE}/api/eb/refresh`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ trigger }),
        });
        const data = (await res.json()) as {
          error?: string;
          refreshed?: Array<{ aspsp: string; items: [] }>;
          expired?: string[];
          failed?: Array<{
            aspsp: string;
            reason?: string;
            retryAfterSeconds?: number;
            code?: string;
          }>;
        };
        if (!res.ok || data.error) {
          setProblems([{ kind: "bank-link-failed", detail: String(data.error ?? res.status) }]);
          return;
        }
        const notices: ShellNotice[] = [];
        let accounts = 0;
        let txs = 0;
        for (const conn of data.refreshed ?? []) {
          const got = await ingestEbItems(conn.aspsp, conn.items);
          accounts += got.accounts;
          txs += got.txs;
        }
        /* STIL BETEKENT STIL. De timer draait vier keer per dag en vindt meestal
           niets nieuws; een balk die dan "0 rekeningen, 0 transacties" meldt,
           leert het oog de balk over te slaan op de dag dat er wél iets staat.
           Een verversing die de gebruiker zelf aanzette meldt zich altijd — hij
           drukte op een knop en verdient een antwoord. */
        const changed = accounts > 0 || txs > 0;
        const readAt = Date.now();
        const anyRead = (data.refreshed ?? []).length > 0;
        if (anyRead && !data.expired?.length && !data.failed?.length) markAllBanksRead(readAt);
        if (anyRead && (changed || !silent))
          notices.push({
            kind: "bank-refreshed",
            accounts,
            aspsp: (data.refreshed ?? []).map((r) => r.aspsp).join(", "),
            txs,
            at: readAt,
          });
        for (const name of data.expired ?? [])
          notices.push({ kind: "bank-consent-expired", aspsp: name });
        for (const f of data.failed ?? []) {
          const reason: BankRefreshFailureReason =
            f.reason === "rate-limited" || f.reason === "bank-down" || f.reason === "unknown"
              ? f.reason
              : "unknown";
          notices.push({
            kind: "bank-refresh-failed",
            aspsp: f.aspsp,
            reason,
            ...(typeof f.retryAfterSeconds === "number"
              ? { retryAfterSeconds: f.retryAfterSeconds }
              : {}),
            ...(typeof f.code === "string" ? { code: f.code } : {}),
          });
        }
        if (notices.length === 0 && !silent) notices.push({ kind: "bank-nothing-to-refresh" });
        // Niets te melden en niemand die erom vroeg: de balk blijft staan zoals
        // hij stond, in plaats van leeggemaakt te worden en daarmee een eerdere
        // melding op te ruimen die de gebruiker nog niet gelezen had.
        if (silent && notices.length === 0) return;
        setProblems(notices);
      } catch (e) {
        setProblems([
          { kind: "bank-link-failed", detail: e instanceof Error ? e.message : String(e) },
        ]);
      } finally {
        /* DE POGING WORDT GESTEMPELD, niet de uitkomst — zie
           `markEbRefreshAttempted`. Alleen bij succes stempelen maakt van elke
           mislukking een lus: het effect draait opnieuw zodra `busy` omslaat, en
           vindt de verversing dan meteen weer nodig. */
        markEbRefreshAttempted(Date.now());
      }
    });
  }

  // via appRoutes.ts) already stripped that off the URL on load, so the id
  // never sits in browser history — it's picked up here, once, from the
  // in-memory handoff. Once the vault is unlocked, pull the accounts+
  // transactions, map them (same shape as a file import) and store them.
  // Reads fresh from storage to avoid stale state right after unlock.
  useEffect(() => {
    if (gate !== "ready") return;
    const pending = takePendingEbParams();
    if (!pending) return;
    const { session: ebSession, error: ebError } = pending;
    setView("overview");
    if (ebError) {
      setProblems([{ kind: "bank-link-failed", detail: String(ebError) }]);
      return;
    }
    void withBusyOp("bank-link", async () => {
      try {
        const res = await fetch(
          `${API_BASE}/api/eb/accounts?session_id=${encodeURIComponent(ebSession as string)}`,
        );
        const data = await res.json();
        if (!res.ok || data.error) {
          setProblems([{ kind: "bank-link-failed", detail: String(data.error ?? res.status) }]);
          return;
        }
        const { accounts: n, txs: m } = await ingestEbItems(data.aspsp ?? "", data.items ?? []);
        markBankConnected();
        markEbRefreshAttempted(Date.now());
        setProblems([{ kind: "bank-linked", accounts: n, aspsp: data.aspsp ?? "", txs: m }]);
      } catch (e) {
        setProblems([
          { kind: "bank-link-failed", detail: e instanceof Error ? e.message : String(e) },
        ]);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate]);

  /* VIER KEER PER DAG, zolang de app open is. Zijn verzoek.
   *
   * Eén controle bij het ontgrendelen en daarna elk uur, want een tabblad dat
   * een week openstaat moet ook meedoen — het interval is de ONDERGRENS van hoe
   * vaak we kijken, `EB_AUTO_REFRESH_MS` de ondergrens van hoe vaak we de bank
   * bellen. Waarom dit geen cron is, staat in `ebAutoRefresh.ts`: de server kan
   * de kluis niet lezen en er dus ook niets in schrijven.
   *
   * Niet tijdens `busy`: een verversing die tussen `putAccounts` en `putTxs`
   * van een import valt, schrijft over een half geschreven kluis heen. */
  const unlockRefreshCheck = useRef({ done: false });
  useEffect(() => {
    if (gate !== "ready") {
      unlockRefreshCheck.current.done = false;
      return;
    }
    const tick = () => {
      const trigger = autoRefreshTrigger(unlockRefreshCheck.current, busy);
      if (
        autoRefreshDue({
          connected: everConnectedBank(),
          lastAt: lastEbRefreshAt(),
          now: Date.now(),
          busy,
        })
      )
        void handleRefreshBank(true, trigger);
    };
    tick();
    const timer = setInterval(tick, 60 * 60 * 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, busy]);

  // M7 (2026-08-28 security review): the vault never locked itself. 15
  // minutes without pointer/key/touch/scroll activity, or a tab hidden that
  // long, runs the exact same lock path as the sidebar button below.
  // Not while an import or sync is writing: a lock between putAccounts and
  // putTxs would leave the vault half-written. The timer re-arms when busy ends.
  useIdleLock(gate === "ready" && !busy, handleLock);

  // Sidebar "Vergrendel": drop the key + in-memory data (nothing sensitive
  // stays rendered), then end the session. The key comes back with the next
  // sign-in, so locking IS signing out. Without accounts there is no session
  // to end; the page reopens the vault with this browser's key.
  function handleLock() {
    vaultGenerationRef.current += 1;
    storage.lock();
    resetVaultScopedState();
    setGate("loading");
    if (owner.kind === "account") void signOut().finally(() => window.location.assign("/"));
    else setOpenAttempt((n) => n + 1);
  }

  // Rules are persisted as a whole list, so every edit is applied as a patch
  // against the newest rules on the categorise queue — a rule added by a
  // concurrent category save is never dropped.
  async function saveRules(patch: RulePatch) {
    await categorizeSaver.current!.patchRules(patch);
  }

  /* Transfer decisions are UI-owned as a whole list too (replace-all), and the
   * core mutators keep one row per pair id — so this is the only write path.
   * Projected rows are NEVER written: `applyTransferDecisions` is derived on
   * read, or rejecting a pair could not restore what a row said before. */
  async function saveTransfers(next: TransferPair[]) {
    setTransfers(next);
    await storage.putTransfers(next);
  }

  /* Promote the unambiguous exact two-leg proofs into stored pairs, so the
   * owner is only ever asked about a pair the ledger does not already prove.
   * Idempotent (the core contract): a second run over its own output adds
   * nothing, which is what lets this depend on `transfers` without looping.
   * The write is replace-all like saveRules — `pairs` is the full list. */
  useEffect(() => {
    if (gate !== "ready") return;
    const auto = autoConfirmTransfers({ txs, accounts, pairs: transfers, fxHistory, asOf });
    if (auto.added.length === 0) return;
    // Background write: a lock mid-flight closes the vault, and the next unlock
    // re-runs this same deterministic promotion, so there is nothing to report.
    void saveTransfers(auto.pairs).catch(() => {});
    // saveTransfers is read, not depended on: its identity changes per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, txs, accounts, transfers, fxHistory, asOf]);

  /** Confirm or reject one derived suggestion. Both write the same pair row
   *  (one pair, one state) and persist the whole decision list. Rejection is
   *  memory, not deletion: the matcher must never propose those two legs again. */
  function handleConfirmTransfer(pair: TransferPair) {
    void saveTransfers(upsertTransferPair(transfers, confirmTransfer(pair, asOf)));
  }
  function handleRejectTransfer(pair: TransferPair) {
    void saveTransfers(upsertTransferPair(transfers, rejectTransfer(pair, asOf)));
  }

  // Per-BV VAT settings are UI-owned as a whole list (replace-all persistence),
  // same pattern as saveRules. Scheduled flows are NOT — see saveScheduledFlows,
  // which has to merge because every view is handed only its own scope's flows.
  async function saveVatSettings(next: VatSettings[]) {
    setVatSettings(next);
    await storage.putVatSettings(next);
  }
  // Invoices are UI-owned as a whole list (replace-all persistence), same pattern
  // as saveRules/saveScheduledFlows.
  async function saveInvoices(next: Invoice[]) {
    setInvoices(next);
    await storage.putInvoices(next);
  }
  // Rewards balances are UI-owned as a whole list (replace-all persistence),
  // same pattern as saveInvoices. No reconcile — rewards are independent of
  // bank data (manual balances, no auto-sync).
  async function saveRewards(next: RewardsBalance[]) {
    setRewards(next);
    await storage.putRewards(next);
  }

  async function retryProfileRead() {
    setProfileRead("loading");
    try {
      setProfileRead(await storage.getProfile());
    } catch {
      setProfileRead("error");
    }
  }

  // The adviser profile is one store (current + versions), written whole. The
  // intake builds the next store with commitProfile; this only keeps state and
  // vault in step. A failed write rejects so the intake can say so.
  async function saveProfile(next: AdvisorProfileStore) {
    await storage.putProfile(next);
    setProfileRead({ kind: "ok", store: next });
  }

  // Apply confirmed AI-category decisions against the FULL tx + rules lists
  // (not just the scoped view Transacties shows), then persist. Adding one
  // deduped rule per (counterparty, category) means future imports of the same
  // merchant auto-categorize without another AI call.
  async function handleApplyCategories(
    decisions: CategoryDecision[],
  ): Promise<{ rememberFailed?: boolean }> {
    const out = await categorizeSaver.current!.run((cur) => ({
      patch: diffPatch(cur, applyCategorizations(cur.txs, cur.rules, decisions)),
      result: null,
    }));
    return out.rulesError ? { rememberFailed: true } : {};
  }

  // The per-row picker: ONE decision through applyCategorizations (via
  // applyCategoryChoice), on the same queue and write path as the AI apply flow
  // (see categorize-persist.ts: patch-based, serialised, never overwrites newer
  // state). Returns what really happened so the screen only states computed numbers.
  async function handleChooseCategory(
    txId: string,
    category: string,
  ): Promise<{ followers: number; rulesAdded: number; rememberFailed?: boolean }> {
    const out = await categorizeSaver.current!.run((cur) => {
      const next = applyCategoryChoice(cur.txs, cur.rules, txId, category, own);
      return { patch: diffPatch(cur, next), result: next };
    });
    const { followers, rulesAdded } = out.result;
    return {
      followers: out.rulesError ? 0 : followers,
      rulesAdded: out.rulesError ? 0 : rulesAdded,
      ...(out.rulesError ? { rememberFailed: true } : {}),
    };
  }

  // After storage.restore() swaps in a different vault's data (Task 5), reload
  // everything from it — restore() itself only touches storage, never React state.
  async function handleRestored() {
    vaultGenerationRef.current += 1;
    const gen = vaultGenerationRef.current;
    const isStale = () => vaultGenerationRef.current !== gen;
    resetTransientVaultUi();
    let fresh: [
      Account[],
      Tx[],
      Rule[],
      TransferPair[],
      ScheduledFlow[],
      VatSettings[],
      Invoice[],
      RewardsBalance[],
      LearnedFact[],
      EntityProfile[],
      Record<string, Record<string, number>>,
      unknown[],
      unknown[],
      Bill[],
      BillOccurrence[],
      BillDecisions,
      VaultDocument[],
      Valuation[],
      ImportSession[],
    ];
    try {
      fresh = await Promise.all([
        storage.getAccounts(),
        storage.getTxs(),
        storage.getRules(),
        storage.getTransfers(),
        storage.getScheduledFlows(),
        storage.getVatSettings(),
        storage.getInvoices(),
        storage.getRewards(),
        storage.getFacts(),
        storage.getEntityProfiles(),
        storage.getFxHistory(),
        storage.getPendingInvoices(),
        storage.getPendingNotices(),
        storage.getBills(),
        storage.getBillOccurrences(),
        storage.getBillDecisions(),
        storage.getDocuments(),
        storage.getValuations(),
        storage.getImportSessions(),
      ]);
    } catch {
      return;
    }
    if (isStale()) return;
    const [
      freshAccounts,
      freshTxs,
      freshRules,
      freshTransfers,
      freshFlows,
      freshVat,
      freshInvoices,
      freshRewards,
      freshFacts,
      freshProfiles,
      freshFxHistory,
      freshPendingInvoices,
      freshPendingNotices,
      freshBills,
      freshOccurrences,
      freshDecisions,
      freshDocuments,
      freshValuations,
      freshImportSessions,
    ] = fresh;
    // A restored vault carries its statement metadata AND its valuations; the
    // document BYTES came back in the document store, so the card can show
    // them immediately instead of after a reload.
    setDocuments(freshDocuments);
    setValuations(freshValuations);
    setImportSessions(freshImportSessions);
    accountEditor.replace(freshAccounts);
    setTxs(freshTxs);
    const storedRules = upgradeRules(freshRules);
    if (storedRules.problems.length > 0) {
      console.warn(`[regels] ${storedRules.problems.length} stored rule row(s) could not be read.`);
    }
    setRules(storedRules.rules);
    setTransfers(freshTransfers);
    setScheduledFlows(freshFlows);
    setBills(freshBills);
    setBillOccurrences(freshOccurrences);
    setBillDecisions(freshDecisions);
    setVatSettings(freshVat);
    setInvoices(freshInvoices);
    setRewards(freshRewards);
    setFacts(freshFacts);
    setEntityProfiles(freshProfiles);
    setFxHistoryState(freshFxHistory);
    setPendingInvoices(freshPendingInvoices.filter(isPendingInvoiceLike));
    setPendingNotices(freshPendingNotices.filter(isN8nNoticeLike));
    try {
      const profile = await storage.getProfile();
      if (!isStale()) setProfileRead(profile);
    } catch {
      if (!isStale()) setProfileRead("error");
    }
  }

  // Classify one entity as privé or zakelijk. Replace-all persistence, same
  // pattern as saveRules; the core mutator keeps it one row per entity.
  async function handleClassifyEntity(entityName: string, next: EntityScope) {
    const profiles = classifyEntity(entityProfiles, entityName, next);
    setEntityProfiles(profiles);
    await storage.putEntityProfiles(profiles);
  }

  // The accounts of the half in view. Built from the FULL list, so switching
  // the top-bar switch is the only thing that decides which half you see.
  const scopeAccounts = useMemo(
    () => accountsInScope(accounts, scope, entityProfiles),
    [accounts, scope, entityProfiles],
  );

  // One row per entity with its resolved classification — what the profile's
  // "Persoonlijk of zakelijk" list edits. Built from ALL accounts, never the
  // scoped subset: an entity must stay editable after you move it to the half
  // you are not currently looking at.
  const entitySummaryRows = useMemo(
    () => entitySummaries(accounts, entityProfiles),
    [accounts, entityProfiles],
  );

  // The companies inside the active half — what the per-company controls that
  // survive (Transacties' filter, Belasting's per-BV modules) are built from.
  const entityOptions = useMemo(() => entityOptionsFor(scopeAccounts), [scopeAccounts]);

  // Own-account identifiers for "Eigen overboeking" detection. Built from the
  // FULL accounts list (not the entity-scoped subset) so a transfer between
  // accounts of different BVs is still recognized as an internal transfer.
  const own = useMemo(() => ownAccounts(accounts), [accounts]);

  /** Zijn eigen naam, geparsed, voor de plekken waar core op een naam mag
   *  matchen. Alleen wat hij zelf in zijn profiel typte — core verzint nooit een
   *  naam, en zonder naam matcht het er ook nergens op (zie `isOwnName`).
   *  `parseOwnName` geeft null terug voor alles wat onbruikbaar is (leeg, één
   *  letter), en dan blijft de lijst leeg in plaats van dat er een halve naam in
   *  komt. Blijft in dit apparaat: `ownerName` staat in localStorage, gaat nooit
   *  de vault of een modelaanroep in. */
  const ownNamesForMatching = useMemo(() => {
    const parsed = parseOwnName(ownerDisplayName(ownerName));
    return parsed ? [parsed] : [];
  }, [ownerName]);

  // The same identifiers plus the name he typed, for the room and the intake:
  // a transfer under his own name is his own money, not income.
  const ownWithNames = useMemo(
    () => ({ ...own, names: ownNamesForMatching }),
    [own, ownNamesForMatching],
  );
  const okProfileStore =
    profileRead !== "loading" && profileRead !== "error" && profileRead.kind === "ok"
      ? profileRead.store
      : null;
  // Profiel's "Jouw plan" card opens the plan once the intake has produced something to plan with.
  const planUnlocked =
    profileRead !== "loading" &&
    profileRead !== "error" &&
    profileRead.kind === "ok" &&
    !wizardFirst(profileRead.store);

  // Show just this account's transactions: clear the other filters so the list
  // isn't silently narrowed by a stale one. Rekeningen and the account sidebar
  // share this one handler.
  const openAccountTransactions = useCallback(
    (key: string) => {
      setFAccount(key);
      setFEntity("");
      setFSearch("");
      setFCategory("");
      setFFrom("");
      setFTo("");
      setView("transactions");
    },
    [setView],
  );
  // Capacity for "what LaVega knows about you": the same room and the same
  // profile inputs the intake uses, worked out here and never stored.
  const aboutYouCapacity = useMemo(() => {
    const profile =
      profileRead !== "loading" && profileRead !== "error" && profileRead.kind === "ok"
        ? profileRead.store.current
        : emptyProfile();
    if (view !== "about-you")
      return capacityFor(profile, { kind: "none", reason: "no-data" }, asOf);
    const computed = computeRoom({
      txs: ledgerTxs,
      accounts,
      profiles: entityProfiles,
      rules,
      own: ownWithNames,
      asOf,
      mode: fxConversionMode,
      fxHistory,
    });
    return capacityFor(profile, resolveRoom(computed, profile).room, asOf);
  }, [
    view,
    profileRead,
    ledgerTxs,
    accounts,
    entityProfiles,
    rules,
    ownWithNames,
    asOf,
    fxConversionMode,
    fxHistory,
  ]);

  // Accounts that look like the SAME real account imported twice. Computed on
  // the full list (a duplicate pair can straddle two entities if one side was
  // filed under the wrong BV); Rekeningen narrows the banner to the scope.
  const duplicateGroups = useMemo(() => findDuplicateAccounts(accounts), [accounts]);

  /* Pairs the matcher derives on read. The input is the UNSCOPED ledger on
   * purpose: a transfer between a personal and a business account is one pair,
   * and scoping the matcher would give each half only one leg of it. Derived,
   * never stored — a new import can invalidate a pending suggestion, so
   * persisting one would leave a stale claim in the vault. */
  const transferSuggestions = useMemo(
    () => suggestTransfers({ txs, accounts, pairs: transfers, fxHistory, asOf }),
    [txs, accounts, transfers, fxHistory, asOf],
  );
  // Self-heal the Transacties entity filter and the top-bar entity scope: if
  // the selected entity no longer exists (e.g. its last account was
  // reassigned away in Rekeningen), reset to "Alle" so neither control keeps
  // filtering to nothing while showing a stale selection.
  useEffect(() => {
    // Reset the per-view entity filter when it's gone OR when a top-bar scope
    // pill is active (the scope already constrains the entity and the dropdown
    // is hidden, so a stale fEntity would silently filter Transacties to 0 rows).
    if (fEntity && (entityScope !== "" || !entityOptions.includes(fEntity))) setFEntity("");
    if (entityScope && !entityOptions.includes(entityScope)) setEntityScope("");
    // Drop a stale account filter that's no longer selectable — the account was
    // removed, or a scope pill now excludes it — else it silently filters to 0.
    const acc = accounts.find((a) => a.key === fAccount);
    if (fAccount && (!acc || (entityScope !== "" && acc.entity !== entityScope))) setFAccount("");
  }, [accounts, entityOptions, fEntity, fAccount, entityScope]);

  // Two nested scopes pre-filter the accounts/txs every view derives from: the
  // top-bar half (persoonlijk/zakelijk) and, inside it, entityScope ("" = every
  // company in this half). Each view's own filters (fEntity, fAccount, search,
  // ...) still apply on top of both.
  const scopedAccounts = useMemo(
    () => (entityScope ? scopeAccounts.filter((a) => a.entity === entityScope) : scopeAccounts),
    [scopeAccounts, entityScope],
  );
  // A transaction follows its account's classification — it is never classified
  // on its own, so the two can't disagree. Built from the transfer-projected
  // ledger: a confirmed pair must stop counting as spending everywhere that
  // reads these rows (Overzicht, Top-uitgaven, Statistiek, Transacties itself),
  // and deriving it once here is what keeps every one of them in step.
  const scopedTxs = useMemo(
    () => txsForAccounts(scopedAccounts, ledgerTxs),
    [ledgerTxs, scopedAccounts],
  );

  /* Only suggestions whose BOTH legs are in the current half reach the view.
   * Naming an account from the other half would cross the line the scope switch
   * draws; an unambiguous exact cross-half pair is auto-confirmed anyway, so
   * what stays hidden is only the ambiguous cross-half case — a gap, not a
   * leak. */
  const scopedTransferSuggestions = useMemo(() => {
    const visible = new Set(scopedTxs.map((t) => t.id));
    return transferSuggestions.filter(
      (s) => visible.has(s.pair.outflowTxId) && visible.has(s.pair.inflowTxId),
    );
  }, [transferSuggestions, scopedTxs]);

  // A stored balance is only "as of" its balanceDate (no date => already
  // current); roll every account forward to `asOf` with its later txs so
  // Overzicht/Forecast always display/sum the current position. Rekeningen
  // still gets the RAW scopedAccounts below — it edits stored values, not
  // this derived view.
  // Valuations follow the same entity scope as the accounts they belong to: a
  // valuation for an account outside the scope is not shown (and not offered).
  const scopedValuations = useMemo(() => {
    const keys = new Set(scopedAccounts.map((a) => a.key));
    return valuations.filter((v) => keys.has(v.accountKey));
  }, [valuations, scopedAccounts]);

  const currentScopedAccounts = useMemo(
    () => withCurrentBalances(scopedAccounts, scopedTxs, asOf),
    [scopedAccounts, scopedTxs, asOf],
  );

  // The forecast/alerts input = the persisted scheduled flows (VAT set-asides,
  // manual plans) PLUS the flows projected from `expected` invoices. Merging here
  // means invoices show up in Overzicht/Forecast with no extra forecast wiring;
  // paid/cancelled invoices project no flow, so a settled invoice drops out.
  //
  // The invoice half is DERIVED, never stored: it is recomputed from `invoices`
  // on every render, which is why a paid invoice simply stops producing one. It
  // is hoisted into its own memo because the save path needs the very same list
  // to be sure it never writes one of these back into the vault.
  const invoiceFlows = useMemo(() => scheduledInvoiceFlows(invoices), [invoices]);
  const allScheduledFlows = useMemo(
    () => [...scheduledFlows, ...invoiceFlows],
    [scheduledFlows, invoiceFlows],
  );
  // Daily-message mirror: only for signed-in accounts that opted in. The hook
  // owns the on/off state per account (see agent/useAgentMirror.ts).
  const agent = useAgentMirror({
    accountId: owner.kind === "account" ? owner.id : null,
    ready: gate === "ready",
    rules,
    flows: allScheduledFlows,
    accounts,
    entityProfiles,
    plan: agentPlan,
    locale,
  });
  // One shared read of the daily messages for the unread badge and the
  // meldingen view; a new account gets a new store.
  const feedStore = useMemo(
    () => (owner.kind === "account" ? createFeedStore(agentApi) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [owner.kind === "account" ? owner.id : null],
  );
  // Any successful delete of a message empties the shared read; so does the
  // agent not being on (turn-off, a reset, an account that is signed out).
  useEffect(() => onAgentFeedChange(() => feedStore?.invalidate()), [feedStore]);
  useEffect(() => {
    if (agent.status !== "on") feedStore?.invalidate();
  }, [agent.status, feedStore]);
  // Unread count for the Meldingen nav badge (browser-side "last seen").
  const unread = useUnreadMeldingen({
    store: feedStore,
    accountId: owner.kind === "account" ? owner.id : null,
    enabled: agent.status === "on",
    viewing: view === "meldingen",
  });
  // Scheduled flows constrained to BOTH scopes, so Overzicht/Forecast never
  // show a company's VAT reservation while you are looking at your private
  // money. A flow carries its own entity (it can exist before that entity has
  // an account), so it is classified directly rather than through `accounts`.
  const scopedScheduledFlows = useMemo(
    () =>
      scheduledFlowsForScope(flowsForScope(allScheduledFlows, scope, entityProfiles), entityScope),
    [allScheduledFlows, scope, entityProfiles, entityScope],
  );

  // Save a view's scheduled flows. Deliberately NOT replace-all like saveRules:
  // a view only ever receives `scopedScheduledFlows`, so its list says nothing
  // about the flows outside that scope and writing it whole would delete them.
  // `mergeScheduledFlows` is given exactly what the view was shown, so a flow it
  // dropped is a real deletion and a flow it never saw is left alone — and the
  // invoice-derived flows it hands back are not stored. Declared after the memos
  // it reads; it only ever runs from an event handler, never during a render.
  async function saveScheduledFlows(next: ScheduledFlow[]) {
    const merged = mergeScheduledFlows(scheduledFlows, scopedScheduledFlows, next, invoiceFlows);
    setScheduledFlows(merged);
    await storage.putScheduledFlows(merged);
  }

  // Bills: the view hands back the whole series list. A schedule edit rebuilds
  // only that series' future rows (paid and closed rows are history and are
  // never touched); adding a series or resuming one materializes what it is
  // missing. The pair is saved in ONE vault write.
  async function saveBillPlan(
    nextBills: Bill[],
    nextOccurrences: BillOccurrence[],
    nextDecisions: BillDecisions = billDecisions,
  ) {
    let occurrences = nextOccurrences;
    for (const next of nextBills) {
      const previous = bills.find((b) => b.id === next.id);
      if (previous != null && scheduleChanged(previous, next)) {
        occurrences = regenerateBillOccurrences(nextBills, occurrences, next.id, asOf).occurrences;
      }
    }
    occurrences = generateBillOccurrences(nextBills, occurrences, asOf).occurrences;
    setBills(nextBills);
    setBillOccurrences(occurrences);
    setBillDecisions(nextDecisions);
    // ONE save: a decision and the occurrence rows it closed cannot land apart.
    await storage.putBillPlan(nextBills, occurrences, nextDecisions);
  }

  /** Save the files of the card dialog in ONE write, planned against the vault as
   *  it is NOW (not the snapshot the previews were made on), file by file in
   *  dialog order. Nothing was written before this call. On any failure the app
   *  state is re-read from storage, and `partial` says whether something had
   *  already been written. */
  async function commitCardFiles(
    files: CardFileInput[],
    _card: CardTarget | null,
  ): Promise<{ ok: true; count: number; written: Account[] } | { ok: false; partial: boolean }> {
    return withBusyOp("card-files", async () => {
      // The records that point at transaction ids / account keys: a Trading 212
      // fold rewrites them BEFORE it deletes the old rows (see commitToStorage), and
      // the follow-up below reads the rewritten copies, not the stale closure.
      let refs: FoldRefsState = {
        transfers,
        valuations,
        bills,
        billOccurrences,
        decisions: billDecisions,
        sessions: importSessions,
        documents,
      };
      return categorizeSaver.current!.enqueue(async () => {
        const r = await commitToStorage(
          storage,
          { accounts: accountsRef.current, txs: txsRef.current },
          files,
          asOf,
          async (freshAccounts, freshTxs) => {
            txsRef.current = freshTxs;
            setTxs(freshTxs);
            // An `expected` invoice whose settling bank transaction now appears flips to
            // `paid`; a new statement can also hold the payment a bill was waiting for.
            const curInvoices = await storage.getInvoices();
            const reconciled = reconcileInvoices(curInvoices, freshTxs);
            if (JSON.stringify(reconciled) !== JSON.stringify(curInvoices))
              await saveInvoices(reconciled);
            const matched = runBillMatcher({
              bills: refs.bills,
              occurrences: refs.billOccurrences,
              decisions: refs.decisions,
              txs: freshTxs,
              accounts: freshAccounts,
              asOf,
            });
            if (matched.changed)
              await saveBillPlan(matched.bills, matched.occurrences, matched.decisions);
          },
          {
            state: refs,
            store: storage,
            onWritten: (next) => {
              refs = next;
              setTransfers(next.transfers);
              setValuations(next.valuations);
              setBills(next.bills);
              setBillDecisions(next.decisions);
              setImportSessions(next.sessions);
              setDocuments(next.documents);
            },
          },
          {
            upsertMany: accountEditor.upsertMany,
            remove: accountEditor.remove,
            current: () => accountsRef.current,
          },
        );
        if (r.ok) return { ok: true, count: r.count, written: r.written };
        // The state must match what is really stored, while preserving any active edits.
        if (r.accounts) accountEditor.reconcile(r.accounts);
        if (r.txs) {
          txsRef.current = r.txs;
          setTxs(r.txs);
        }
        return { ok: false, partial: r.partial };
      });
    });
  }

  /** The stated cards no real account stands in for, as choices for the dialog. */
  function notConnectedCards(fileOnly: boolean): CardTarget[] {
    const wc = wizardCopy[locale];
    return statedCardPlaceholders({
      credit: statedOf(profileRead, "statedCards") ?? [],
      debit: statedOf(profileRead, "statedDebitCards") ?? [],
      accounts,
      entries: CATALOGUE_ENTRIES,
      otherLabels: { credit: wc.otherCard, debit: wc.otherDebitCard },
    })
      .filter((p) => p.id !== OTHER_CARD && (!fileOnly || p.fileOnly))
      .map((p) => ({ id: p.id, name: p.name, brand: p.brand, kind: p.kind }));
  }

  const openCardFile: OpenCardFile = (card, opts) =>
    setFileDialog((d) => ({
      session: d.session + 1,
      open: true,
      card,
      choices: card === null ? notConnectedCards(opts?.fileOnly === true) : [],
      ...(opts?.onDone ? { onDone: opts.onDone } : {}),
    }));

  const cardFileHost = (
    <CardFileDialog
      key={fileDialog.session}
      open={fileDialog.open}
      onClose={() => {
        setFileDialog((d) => ({ ...d, open: false }));
        // The opener may be gone (a card that was added is no longer "not connected").
        requestAnimationFrame(() => focusAfterFileDialog());
      }}
      card={fileDialog.card}
      choices={fileDialog.choices}
      entity={entity}
      accounts={accounts}
      txs={txs}
      asOf={asOf}
      onCommit={commitCardFiles}
      onSaveBalance={handleSaldoCommit}
      {...(fileDialog.onDone ? { onDone: fileDialog.onDone } : {})}
    />
  );

  // Reassign an account's entity: update in memory on every keystroke (so the
  // Overzicht/Transacties regroup live), but persist only once on blur. A fresh
  // putAccounts per keystroke opens its own IndexedDB connection, and IndexedDB
  // orders writes by transaction-creation time — so a burst of keystrokes could
  // let an earlier write land after the final value and silently revert it.
  // Committing on blur means exactly one write per edit, in order.
  function handleEntityChange(key: string, newEntity: string) {
    void accountEditor.edit(key, { entity: newEntity });
  }
  // The product name an account had BEFORE the edit in progress. Facts are keyed
  // by that generated name ("ING betaalpas"), so changing a bank or a type
  // renames the product and would orphan everything learned about it — the
  // owner's own corrections first of all. Captured on the first keystroke and
  // kept until commit, so typing a bank letter by letter still compares against
  // the name it had when the edit started, not against a half-typed one.
  const productBeforeEdit = useRef(new Map<string, string>());

  // Persist one account after an inline edit (entity, bank, name). Same reason
  // the entity edit commits on blur: one ordered write per edit, never one per
  // keystroke (IndexedDB orders by transaction-creation time, so a burst could
  // land out of order and revert the final value).
  async function handleAccountCommit(account: Account) {
    await accountEditor.edit(account.key, {}, { persist: true });

    const before = productBeforeEdit.current.get(account.key);
    productBeforeEdit.current.delete(account.key);
    const latest = accountsRef.current.find((a) => a.key === account.key) ?? account;
    const after = productOf(latest);
    if (!before || !after || before === after) return;
    // Carry the facts along rather than silently starting from "onbekend".
    const next = renameFactSubject(factsRef.current, TRAVEL_AGENT, before, after);
    setFacts(next);
    await storage.putFacts(next);
  }

  // Patch an account in memory while typing. `renamed` rides along from the
  // rename cell so a later re-import knows this bank/name was typed by hand.
  function handleAccountFieldChange(key: string, patch: Partial<Account>) {
    if ("bank" in patch || "type" in patch || "name" in patch) {
      const current = accountsRef.current.find((a) => a.key === key);
      const product = current ? productOf(current) : "";
      if (product && !productBeforeEdit.current.has(key))
        productBeforeEdit.current.set(key, product);
    }
    void accountEditor.edit(key, patch);
  }

  // Manually set an account's current saldo (CSV imports carry none). Accepts a
  // Dutch comma or dot decimal; blank clears it back to "onbekend" (null). Parse,
  // update state, persist that one account — feeds the Totaalpositie. A typed
  // value is "current as of today", so it also anchors balanceDate to asOf;
  // blank clears both back to unknown/unanchored.
  async function handleSaldoCommit(key: string, value: string) {
    const account = accountsRef.current.find((a) => a.key === key);
    if (!account) return;
    const patch = balancePatch(account, value, asOf);
    if (patch === null) return;
    // A failed write puts the old balance back and rethrows, so the caller can say so.
    await accountEditor.edit(key, patch, { persist: true });
  }

  // Set an account's soort (type) — a select commits immediately (no draft/blur
  // needed, unlike free-text saldo/entiteit).
  async function handleTypeCommit(key: string, type: string) {
    await accountEditor.edit(key, { type }, { persist: true });
  }

  // The card a person names for a connected card account the app could not identify.
  async function handleStatedCardCommit(key: string, cardId: string) {
    await accountEditor.edit(key, { statedCardId: cardId }, { persist: true });
  }

  // The yearly fee the owner types for a card no source prices: one writer for the plan
  // and for Optimalisatie. Undefined clears it.
  async function handleCardFeeCommit(key: string, cents: number | undefined) {
    await accountEditor.edit(key, { annualFeeCents: cents }, { persist: true });
  }

  // The package the person says a bank account is in: replaces that bank's other stated
  // packages and keeps every other bank's.
  async function handlePickPackage(bank: string, id: string) {
    if (profileRead === "loading" || profileRead === "error" || profileRead.kind !== "ok") return;
    const { store } = profileRead;
    const ids = withPickedPackage(
      store.current.statedPackages?.value ?? [],
      bank,
      id,
      CATALOGUE_ENTRIES,
    );
    await saveProfile(
      commitProfile(store, applyStatedPackages(store.current, ids, asOf), new Date().toISOString()),
    );
  }

  // The day of the month a credit-card bill is paid; null clears it. One writer for the
  // plan's card list.
  async function handleCardPaymentDayCommit(key: string, day: number | null) {
    await accountEditor.edit(key, { paymentDueDay: day ?? undefined }, { persist: true });
  }

  // The owner's answer to "heb je je kaart betaald?" on the home screen. Writes the whole
  // `paymentAnswers` record of that card: "paid" is today, "not yet" asks again in 2 days.
  async function handleCardPaymentAnswer(key: string, month: string, answer: "paid" | "not-yet") {
    const account = accountsRef.current.find((a) => a.key === key);
    if (account == null) return;
    const paymentAnswers = {
      ...account.paymentAnswers,
      [month]: answer === "paid" ? { paidOn: asOf } : { snoozedUntil: addDays(asOf, 2) },
    };
    await accountEditor.edit(key, { paymentAnswers }, { persist: true });
  }

  // WS3.1: one half of the opening anchor. A liability owner types the amount
  // OWED as a positive; it is stored as a negative like a credit-card balance.
  async function handleOpeningCommit(
    key: string,
    field: "openingBalanceCents" | "openingDate",
    value: string,
  ) {
    const account = accountsRef.current.find((a) => a.key === key);
    if (account == null) return;
    const patch: Partial<Account> = {};
    if (field === "openingBalanceCents") {
      const trimmed = value.trim().replace(",", ".");
      const raw = trimmed === "" ? null : Number(trimmed);
      if (raw !== null && !Number.isFinite(raw)) return;
      patch.openingBalanceCents =
        raw === null
          ? undefined
          : Math.round((accountIsLiability(account) ? -Math.abs(raw) : raw) * 100);
    } else {
      patch.openingDate = value.trim() === "" ? undefined : value;
    }
    await accountEditor.edit(key, patch, { persist: true });
  }

  // WS3.1: add or replace the absolute valuation on one date. Identity is
  // account + date, so typing the same day twice updates instead of doubling.
  async function handleValuationCommit(accountKey: string, date: string, amountCents: number) {
    const account = accounts.find((a) => a.key === accountKey);
    if (account == null) return;
    const id = valuationId(accountKey, date);
    const entry = normalizeValuation({
      id,
      accountKey,
      date,
      amountCents,
      currency: account.currency || "EUR",
      kind: "reconciliation",
      source: "manual",
      createdAt: asOf,
    });
    const next = [...valuations.filter((v) => v.id !== id), entry].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    setValuations(next);
    await storage.putValuations(next);
  }

  async function handleValuationRemove(id: string) {
    const next = valuations.filter((v) => v.id !== id);
    setValuations(next);
    await storage.putValuations(next);
  }

  /** SHA-256 of the bytes: the document's identity, so the same file uploaded
   *  twice is ONE document. */
  async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function saveDocuments(next: VaultDocument[]) {
    setDocuments(next);
    await storage.putDocuments(next);
  }

  // WS3.4/WS3.5: gate → hash → dedupe → seal the bytes into the document store
  // → detect the metadata → suggest an account. The bytes go FIRST, so metadata
  // never points at something the vault does not hold.
  async function handleDocumentUpload(file: File) {
    await withBusyOp("document-upload", async () => {
      setDocumentNotice(null);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const check = checkDocumentUpload({
          filename: file.name,
          mime: file.type,
          byteSize: bytes.byteLength,
        });
        if (!check.ok) {
          setDocumentNotice({ kind: "refused", filename: file.name, problem: check.problem });
          return;
        }
        const sha256 = await sha256Hex(bytes);
        if (findDocumentBySha(documents, sha256) != null) {
          setDocumentNotice({ kind: "duplicate", filename: file.name });
          return;
        }
        await storage.putDocumentBytes(sha256, bytes);
        // A CSV is text we can read, so the detector's content tier works there
        // exactly as Sure's does for an extracted PDF page.
        const text =
          check.extension === ".csv" || file.type.startsWith("text/")
            ? new TextDecoder().decode(bytes.slice(0, 256 * 1024))
            : null;
        const detected = detectStatementMetadata({ filename: file.name, mime: file.type, text });
        const match = matchStatementAccount(
          {
            institutionHint: detected.institutionHint,
            accountNameHint: detected.accountNameHint,
            accountLast4: detected.accountLast4,
            currency: detected.currency,
          },
          accounts,
        );
        const doc: VaultDocument = {
          id: sha256,
          sha256,
          filename: file.name,
          mime: file.type || "application/octet-stream",
          byteSize: bytes.byteLength,
          kind: "statement",
          source: "manual-upload",
          uploadedAt: asOf,
          periodFrom: detected.periodFrom,
          periodTo: detected.periodTo,
          currency: detected.currency ?? "EUR",
          accountKey: null,
          suggestedAccountKey: match.status === "matched" ? match.accountKey : null,
          matchConfidence: match.status === "matched" ? match.confidence : null,
          accountLast4: detected.accountLast4,
          institutionHint: detected.institutionHint,
          accountNameHint: detected.accountNameHint,
          openingBalanceCents: null,
          closingBalanceCents: null,
          reviewStatus: "unmatched",
          metadataSources: detected.metadataSources,
        };
        await saveDocuments(upsertDocument(documents, doc));
        setDocumentNotice({ kind: "stored", filename: file.name });
      } catch (err) {
        setProblems([
          { kind: "import-failed", detail: err instanceof Error ? err.message : String(err) },
        ]);
      }
    });
  }

  async function handleDocumentLink(id: string, accountKey: string) {
    await saveDocuments(
      documents.map((doc) =>
        doc.id === id
          ? {
              ...doc,
              accountKey,
              reviewStatus: "linked" as const,
              suggestedAccountKey: null,
              matchConfidence: 1,
            }
          : doc,
      ),
    );
  }

  async function handleDocumentReject(id: string) {
    await saveDocuments(
      documents.map((doc) =>
        doc.id === id ? { ...doc, accountKey: null, reviewStatus: "rejected" as const } : doc,
      ),
    );
  }

  // Removing a document removes BOTH halves: the sealed bytes and the metadata.
  async function handleDocumentRemove(id: string) {
    const doc = documents.find((d) => d.id === id);
    if (doc == null) return;
    await storage.deleteDocumentBytes(doc.sha256);
    await saveDocuments(removeDocument(documents, id));
    setDocumentNotice(null);
  }

  async function handleDocumentEraseAll() {
    const erased = await storage.eraseDocuments();
    setDocuments([]);
    setDocumentNotice(null);
    setDocumentErased(erased);
  }

  // WS3.6: confirm the dry run, write exactly its new rows, and remember the
  // session so a revert is exact. The source file is retained in the #293
  // document store under its SHA-256.
  async function handleGenericImport(request: GenericImportRequest) {
    await withBusyOp("generic-import", async () => {
      setImportNotice(null);
      try {
        const sha256 = await sha256Hex(request.bytes);
        const sessionId = `import-${sha256.slice(0, 12)}-${importSessions.length + 1}`;
        const result = await categorizeSaver.current!.upsertTxs((curTxs) => {
          const next = applyGenericImport({
            existingTxs: curTxs,
            plan: request.plan,
            id: sessionId,
            filename: request.filename,
            asOf,
            documentId: sha256,
          });
          const { upserts } = txDiff(curTxs, next.txs);
          return { upserts, result: next };
        });
        const nextSessions = [...importSessions, result.session];
        setImportSessions(nextSessions);
        await storage.putImportSessions(nextSessions);

        const dates = request.plan.parsed.map((row) => row.date).sort();
        const mime =
          request.format === "generic-xlsx"
            ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            : "text/csv";
        const document: VaultDocument = {
          id: sha256,
          sha256,
          filename: request.filename,
          mime,
          byteSize: request.bytes.byteLength,
          kind: "statement",
          source: "import",
          uploadedAt: asOf,
          periodFrom: dates[0] ?? null,
          periodTo: dates[dates.length - 1] ?? null,
          currency: "EUR",
          accountKey: request.plan.accountKey,
          suggestedAccountKey: null,
          matchConfidence: 1,
          accountLast4: null,
          institutionHint: null,
          accountNameHint: null,
          openingBalanceCents: null,
          closingBalanceCents: null,
          reviewStatus: "linked",
          metadataSources: ["import"],
          txIds: result.importedIds,
          importId: sessionId,
        };
        await storage.putDocumentBytes(sha256, request.bytes);
        const nextDocuments = upsertDocument(documents, document);
        setDocuments(nextDocuments);
        await storage.putDocuments(nextDocuments);
        setImportNotice(importSessionCopy[locale].imported(result.importedIds.length));
      } catch (err) {
        setProblems([
          { kind: "import-failed", detail: err instanceof Error ? err.message : String(err) },
        ]);
      }
    });
  }

  // Revert ONE import: exactly the rows its session recorded. The retained
  // source document stays (it is the evidence) but is no longer linked.
  async function handleRevertImport(sessionId: string) {
    const reverted = await categorizeSaver.current!.enqueue(async () => {
      const out = revertImport({ txs: txsRef.current, sessions: importSessions, sessionId });
      if (out.session == null) return out;
      if (out.removedIds.length > 0) await storage.deleteTxs(out.removedIds);
      const removed = new Set(out.removedIds);
      const drop = (prev: Tx[]) => prev.filter((t) => !removed.has(t.id));
      txsRef.current = drop(txsRef.current);
      setTxs(drop);
      return out;
    });
    if (reverted.session == null) return;
    const nextSessions = importSessions.filter((session) => session.id !== sessionId);
    setImportSessions(nextSessions);
    await storage.putImportSessions(nextSessions);
    if (reverted.documentId != null) {
      const nextDocuments = documents.map((doc) =>
        doc.id === reverted.documentId ? { ...doc, importId: undefined, txIds: [] } : doc,
      );
      setDocuments(nextDocuments);
      await storage.putDocuments(nextDocuments);
    }
    setImportNotice(importSessionCopy[locale].reverted(reverted.removedIds.length));
  }

  // Manually set/override an account's annual interest rate (%) for the
  // Optimisatie tab. Accepts a Dutch comma or dot (and a stray "%"); blank
  // clears the override back to auto (detected/assumed). Same persist pattern.
  async function handleRateCommit(key: string, value: string) {
    const trimmed = value.trim().replace(",", ".").replace("%", "");
    const rate = trimmed === "" ? undefined : Number(trimmed);
    if (rate !== undefined && !Number.isFinite(rate)) return; // ignore garbage
    await accountEditor.edit(key, { interestRate: rate }, { persist: true });
  }

  // Delete an account and every transaction imported with it. Irreversible (no
  // soft-delete), so Rekeningen confirms inline first. Transactions go FIRST:
  // if the second call fails, a leftover account row is visible and simply
  // deletable again, while orphaned transactions belong to nothing and would
  // still count toward the totals.
  async function handleDeleteAccount(key: string) {
    await withBusyOp("delete-account", async () => {
      const ids = txIdsForAccount(txsRef.current, key);
      if (ids.length > 0) await storage.deleteTxs(ids);
      await accountEditor.remove(key);
      const nextTxs = txsRef.current.filter((t) => t.accountKey !== key);
      txsRef.current = nextTxs;
      setTxs(nextTxs);
      // Every tx of that account is gone. A pair pointing at one would link to
      // a row nothing can render, so it is explicitly dropped — and the count
      // is reported on Rekeningen, never swallowed.
      const reconciled = reconcileTransfers(
        transfers,
        new Map<string, string | null>(ids.map((id) => [id, null])),
      );
      if (JSON.stringify(reconciled.pairs) !== JSON.stringify(transfers))
        await saveTransfers(reconciled.pairs);
      setTransferLinksDropped(reconciled.dropped.length > 0 ? reconciled.dropped.length : null);
      // A valuation for a deleted account would be an orphan: drop it in the
      // same pass, and only write when something actually went.
      const droppedValuations = dropAccountValuations(valuations, key);
      if (droppedValuations.dropped > 0) {
        setValuations(droppedValuations.valuations);
        await storage.putValuations(droppedValuations.valuations);
      }
    });
  }

  // Merge a duplicate account into its survivor: one real account that got
  // imported two ways (CSV keys by raw number, MT940/Enable Banking by IBAN).
  // The core merge re-keys the duplicate's transactions and collapses the
  // overlapping range by content, so a period present in both statements is
  // never double-counted. Persist exactly the diff it produced.
  async function handleMergeDuplicates(survivorKey: string, duplicateKey: string) {
    await withBusyOp("merge-accounts", async () => {
      const curTxs = txsRef.current;
      const merged = mergeAccounts([...accountsRef.current], curTxs, survivorKey, duplicateKey);
      const { removedIds, upserts } = txDiff(curTxs, merged.txs);
      if (removedIds.length > 0) await storage.deleteTxs(removedIds);
      if (upserts.length > 0) await storage.putTxs(upserts);
      await accountEditor.upsertMany((current) => {
        const latestMerged = mergeAccounts([...current], curTxs, survivorKey, duplicateKey);
        const survivor = latestMerged.accounts.find((a) => a.key === survivorKey);
        return {
          upsert: survivor ? [survivor] : [],
          removeKeys: [duplicateKey],
        };
      });
      txsRef.current = merged.txs;
      setTxs(merged.txs);
      // The merge re-keys tx ids and collapses overlapping rows. Reconcile the
      // stored pairs against that remap: a surviving pair follows its legs, a
      // pair whose leg was absorbed is dropped and the count is reported.
      const reconciled = reconcileTransfers(transfers, merged.txIdRemap);
      if (JSON.stringify(reconciled.pairs) !== JSON.stringify(transfers))
        await saveTransfers(reconciled.pairs);
      setTransferLinksDropped(reconciled.dropped.length > 0 ? reconciled.dropped.length : null);
      // Re-key the duplicate's valuations to the survivor; a same-day clash
      // keeps the survivor's row and drops the duplicate's, so no orphan or
      // double absolute amount survives the merge.
      const mergedValuations = mergeValuations(valuations, survivorKey, duplicateKey);
      if (mergedValuations.remapped > 0 || mergedValuations.dropped > 0) {
        setValuations(mergedValuations.valuations);
        await storage.putValuations(mergedValuations.valuations);
      }
    });
  }

  // Persist learned facts through the ONE merge rule (upsertFacts): whatever he
  // corrected himself is never overwritten by an agent refresh.
  const factsRef = useRef(facts);
  factsRef.current = facts;
  async function saveFacts(incoming: LearnedFact[]) {
    const next = upsertFacts(factsRef.current, incoming);
    factsRef.current = next;
    setFacts(next);
    await storage.putFacts(next);
  }

  // Ask the travel agent for the current terms of the providers whose terms we
  // don't know yet. Only provider NAMES and a country pair leave the browser —
  // the ranking that needs his balances already happened locally.
  /** Re-ask the server whether it has an AI key. The mount-time check runs once
   *  with empty deps, so a tab opened before the key was configured keeps
   *  reporting "deze server heeft geen AI-sleutel" forever — which is a true
   *  sentence about a stale fact, and indistinguishable from a broken feature.
   *  Re-checking when he actually reaches for AI costs one tiny GET. */
  async function recheckLlm(): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/api/agent/status`);
      if (!res.ok) return llmConfigured;
      const data = (await res.json()) as { configured?: boolean };
      setLlmConfigured(!!data.configured);
      return !!data.configured;
    } catch {
      return llmConfigured; // offline: keep what we knew, do not claim worse
    }
  }

  /** Re-ask the cached endpoint until nothing is pending. Each pass writes what
   *  has landed, so the count moves and he can see it working. Bounded: a lookup
   *  that has not finished in this long is not going to, and a spinner that
   *  never stops says less than an honest "we gave up". */
  const POLL_MS = 15_000;
  const POLL_CEILING_MS = 6 * 60_000;

  function toLearnedTravelFacts(
    terms: Awaited<ReturnType<typeof travelFacts>>["terms"],
  ): LearnedFact[] {
    const today = localDate();
    const learned: LearnedFact[] = [];
    for (const t of terms) {
      const asOfFigure =
        t.checkedAt && /^\d{4}-\d{2}-\d{2}$/.test(t.checkedAt) ? t.checkedAt : today;
      const put = (key: string, value: number | undefined) => {
        if (value === undefined) return;
        learned.push(
          makeFact({
            agent: TRAVEL_AGENT,
            subject: t.provider,
            key,
            value: String(value),
            source: "agent",
            updatedAt: asOfFigure,
            note: t.note,
          }),
        );
      };
      put("fxFeePct", t.fxFeePct);
      put("convertFeePct", t.convertFeePct);
      put("cashbackPct", t.cashbackPct);
      put("pointsPerEuro", t.pointsPerEuro);
      put("topUpFree", t.topUpFree);
    }
    return learned;
  }

  async function pollTravelTerms(
    destination: string,
    providers: string[],
    knownFacts: { subject: string; key: string; value: string }[],
    controller: AbortController,
    pollGen: number,
    vaultGen: number,
  ) {
    const isStale = () =>
      controller.signal.aborted ||
      travelPollGenRef.current !== pollGen ||
      vaultGenerationRef.current !== vaultGen;
    await runTravelTermsPoll({
      signal: controller.signal,
      isStale,
      pollMs: POLL_MS,
      ceilingMs: POLL_CEILING_MS,
      fetchTerms: (signal) =>
        travelFacts(
          {
            homeCountry,
            destination,
            currency: countryCurrency(destination) ?? "",
            providers,
            knownFacts,
          },
          { signal },
        ),
      onTerms: async (terms) => {
        const learned = toLearnedTravelFacts(terms);
        if (learned.length > 0 && !isStale()) await saveFacts(learned);
      },
      onPending: (pending) => {
        setTravelTermsPoll((prev) => {
          const asked = prev.status === "idle" ? providers.length : prev.asked;
          return pending.length === 0 ? { status: "idle" } : { status: "polling", pending, asked };
        });
      },
      onGiveUp: () => {
        setTravelTermsPoll((prev) =>
          prev.status === "polling"
            ? { status: "gave-up", pending: prev.pending, asked: prev.asked }
            : prev,
        );
      },
    });
  }

  async function handleRefreshTravelTerms(destination: string) {
    travelPollAbortRef.current?.abort();
    travelPollGenRef.current += 1;
    const pollGen = travelPollGenRef.current;
    const vaultGen = vaultGenerationRef.current;
    const controller = new AbortController();
    travelPollAbortRef.current = controller;
    const isStale = () =>
      controller.signal.aborted ||
      travelPollGenRef.current !== pollGen ||
      vaultGenerationRef.current !== vaultGen;
    await recheckLlm();
    if (isStale()) return;
    await withBusyOp("travel-terms", async () => {
      try {
        const plan = planTravel({ accounts, txs, rates: rates.rates, facts, destination, asOf });
        const providers = plan.spend.map((o) => o.provider).filter(Boolean);
        if (providers.length === 0) return;
        const knownFacts = facts
          .filter((f) => f.source === "user" && f.agent === TRAVEL_AGENT)
          .map((f) => ({
            subject: f.subject,
            key: f.key === "transferFreeViaIdeal" ? "topUpFree" : f.key,
            value: f.value,
          }));

        const { terms, pending } = await travelFacts(
          {
            homeCountry,
            destination,
            currency: countryCurrency(destination) ?? "",
            providers,
            knownFacts,
          },
          { signal: controller.signal },
        );
        if (isStale()) return;

        const learned = toLearnedTravelFacts(terms);
        if (learned.length > 0) await saveFacts(learned);
        if (isStale()) return;

        if (pending.length > 0) {
          setTravelTermsPoll({ status: "polling", pending, asked: providers.length });
          void pollTravelTerms(destination, providers, knownFacts, controller, pollGen, vaultGen);
        } else {
          setTravelTermsPoll({ status: "idle" });
        }
      } catch (err) {
        if (isStale()) return;
        setProblems([
          {
            kind: "terms-lookup-failed",
            detail: err instanceof Error ? err.message : String(err),
          },
        ]);
      }
    });
  }

  if (tabReset) {
    const t = adminCopy[locale].backup.resetPersonal.otherTab;
    return (
      <main className="mx-auto max-w-xl p-6" data-testid="reset-elsewhere">
        <p role={tabReset === "stalled" ? "alert" : "status"}>
          {tabReset === "stalled" ? t.stalled : t.busy}
        </p>
        {tabReset === "stalled" && (
          <Button variant="primary" onClick={() => window.location.assign("/app")}>
            {t.reload}
          </Button>
        )}
      </main>
    );
  }

  // Until the vault is unlocked/set up/migrated, render only the gate — never
  // the app shell (whose data-reads would throw against a locked/empty vault).
  if (gate !== "ready") {
    return (
      <VaultGate
        gate={gate}
        storage={storage}
        onReady={(fresh) => {
          if (fresh) setFreshVault(true);
          setGate("ready");
        }}
        onRetry={() => setOpenAttempt((n) => n + 1)}
        onSignedOut={() => window.location.assign("/")}
      />
    );
  }

  if (view === "intake") {
    return (
      <CardFileContext.Provider value={openCardFile}>
        {cardFileHost}
        {profileRead === "loading" ? (
          <p role="status">{intakeCopy[locale].loading}</p>
        ) : profileRead === "error" ? (
          <div role="alert">
            <StatusLine tone="problem">{intakeCopy[locale].loadError}</StatusLine>
            <Button onClick={() => void retryProfileRead()}>{intakeCopy[locale].retry}</Button>
          </div>
        ) : (
          <IntakeWizard
            store={profileRead.kind === "ok" ? profileRead.store : null}
            corrupt={profileRead.kind === "corrupt"}
            asOf={asOf}
            onSave={saveProfile}
            rewards={rewards}
            onSaveRewards={saveRewards}
            {...(ebConfigured === null
              ? { bankLink: "pending" as const }
              : ebConfigured
                ? { bankLink: { onRefresh: () => void handleRefreshBank() } }
                : {})}
            round={intakeRound}
            onFinish={() => {
              setIntakeRound(1);
              setView("plan");
            }}
            onExit={() => {
              setIntakeRound(1);
              setView("overview");
            }}
          />
        )}
      </CardFileContext.Provider>
    );
  }

  /* The one input of the plan. "Jouw plan" and Optimalisatie both run `usePlan`
     on exactly this object, so the credit-card verdict is one answer. */
  const planInput: UsePlanInput = {
    store:
      profileRead === "loading" || profileRead === "error" || profileRead.kind !== "ok"
        ? null
        : profileRead.store,
    storage,
    accounts,
    txs: ledgerTxs,
    entityProfiles,
    rules,
    own: ownWithNames,
    rewards,
    facts,
    catalogue: CATALOGUE_ENTRIES,
    rates: rates.rates,
    mode: fxConversionMode,
    fxHistory,
    vatSettings,
    valuations,
    asOf,
  };

  return (
    <CardFileContext.Provider value={openCardFile}>
      {cardFileHost}
      <Shell
        title={shell.topBar.viewTitles[view]}
        onOverlayChange={setOverlayOpen}
        assistant={
          <AssistantPanel
            storage={storage}
            asOf={asOf}
            key={owner.kind === "account" ? owner.id : "device"}
            {...(owner.kind === "account"
              ? {
                  chat: {
                    plan: agentPlan,
                    accountId: owner.id,
                    accounts: scopedAccounts,
                    txs: scopedTxs,
                    flows: scopedScheduledFlows,
                    bills,
                    occurrences: billOccurrences,
                    scope: scope === "business" ? "zakelijk" : "persoonlijk",
                  },
                }
              : {})}
          />
        }
        nav={{
          view,
          modules: navModules(modules, { account: owner.kind === "account" }),
          unread,
          onNavigate: setView,
          onOpenProfile: () => setView("profiel"),
        }}
        sidebar={(onNavigate) => (
          <AccountSidebar
            onNavigate={onNavigate}
            accounts={scopedAccounts}
            activeAccountKey={view === "transactions" ? fAccount : ""}
            onSelectAccount={openAccountTransactions}
            // Import lives in Profiel; Rekeningen's empty state points there too.
            onAddAccount={() => setView("profiel")}
          />
        )}
        actions={
          <TopBarActions
            scope={scope}
            onScopeChange={handleScopeChange}
            onAddWidget={handleAddWidget}
            showAddWidget={view === "overview" && canAddWidget}
          />
        }
      >
        <HomePopups
          view={view}
          blocked={
            problems.length > 0 ||
            (scopedAccounts.length === 0 && accounts.length > 0) ||
            overlayOpen
          }
          store={okProfileStore}
          profileReady={profileRead !== "loading" && profileRead !== "error"}
          asOf={asOf}
          hasTransactions={txs.length > 0}
          accounts={currentScopedAccounts}
          onSave={saveProfile}
          onOpenIntake={() => setView("intake")}
          onOpenRound2={() => {
            setIntakeRound(2);
            setView("intake");
          }}
          onOpenAccounts={() => setView("accounts")}
        />
        <div className={CONTENT_CONTAINER_CLASS}>
          {/* Import moved into the profile, so import/bank-link messages would
          otherwise only be visible on that page. They are the outcome of
          something the user just did (a file import, a bank return), so
          they follow him: the profile's own Import block shows them there,
          this banner shows them anywhere else. */}
          {problems.length > 0 && view !== "profiel" && (
            <StatusLine tone="warning" role="alert" className="shell-problems">
              {problems.map((n) => shell.notice(n)).join(" ")}
            </StatusLine>
          )}

          {/* An entity with no classification counts as Persoonlijk, so on a
          vault where nothing has been classified yet, Zakelijk is empty.
          Empty is a legitimate answer, but an empty app reads as a broken
          one — say which it is, and where to fix it. */}
          {scopedAccounts.length === 0 && accounts.length > 0 && view !== "profiel" && (
            <p className="text-muted shell-problems">
              {shell.emptyScope.before}
              <strong>{shell.scope[scope]}</strong>
              {shell.emptyScope.after}
              <CardLink onClick={() => setView("accounts")}>{shell.emptyScope.linkLabel}</CardLink>.
            </p>
          )}

          {view === "overview" && (
            <Overzicht
              accounts={currentScopedAccounts}
              txs={scopedTxs}
              rules={rules}
              own={own}
              asOf={asOf}
              bufferCents={bufferCents}
              scheduledFlows={scopedScheduledFlows}
              bills={bills}
              billOccurrences={billOccurrences}
              billDecisions={billDecisions}
              /* LETTERLIJK DEZELFDE UITDRUKKING als bij <Belasting> hieronder,
             en dat is de bedoeling: de btw-kaart op het overzicht en het
             scherm Belasting moeten over dezelfde ondernemingen gaan. Wie
             hier iets anders neerzet, laat de twee schermen op dezelfde dag
             een ander bedrag noemen. */
              entities={entityScope ? [entityScope] : entityOptions}
              vatSettings={vatSettings}
              invoices={invoices}
              country={homeCountry}
              fxHistory={fxHistory}
              mode={fxConversionMode}
              onBufferChange={handleBufferChange}
              onCardPaymentAnswer={handleCardPaymentAnswer}
              onNavigate={setView}
              {...(profileRead !== "loading" && profileRead !== "error"
                ? { intake: { store: profileRead.kind === "ok" ? profileRead.store : null } }
                : {})}
              travel={{
                accounts: scopedAccounts,
                txs: scopedTxs,
                rates: rates.rates,
                facts,
                asOf,
                homeCountry,
                homeCountryChosen,
                onNavigate: setView,
                busy,
                aiAvailable: llmConfigured,
                onRefreshTerms: handleRefreshTravelTerms,
                pendingTerms,
                termsAsked,
                termsGaveUp,
                onRecheckAi: () => void recheckLlm(),
                onCorrectFact: (fact) => void saveFacts([fact]),
                fxHistory,
              }}
              onSelectCategory={(c) => {
                // Match exactly what the Per-categorie totals showed: only the
                // category filter (plus any active top-bar entity scope); clear
                // the per-view filters so the list isn't silently over-narrowed.
                setFCategory(c);
                setFEntity("");
                setFAccount("");
                setFSearch("");
                setFFrom("");
                setFTo("");
                setView("transactions");
              }}
            />
          )}

          {view === "transactions" && (
            <Transacties
              accounts={scopedAccounts}
              scopedTxs={scopedTxs}
              rules={rules}
              own={own}
              transfers={transfers}
              suggestions={scopedTransferSuggestions}
              onConfirmTransfer={handleConfirmTransfer}
              onRejectTransfer={handleRejectTransfer}
              fxHistory={fxHistory}
              mode={fxConversionMode}
              entityOptions={entityOptions}
              entityScope={entityScope}
              fEntity={fEntity}
              onFEntityChange={setFEntity}
              fAccount={fAccount}
              onFAccountChange={setFAccount}
              fSearch={fSearch}
              onFSearchChange={setFSearch}
              fFrom={fFrom}
              onFFromChange={setFFrom}
              fTo={fTo}
              onFToChange={setFTo}
              fCategory={fCategory}
              onFCategoryChange={setFCategory}
              configured={llmConfigured}
              onApplyCategories={handleApplyCategories}
              onChooseCategory={handleChooseCategory}
            />
          )}

          {/* DE REGELS STAAN BIJ DE TRANSACTIES, niet in de instellingenkaart.
          Zijn verzoek, en de reden staat in het scherm zelf: een regel is
          een antwoord op een transactie die verkeerd is ingedeeld, dus hij
          hoort op de plek waar je dat ziet gebeuren. In Profiel stond hij
          twee klikken verderop, losgekoppeld van het ding waar hij over
          gaat. */}
          {view === "transactions" && (
            <Regels
              rules={rules}
              txs={txs}
              accounts={accounts}
              own={own}
              busy={busy}
              onSaveRules={saveRules}
            />
          )}

          {view === "accounts" && (
            <Rekeningen
              accounts={scopedAccounts}
              txs={scopedTxs}
              busy={busy}
              transferLinksDropped={transferLinksDropped ?? undefined}
              onEntityChange={handleEntityChange}
              onAccountCommit={handleAccountCommit}
              onAccountFieldChange={handleAccountFieldChange}
              onSaldoCommit={handleSaldoCommit}
              onTypeCommit={handleTypeCommit}
              onDeleteAccount={handleDeleteAccount}
              duplicateGroups={duplicateGroups}
              onMergeDuplicates={handleMergeDuplicates}
              statedCredit={statedOf(profileRead, "statedCards")}
              statedDebit={statedOf(profileRead, "statedDebitCards")}
              onRefreshBank={() => void handleRefreshBank()}
              valuations={scopedValuations}
              asOf={asOf}
              onOpeningCommit={handleOpeningCommit}
              onValuationCommit={handleValuationCommit}
              onValuationRemove={handleValuationRemove}
              onSelectAccount={openAccountTransactions}
              fxConversionMode={fxConversionMode}
              onFxConversionModeChange={handleFxConversionModeChange}
            />
          )}

          {view === "forecast" && (
            <Forecast
              txs={scopedTxs}
              accounts={currentScopedAccounts}
              entityScope={entityScope}
              asOf={asOf}
              bufferCents={bufferCents}
              scheduledFlows={scopedScheduledFlows}
              fxHistory={fxHistory}
              mode={fxConversionMode}
              bills={bills}
              billOccurrences={billOccurrences}
              billDecisions={billDecisions}
            />
          )}

          {view === "optimalisatie" && (
            <OptimalisatieRoute
              planInput={planInput}
              profileLoaded={profileRead !== "loading" && profileRead !== "error"}
              onSaveStatedCard={handleStatedCardCommit}
              onSaveCardFee={handleCardFeeCommit}
              onPickPackage={handlePickPackage}
              txs={scopedTxs}
              entityScope={scope}
              accounts={currentScopedAccounts}
              rules={rules}
              own={own}
              asOf={asOf}
              facts={facts}
              stated={cardAnswersOf(profileRead)}
              onOpenAccounts={() => setView("accounts")}
              onStartIntake={() => setView("intake")}
              onRateCommit={handleRateCommit}
            />
          )}

          {/* Scoped like every other view: standing in Zakelijk and being offered a
          conversion out of a personal account is a leak across the very line
          the switch exists to draw. */}
          {view === "bills" && !isArchivedView("bills") && (
            <Bills
              bills={bills}
              occurrences={billOccurrences}
              accounts={scopedAccounts}
              txs={scopedTxs}
              decisions={billDecisions}
              asOf={asOf}
              busy={busy}
              onSavePlan={saveBillPlan}
            />
          )}

          {view === "valuta" && !isArchivedView("valuta") && <Valuta accounts={scopedAccounts} />}

          {view === "belasting" && !isArchivedView("belasting") && (
            <Belasting
              entities={entityScope ? [entityScope] : entityOptions}
              txs={scopedTxs}
              accounts={scopedAccounts}
              asOf={asOf}
              vatSettings={vatSettings}
              scheduledFlows={scopedScheduledFlows}
              invoices={invoices}
              /* DE VOLLEDIGE LIJSTEN, met opzet en precies hier. De btw-module
             blijft op `scopedTxs`/`scopedAccounts` rekenen; de grensmodule
             kan dat per definitie niet, want die meet wat er TUSSEN de twee
             helften bewoog en zou vanuit één helft de tegenboeking nooit
             zien. Dit is de ene plek in de app waar de
             persoonlijk/zakelijk-schakelaar bewust niet doorwerkt, en de
             reden staat uitgeschreven bij `crossScopeTransfers` in core en
             bij `allAccounts` in Belasting.tsx. */
              allAccounts={accounts}
              allTxs={txs}
              entityProfiles={entityProfiles}
              ownNames={ownNamesForMatching}
              busy={busy}
              onSaveVatSettings={saveVatSettings}
              onSaveScheduledFlows={saveScheduledFlows}
            />
          )}

          {view === "facturen" && !isArchivedView("facturen") && (
            <Facturen
              storage={storage}
              entities={entityOptions}
              ownIbans={ownIbans}
              invoices={invoices}
              txs={txs}
              asOf={asOf}
              busy={busy}
              defaultEntity={entity}
              onSaveInvoices={saveInvoices}
              pending={pendingInvoices}
              onPendingChange={setPendingInvoices}
              notices={pendingNotices}
              onNoticesChange={setPendingNotices}
              onNavigate={setView}
            />
          )}

          {view === "punten" && (
            <Punten
              balances={rewards}
              asOf={asOf}
              busy={busy}
              onSave={saveRewards}
              statedPrograms={
                profileRead !== "loading" && profileRead !== "error" && profileRead.kind === "ok"
                  ? profileRead.store.current.statedPrograms?.value
                  : undefined
              }
            />
          )}

          {view === "koppelingen" && SHOW_INVOICE_FORWARDING && (
            <Koppelingen onNavigate={setView} />
          )}

          {view === "backup" && (
            <Backup
              storage={storage}
              asOf={asOf}
              documentCount={documents.length}
              owner={owner}
              onRestored={handleRestored}
            />
          )}

          {view === "meldingen" && (
            <AgentFeed
              locale={locale}
              onNavigate={setView}
              agentOff={agent.status === "off"}
              onAgentEnabledChange={agent.setEnabled}
              {...(feedStore ? { feedStore } : {})}
            />
          )}

          {view === "plan" && (
            <PlanRoute
              onComputed={setAgentPlan}
              profileRead={profileRead}
              onRetry={() => void retryProfileRead()}
              {...planInput}
              onSaveProfile={saveProfile}
              onSaveRewards={saveRewards}
              onSaveStatedCard={handleStatedCardCommit}
              onSaveCardFee={handleCardFeeCommit}
              onSavePaymentDay={handleCardPaymentDayCommit}
              onNavigate={setView}
            />
          )}

          {view === "about-you" &&
            (profileRead === "loading" ? (
              <p role="status">{intakeCopy[locale].loading}</p>
            ) : profileRead === "error" ? (
              <div role="alert">
                <StatusLine tone="problem">{intakeCopy[locale].loadError}</StatusLine>
                <Button onClick={() => void retryProfileRead()}>{intakeCopy[locale].retry}</Button>
              </div>
            ) : (
              <AboutYou
                store={profileRead.kind === "ok" ? profileRead.store : null}
                corrupt={profileRead.kind === "corrupt"}
                capacity={aboutYouCapacity}
                asOf={asOf}
                onSave={saveProfile}
                onNavigate={setView}
              />
            ))}

          {view === "profiel" && (
            <Profiel
              owner={owner}
              onNavigate={setView}
              planUnlocked={planUnlocked}
              intakeStore={okProfileStore}
              hasTransactions={txs.length > 0}
              entities={entitySummaryRows}
              onClassifyEntity={handleClassifyEntity}
              homeCountry={homeCountry}
              onHomeCountryChange={handleHomeCountryChange}
              homeRegion={homeRegion}
              onHomeRegionChange={handleHomeRegionChange}
              shareNetWorthEnabled={shareNetWorthEnabled}
              onShareNetWorthEnabledChange={handleShareNetWorthEnabledChange}
              shareNetWorthPendingDelete={shareNetWorthPendingDelete}
              ownerName={ownerName}
              onOwnerNameChange={handleOwnerNameChange}
              onLock={handleLock}
              entity={entity}
              onEntityChange={setEntity}
              busy={busy}
              problems={problems}
              onRefreshBank={() => void handleRefreshBank()}
              storage={storage}
              asOf={asOf}
              onRestored={handleRestored}
              documents={documents}
              documentNotice={documentNotice}
              documentErased={documentErased}
              accounts={accounts}
              txs={txs}
              valuations={valuations}
              onDocumentUpload={(file) => void handleDocumentUpload(file)}
              onDocumentLink={(id, key) => void handleDocumentLink(id, key)}
              onDocumentReject={(id) => void handleDocumentReject(id)}
              onDocumentRemove={(id) => void handleDocumentRemove(id)}
              onDocumentEraseAll={() => void handleDocumentEraseAll()}
              importSessions={importSessions}
              importNotice={importNotice}
              onGenericImport={(request) => void handleGenericImport(request)}
              onGenericRevert={(id) => void handleRevertImport(id)}
            />
          )}
        </div>
      </Shell>
    </CardFileContext.Provider>
  );
}
