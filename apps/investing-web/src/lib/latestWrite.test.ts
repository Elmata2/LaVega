import { expect, test } from "vitest";
import { createLatestWriter } from "./latestWrite";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("a write made while a PUT is outstanding is sent after it, on top of it", async () => {
  const flights: Array<(ok: boolean) => void> = [];
  const saves: string[][] = [];
  const writer = createLatestWriter<string[]>((value) => {
    saves.push(value);
    return new Promise<boolean>((resolve) => flights.push(resolve));
  });

  const first = writer.write(["a"]);
  const second = writer.write(["a", "b"]);
  /* Never two PUTs at once: the endpoints replace a whole document. */
  expect(saves).toEqual([["a"]]);

  flights[0]!(true);
  await flush();
  expect(saves).toEqual([["a"], ["a", "b"]]);

  flights[1]!(true);
  await expect(first).resolves.toBe(true);
  await expect(second).resolves.toBe(true);
  expect(writer.confirmed()).toEqual(["a", "b"]);
});

test("a burst of writes coalesces into the newest document instead of a PUT each", async () => {
  const saves: string[][] = [];
  const flights: Array<(ok: boolean) => void> = [];
  const writer = createLatestWriter<string[]>((value) => {
    saves.push(value);
    return new Promise<boolean>((resolve) => flights.push(resolve));
  });

  writer.write(["a"]);
  writer.write(["a", "b"]);
  writer.write(["a", "b", "c"]);
  expect(saves).toEqual([["a"]]);

  flights[0]!(true);
  await flush();
  expect(saves).toEqual([["a"], ["a", "b", "c"]]);

  flights[1]!(true);
  await flush();
  expect(writer.confirmed()).toEqual(["a", "b", "c"]);
  expect(saves).toHaveLength(2);
});

test("a refused save is dropped so the next edit builds on what the server holds", async () => {
  const answers = [false, true];
  const writer = createLatestWriter<string[]>(
    () => Promise.resolve(answers.shift() ?? true),
    ["loaded"],
  );
  await expect(writer.write(["loaded", "a"])).resolves.toBe(false);
  expect(writer.confirmed()).toEqual(["loaded"]);

  await expect(writer.write(["loaded", "c"])).resolves.toBe(true);
  expect(writer.confirmed()).toEqual(["loaded", "c"]);
});

test("seeding after a load keeps an edit that was already recorded", async () => {
  const writer = createLatestWriter<string[]>(
    (value) => Promise.resolve(value.includes("saved")),
    undefined,
  );
  writer.write(["saved"]);
  /* The GET answering late must not replace the document the reader already
   * changed. */
  writer.seed(["server"]);
  expect(writer.confirmed()).toBeNull();
  await flush();
  expect(writer.confirmed()).toEqual(["saved"]);
});
