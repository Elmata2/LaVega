import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { BrokerCredentials, BrokerId, CredentialBroker, CredentialStore } from "@lavega/core";
import type { BrokerAccountSnapshot } from "@lavega/adapters";
import type { RuntimeBrokerDataSnapshot } from "./runtimeBrokerData.js";
import {
  decryptJSON,
  deriveKey,
  encryptJSON,
  newSalt,
  PBKDF2_ITERATIONS,
  type PassphraseCipherBlob,
} from "@lavega/adapters";
import { runtimeDataFile } from "./jsonFileStore.js";
import type { AgentRunRecord } from "./fileAgentRunStore.js";

export type ServerVaultStatus = "empty" | "locked" | "unlocked";

// Re-exported so existing importers are untouched; defined in
// runtimeBrokerData.ts so a type-only importer does not have to reach through
// this file's fs imports. See that file for why.
export type { RuntimeBrokerDataSnapshot } from "./runtimeBrokerData.js";

type VaultData = {
  credentials: BrokerCredentials[];
  brokerData?: RuntimeBrokerDataSnapshot;
  agentRun?: AgentRunRecord;
};

export function runtimeCredentialFile(): string {
  return runtimeDataFile("LAVEGA_VAULT_FILE", "credentials.json");
}

/** Encrypted credential store for the Node runtime. IndexedDB only exists in browsers. */
export function createFileCredentialStore(
  filePath = runtimeCredentialFile(),
  fileSystem: Pick<
    typeof import("node:fs/promises"),
    "mkdir" | "readFile" | "rename" | "writeFile"
  > = {
    mkdir,
    readFile,
    rename,
    writeFile,
  },
): CredentialStore & {
  status(): Promise<ServerVaultStatus>;
  setup(passphrase: string): Promise<void>;
  unlock(passphrase: string): Promise<boolean>;
  lock(): void;
  /** Null when the vault holds nothing it can read: empty, or still locked. */
  getBrokerData(): Promise<RuntimeBrokerDataSnapshot | null>;
  putBrokerData(snapshot: RuntimeBrokerDataSnapshot): Promise<void>;
  putBrokerSnapshot(broker: BrokerId, snapshot: BrokerAccountSnapshot): Promise<void>;
  getAgentRun(): Promise<AgentRunRecord | null>;
  startAgentRun(record: AgentRunRecord): Promise<boolean>;
  finishAgentRun(record: AgentRunRecord): Promise<boolean>;
} {
  let key: CryptoKey | null = null;
  let data: VaultData | null = null;
  let writeQueue = Promise.resolve();
  let lockGeneration = 0;

  const readBlob = async (): Promise<PassphraseCipherBlob | null> => {
    try {
      return JSON.parse(await fileSystem.readFile(filePath, "utf8")) as PassphraseCipherBlob;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
  };

  const writeBlob = async (blob: PassphraseCipherBlob): Promise<void> => {
    await fileSystem.mkdir(dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.tmp`;
    await fileSystem.writeFile(temporaryPath, JSON.stringify(blob), {
      encoding: "utf8",
      mode: 0o600,
    });
    await fileSystem.rename(temporaryPath, filePath);
  };

  const queue = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = writeQueue.then(operation, operation);
    writeQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  let salt: Uint8Array | null = null;
  return {
    async status() {
      return queue(async () =>
        (await readBlob()) == null ? "empty" : key == null ? "locked" : "unlocked",
      );
    },
    async setup(passphrase) {
      await queue(async () => {
        if (await readBlob()) throw new Error("credential vault already exists");
        const generation = lockGeneration;
        const nextSalt = newSalt();
        const nextKey = await deriveKey(passphrase, nextSalt, PBKDF2_ITERATIONS);
        const nextData: VaultData = { credentials: [] };
        if (generation !== lockGeneration) throw new Error("credential vault is locked");
        await writeBlob(await encryptJSON(nextKey, nextSalt, PBKDF2_ITERATIONS, nextData));
        if (generation === lockGeneration) {
          salt = nextSalt;
          key = nextKey;
          data = nextData;
        }
      });
    },
    async unlock(passphrase) {
      return queue(async () => {
        const generation = lockGeneration;
        const blob = await readBlob();
        if (!blob) return false;
        const candidateSalt = Uint8Array.from(Buffer.from(blob.salt, "base64"));
        const candidateKey = await deriveKey(passphrase, candidateSalt, blob.iterations);
        try {
          const decrypted = await decryptJSON<VaultData>(candidateKey, blob);
          if (generation !== lockGeneration) return false;
          key = candidateKey;
          salt = candidateSalt;
          data = decrypted;
          return true;
        } catch (error) {
          /* Only WebCrypto auth-tag / decryption failure means wrong passphrase (401).
           * Unreadable or corrupt vault files must reject so the route answers 500. */
          const isAuthFailure =
            error instanceof DOMException &&
            (error.name === "OperationError" || error.name === "DataError");
          if (isAuthFailure) return false;
          throw error;
        }
      });
    },
    lock() {
      lockGeneration++;
      key = null;
      salt = null;
      data = null;
    },
    async getCredentials<T extends CredentialBroker>(tenantId: string, broker: T) {
      return queue(async () => {
        if (data == null && (await readBlob()) != null)
          throw new Error("credential vault is locked");
        const match = data?.credentials.find(
          (item) => item.tenantId === tenantId && item.broker === broker,
        );
        return (match ? structuredClone(match) : null) as Extract<
          BrokerCredentials,
          { broker: T }
        > | null;
      });
    },
    putCredentials(credentials) {
      const credentialValue = structuredClone(credentials);
      return queue(async () => {
        if (!key || !salt || !data) throw new Error("credential vault is locked");
        const generation = lockGeneration;
        const brokerData = structuredClone(data.brokerData ?? {});
        delete brokerData[credentialValue.broker];
        const next: VaultData = {
          ...data,
          credentials: [
            ...data.credentials.filter(
              (item) =>
                item.tenantId !== credentialValue.tenantId ||
                item.broker !== credentialValue.broker,
            ),
            credentialValue,
          ],
          brokerData,
        };
        await writeBlob(await encryptJSON(key, salt, PBKDF2_ITERATIONS, next));
        if (generation === lockGeneration) data = next;
      });
    },
    async getBrokerData() {
      return queue(async () => (data ? structuredClone(data.brokerData ?? {}) : null));
    },
    putBrokerData(snapshot) {
      return queue(async () => {
        if (!key || !salt || !data) throw new Error("credential vault is locked");
        const generation = lockGeneration;
        const next = { ...data, brokerData: structuredClone(snapshot) };
        await writeBlob(await encryptJSON(key, salt, PBKDF2_ITERATIONS, next));
        if (generation === lockGeneration) data = next;
      });
    },
    putBrokerSnapshot(broker, snapshot) {
      return queue(async () => {
        if (!key || !salt || !data) throw new Error("credential vault is locked");
        const generation = lockGeneration;
        const brokerData = structuredClone(data.brokerData ?? {});
        brokerData[broker] = structuredClone(snapshot);
        const next = { ...data, brokerData };
        await writeBlob(await encryptJSON(key, salt, PBKDF2_ITERATIONS, next));
        if (generation === lockGeneration) data = next;
      });
    },
    async getAgentRun() {
      return queue(async () => {
        if (!data) throw new Error("credential vault is locked");
        return structuredClone(data.agentRun ?? null);
      });
    },
    startAgentRun(record) {
      return queue(async () => {
        if (!key || !salt || !data) throw new Error("credential vault is locked");
        const current = data.agentRun;
        if (current && current.startedAt > record.startedAt) return false;
        if (current && current.id === record.id && current.status !== "running") return false;
        const generation = lockGeneration;
        const next = { ...data, agentRun: structuredClone(record) };
        await writeBlob(await encryptJSON(key, salt, PBKDF2_ITERATIONS, next));
        if (generation === lockGeneration) data = next;
        return true;
      });
    },
    finishAgentRun(record) {
      return queue(async () => {
        if (!key || !salt || !data) throw new Error("credential vault is locked");
        if (data.agentRun?.id !== record.id || data.agentRun.status !== "running") return false;
        const generation = lockGeneration;
        const next = { ...data, agentRun: structuredClone(record) };
        await writeBlob(await encryptJSON(key, salt, PBKDF2_ITERATIONS, next));
        if (generation === lockGeneration) data = next;
        return true;
      });
    },
  };
}
