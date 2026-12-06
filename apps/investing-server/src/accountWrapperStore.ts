import type { AccountWrapperEntry, AccountWrapperStore } from "@lavega/core";
import { createInMemoryTenantListStore } from "./inMemoryStores.js";

/** Per-tenant account tax-treatment labels (plan §3 WS4.4, #296).
 *
 *  In-memory is the default for a runtime with no persistence: it answers the
 *  same empty map as a real store with nothing saved yet, and a PUT during one
 *  process is visible until that process ends. Hosted runtimes inject the Neon
 *  store instead. */
export function createInMemoryAccountWrapperStore(
  initial: ReadonlyMap<string, AccountWrapperEntry[]> = new Map(),
): AccountWrapperStore {
  /* Structurally an `AccountWrapperStore`: the generic copies each entry, so this
   * store and the disposal-label one cannot drift in how they copy. */
  return createInMemoryTenantListStore(initial);
}
