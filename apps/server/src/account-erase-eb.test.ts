import { beforeEach, expect, test, vi } from "vitest";

const { ebMock, order, listSessions } = vi.hoisted(() => ({
  ebMock: vi.fn(),
  order: [] as string[],
  listSessions: vi.fn(),
}));

vi.mock("@lavega/database", async () => {
  const actual = await vi.importActual<typeof import("@lavega/database")>("@lavega/database");
  return {
    ...actual,
    credentialsArePerTenant: () => true,
    requireRuntimeDatabase: () => ({}),
    createEbFlowRepository: () => ({
      listSessions: async (...args: unknown[]) => {
        order.push("list");
        return listSessions(...args);
      },
    }),
    eraseUserData: vi.fn(async () => {
      order.push("erase");
      return { tables: [] };
    }),
    erasePersonalData: vi.fn(async () => {
      order.push("reset");
      return { tables: [] };
    }),
  };
});
vi.mock("./config.js", async () => {
  const actual = await vi.importActual<typeof import("./config.js")>("./config.js");
  return {
    ...actual,
    loadConfig: () => ({
      configured: true,
      applicationId: "app",
      privateKey: "k",
      privateKeyFile: null,
      redirectUrl: "x",
      keySource: "env",
      keyShape: { kind: "pem", length: 1 },
    }),
  };
});
vi.mock("./eb-client.js", async () => {
  const actual = await vi.importActual<typeof import("./eb-client.js")>("./eb-client.js");
  return { ...actual, eb: ebMock };
});

const { accountRouteDependencies } = await import("./account-routes.js");

const live = (id: string) => ({
  sessionId: id,
  payload: {
    accounts: [],
    aspsp: "ING",
    validUntil: new Date(Date.now() + 86_400_000).toISOString(),
  },
  createdAt: new Date().toISOString(),
});

beforeEach(() => {
  order.length = 0;
  ebMock.mockReset();
  listSessions.mockReset();
  listSessions.mockResolvedValue([live("s1"), live("s2")]);
  ebMock.mockImplementation(async () => {
    order.push("delete");
    return {};
  });
});

for (const kind of ["erase", "resetPersonal"] as const) {
  test(`${kind}: sessions are listed first, rows erased, then ended at Enable Banking with a short timeout`, async () => {
    const deps = accountRouteDependencies()!;
    await deps[kind]("user-1");
    expect(order[0]).toBe("list");
    expect(order[1]).toBe(kind === "erase" ? "erase" : "reset");
    expect(order.slice(2)).toEqual(["delete", "delete"]);
    expect(ebMock.mock.calls.map((c) => [c[1], c[2], c[5]])).toEqual([
      ["DELETE", "/sessions/s1", { timeoutMs: 3000 }],
      ["DELETE", "/sessions/s2", { timeoutMs: 3000 }],
    ]);
  });

  test(`${kind}: still succeeds when Enable Banking fails`, async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    ebMock.mockRejectedValue(Object.assign(new Error("down"), { status: 503 }));
    const report = await accountRouteDependencies()![kind]("user-1");
    expect(report).toEqual({ tables: [] });
    warn.mockRestore();
  });

  test(`${kind}: still succeeds when listing the sessions fails`, async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    listSessions.mockRejectedValue(new Error("db"));
    await expect(accountRouteDependencies()![kind]("user-1")).resolves.toEqual({ tables: [] });
    expect(ebMock).not.toHaveBeenCalled();
    warn.mockRestore();
  });
}
