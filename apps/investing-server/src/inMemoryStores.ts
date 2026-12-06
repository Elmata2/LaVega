/* The generic shapes behind the in-memory tenant stores.
 *
 * Every in-memory store in this app is one of two things: a per-tenant list of
 * records that is copied in and out, or a per-tenant on/off switch that defaults
 * to off. The copies matter — a caller that mutates what `get` returned, or what
 * it passed to `set`, must never reach inside the store — so the copy lives here
 * once rather than being retyped per store.
 *
 * In-memory is the default for a runtime with no persistence: it answers the
 * same empty state as a real store with nothing saved yet, and a write during
 * one process is visible until that process ends. Hosted runtimes inject the
 * Neon store instead. */

/** A per-tenant list of records, copied on the way in and on the way out. */
export type InMemoryTenantListStore<T> = {
  get(tenantId: string): Promise<T[]>;
  set(selection: { tenantId: string; entries: T[] }): Promise<void>;
};

export function createInMemoryTenantListStore<T extends object>(
  initial: ReadonlyMap<string, T[]> = new Map(),
): InMemoryTenantListStore<T> {
  const byTenant = new Map<string, T[]>(
    [...initial].map(([tenantId, entries]) => [tenantId, entries.map((entry) => ({ ...entry }))]),
  );
  return {
    async get(tenantId) {
      return (byTenant.get(tenantId) ?? []).map((entry) => ({ ...entry }));
    },
    async set(selection) {
      byTenant.set(
        selection.tenantId,
        selection.entries.map((entry) => ({ ...entry })),
      );
    },
  };
}

/** A per-tenant boolean switch, off until the owner turns it on. */
export type InMemoryTenantFlagStore = {
  get(tenantId: string): Promise<boolean>;
  set(tenantId: string, enabled: boolean): Promise<void>;
};

export function createInMemoryTenantFlagStore(): InMemoryTenantFlagStore {
  const settings = new Map<string, boolean>();
  return {
    async get(tenantId) {
      return settings.get(tenantId) ?? false;
    },
    async set(tenantId, enabled) {
      settings.set(tenantId, enabled);
    },
  };
}
