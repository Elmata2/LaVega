import { expect, test, vi } from "vitest";
import { createWhatsAppClient, WhatsAppSendError, WindowClosedError, WINDOW_MS } from "./client.js";

const ok = () => new Response(JSON.stringify({ messages: [{ id: "wamid.OUT" }] }), { status: 200 });
const setup = () => {
  const fetchImpl = vi.fn<typeof fetch>(async () => ok());
  const client = createWhatsAppClient({ phoneNumberId: "123", accessToken: "tok" }, fetchImpl);
  return { fetchImpl, client };
};
const sent = (f: ReturnType<typeof setup>["fetchImpl"]) =>
  JSON.parse(String(f.mock.calls[0]![1]!.body));

test("sendText with a closed or unknown window throws WindowClosedError and never calls fetch", async () => {
  const { fetchImpl, client } = setup();
  const now = 10 * WINDOW_MS;
  await expect(client.sendText("31600000000", "hi", null, now)).rejects.toBeInstanceOf(
    WindowClosedError,
  );
  await expect(
    client.sendText("31600000000", "hi", now - WINDOW_MS - 1, now),
  ).rejects.toBeInstanceOf(WindowClosedError);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test("sendText inside the window posts the text", async () => {
  const { fetchImpl, client } = setup();
  const now = 10 * WINDOW_MS;
  expect(await client.sendText("31600000000", "hi", now - 1000, now)).toEqual({
    wamid: "wamid.OUT",
  });
  expect(fetchImpl.mock.calls[0]![0]).toContain("/123/messages");
  expect(sent(fetchImpl)).toMatchObject({ to: "31600000000", type: "text", text: { body: "hi" } });
  expect(fetchImpl.mock.calls[0]![1]!.headers).toMatchObject({ authorization: "Bearer tok" });
});

test("sendTemplate posts the template name, language and only the given variables", async () => {
  const { fetchImpl, client } = setup();
  await client.sendTemplate("31600000000", "daily_v1", "nl", ["A", "B"]);
  expect(sent(fetchImpl).template).toEqual({
    name: "daily_v1",
    language: { code: "nl" },
    components: [
      {
        type: "body",
        parameters: [
          { type: "text", text: "A" },
          { type: "text", text: "B" },
        ],
      },
    ],
  });
});

test("sendTemplate with no variables sends no components", async () => {
  const { fetchImpl, client } = setup();
  await client.sendTemplate("31600000000", "daily_v1", "en", []);
  expect(sent(fetchImpl).template.components).toBeUndefined();
});

test("sendButtons posts reply buttons", async () => {
  const { fetchImpl, client } = setup();
  await client.sendButtons("31600000000", "ok?", [{ id: "y", title: "Ja" }]);
  expect(sent(fetchImpl).interactive.action.buttons).toEqual([
    { type: "reply", reply: { id: "y", title: "Ja" } },
  ]);
});

test("markRead sends the read status, with the typing dots only when asked", async () => {
  const { fetchImpl, client } = setup();
  await client.markRead("wamid.in", true);
  expect(sent(fetchImpl)).toEqual({
    messaging_product: "whatsapp",
    status: "read",
    message_id: "wamid.in",
    typing_indicator: { type: "text" },
  });
  fetchImpl.mockClear();
  await client.markRead("wamid.in", false);
  expect(sent(fetchImpl)).toEqual({
    messaging_product: "whatsapp",
    status: "read",
    message_id: "wamid.in",
  });
});

test("a failed send throws an error that carries the status and no body", async () => {
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response("secret detail", { status: 400 }));
  const client = createWhatsAppClient({ phoneNumberId: "1", accessToken: "t" }, fetchImpl);
  const error = await client.sendTemplate("3", "n", "nl", []).catch((e: Error) => e);
  expect((error as Error).message).toBe("WhatsApp send failed with status 400");
});

test("the Meta error code is read from the error body, the body text is not kept", async () => {
  const body = JSON.stringify({ error: { code: 132001, message: "secret detail" } });
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(body, { status: 404 }));
  const client = createWhatsAppClient({ phoneNumberId: "1", accessToken: "t" }, fetchImpl);
  const error = (await client
    .sendTemplate("3", "n", "nl", [])
    .catch((e) => e)) as WhatsAppSendError;
  expect(error.status).toBe(404);
  expect(error.code).toBe(132001);
  expect(error.message).not.toContain("secret");
});

test("a refused token leaves Meta's subcode and the token's fingerprint, never the token", async () => {
  const body = JSON.stringify({ error: { code: 190, error_subcode: 463, message: "expired" } });
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(body, { status: 401 }));
  const client = createWhatsAppClient({ phoneNumberId: "1", accessToken: "EAAsecret" }, fetchImpl);
  const error = (await client
    .sendTemplate("3", "n", "nl", [])
    .catch((e) => e)) as WhatsAppSendError;
  expect(error.subcode).toBe(463);
  /* printf %s EAAsecret | shasum -a 256 | cut -c1-8 */
  expect(error.tokenMark).toBe("6f9c7e56");
  expect(JSON.stringify({ ...error, message: error.message })).not.toContain("EAAsecret");
});

test("no fingerprint when Meta fails for another reason than the token", async () => {
  const body = JSON.stringify({ error: { code: 131030 } });
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(body, { status: 400 }));
  const client = createWhatsAppClient({ phoneNumberId: "1", accessToken: "EAAsecret" }, fetchImpl);
  const error = (await client
    .sendTemplate("3", "n", "nl", [])
    .catch((e) => e)) as WhatsAppSendError;
  expect(error.tokenMark).toBeUndefined();
});

test("the request goes to the pinned Graph version", async () => {
  const { fetchImpl, client } = setup();
  await client.sendTemplate("3", "n", "nl", []);
  expect(fetchImpl.mock.calls[0]![0]).toBe("https://graph.facebook.com/v27.0/123/messages");
});

test.each([
  ["a string code", JSON.stringify({ error: { code: "132001" } }), 404],
  ["an empty body", "", 404],
  ["an HTML 5xx body", "<html><body>Bad gateway</body></html>", 502],
])("%s gives code undefined and the unchanged message", async (_name, body, status) => {
  const fetchImpl = vi.fn<typeof fetch>(async () => new Response(body, { status }));
  const client = createWhatsAppClient({ phoneNumberId: "1", accessToken: "t" }, fetchImpl);
  const error = (await client
    .sendTemplate("3", "n", "nl", [])
    .catch((e) => e)) as WhatsAppSendError;
  expect(error).toBeInstanceOf(WhatsAppSendError);
  expect(error.code).toBeUndefined();
  expect(error.message).toBe(`WhatsApp send failed with status ${status}`);
});

test("only answers have a send time limit: a late daily template must not count as failed", async () => {
  const { fetchImpl, client } = setup();
  const now = 10 * WINDOW_MS;
  await client.sendTemplate("31600000000", "daily_v1", "nl", []);
  await client.sendText("31600000000", "hi", now - 1000, now);
  await client.sendButtons("31600000000", "ok?", [{ id: "y", title: "Ja" }]);
  expect(fetchImpl.mock.calls.map((c) => c[1]!.signal instanceof AbortSignal)).toEqual([
    false,
    true,
    true,
  ]);
});
