import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

const cores = availableParallelism();
// Under `turbo run test` or CI, sibling packages run their own Vitest pools in
// parallel; avoid pre-spawning/oversubscribing threads so we never starve them.
const sharedRunner = Boolean(process.env.TURBO_HASH || process.env.CI);

const sharedMax = Math.max(2, Math.floor(cores / 2));

export default defineConfig({
  test: {
    pool: "threads",
    poolOptions: {
      threads: sharedRunner
        ? {
            minThreads: 1,
            maxThreads: sharedMax,
          }
        : {
            minThreads: cores,
            maxThreads: Math.min(12, Math.max(cores, Math.ceil(cores * 1.5))),
          },
    },
    // Same rationale as apps/investing-server/vitest.config.ts: under full
    // turbo parallelism, the 5s default kills tests that pass in 1–3s when quiet.
    testTimeout: 30_000,
  },
});
