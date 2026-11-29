import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("../archive");
  vi.resetModules();
});

const texts = async () => {
  const { optimiseCopy } = await import("./optimise.js");
  return (["nl", "en"] as const).flatMap((l) => {
    const e = optimiseCopy[l].grens.emptyStates;
    return [
      ...e.geenZakelijkeEntiteit({ unclassified: [], personal: [] }),
      ...e.geenPersoonlijkeEntiteit({ business: ["Acme BV"] }),
    ];
  });
};

test("while the entity classifier is hidden, no Grens text points to it", async () => {
  for (const t of await texts())
    expect(t).not.toMatch(/Persoonlijk of zakelijk|Personal or business/);
});

test("when the classifier is shown, the Grens texts point to it again", async () => {
  vi.resetModules();
  vi.doMock("../archive", async (orig) => ({
    ...(await orig<typeof import("../archive")>()),
    SHOW_ENTITY_CLASSIFIER: true,
  }));
  const all = (await texts()).join("\n");
  expect(all).toMatch(/Persoonlijk of zakelijk/);
  expect(all).toMatch(/Personal or business/);
});
