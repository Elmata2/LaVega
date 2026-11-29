// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Account } from "@lavega/core";
import { formatEuro } from "../../format.js";
import KaartenBlock, { bankLogo, ibanTail } from "./KaartenBlock";
import { BANK_LOGOS } from "../../assets/bank-logos.generated";
import { accounts } from "./fixtures";

// React 18 only treats act() as real when this flag is set; without it the
// mount below logs "the current testing environment is not configured".
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const amex: Account = {
  key: "amex-2026.csv",
  iban: "",
  name: "Amex Platinum",
  bank: "American Express",
  entity: "",
  currency: "EUR",
  balance: null,
};

test("the new asset/liability kinds are named on the card, not rendered blank", () => {
  const kinds: Account[] = [
    {
      key: "L",
      iban: "",
      name: "Hypotheek",
      bank: "ING",
      entity: "Prive",
      currency: "EUR",
      balance: -180000,
      type: "Lening",
    },
    {
      key: "W",
      iban: "",
      name: "Woning",
      bank: "",
      entity: "Prive",
      currency: "EUR",
      balance: null,
      type: "Woning",
    },
    {
      key: "V",
      iban: "",
      name: "Auto",
      bank: "",
      entity: "Prive",
      currency: "EUR",
      balance: 18000,
      type: "Voertuig",
    },
  ];
  const html = renderToStaticMarkup(<KaartenBlock accounts={kinds} onNavigate={() => {}} />);
  expect(html).toContain("Lening");
  expect(html).toContain("Woning");
  expect(html).toContain("Voertuig");
});

test("KaartenBlock never renders a card number it does not have", () => {
  const html = renderToStaticMarkup(<KaartenBlock accounts={accounts} onNavigate={() => {}} />);
  // No sixteen-digit PAN, and no four-group filler.
  expect(html).not.toMatch(/\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4}/);
});

test("KaartenBlock states what is missing instead of filling it in", () => {
  const html = renderToStaticMarkup(<KaartenBlock accounts={[amex]} onNavigate={() => {}} />);
  // A file-imported Amex has no IBAN, no entity and no saldo yet.
  expect(html).not.toContain("IBAN");
  expect(html).toContain("geen entiteit ingesteld");
  expect(html).toContain("onbekend");
  expect(html).not.toContain(formatEuro(0));
  // And it is recognised as a card, so it sorts to the front of the strip.
  expect(html).toContain("Creditcard");
});

test("a credit card shows no IBAN line, even when an IBAN is known; a file import without IBAN shows none; a bank account keeps its tail", () => {
  const trading212 = { ...amex, key: "t212", bank: "Trading 212", name: "Trading 212 card" };
  const cardWithIban = { ...amex, key: "c2", iban: "NL91ABNA0417164300" };
  const bank = {
    ...amex,
    key: "b1",
    bank: "ING",
    name: "Betaalrekening",
    iban: "NL91ABNA0417164300",
    type: "Betaalrekening",
  };
  const cards = renderToStaticMarkup(
    <KaartenBlock accounts={[amex, trading212, cardWithIban]} onNavigate={() => {}} />,
  );
  expect(cards).not.toContain("IBAN");
  expect(cards).not.toContain("4300");
  expect(cards).not.toContain("••••");
  const bankHtml = renderToStaticMarkup(<KaartenBlock accounts={[bank]} onNavigate={() => {}} />);
  expect(bankHtml).toContain("4300");
});

test("ibanTail returns the real last four, or null", () => {
  expect(ibanTail("NL91ABNA0417164300")).toBe("4300");
  expect(ibanTail("NL91 ABNA 0417 1643 00")).toBe("4300");
  expect(ibanTail("")).toBeNull();
  expect(ibanTail("NL9")).toBeNull();
});

/* --- Het banklogo (review 3, item 12) ------------------------------------ */

test("het logo op de kaart komt uit de bundel — er wordt niets opgehaald", () => {
  const html = renderToStaticMarkup(<KaartenBlock accounts={accounts} onNavigate={() => {}} />);
  // Wél een plaatje...
  expect(html).toContain('src="data:image/');
  // ...maar geen enkel verzoek naar buiten. Een logo-request zou die server
  // vertellen bij welke bank hij bankiert; dat is precies wat hier niet mag.
  expect(html).not.toMatch(/src="(https?:)?\/\//);
});

test("een bank zonder eigen logo krijgt er geen van een andere bank", () => {
  const vreemd: Account = { ...amex, bank: "Bank Van Nergens", key: "X1" };
  const html = renderToStaticMarkup(<KaartenBlock accounts={[vreemd]} onNavigate={() => {}} />);
  expect(html).not.toContain("<img");
  // De naam blijft staan — dat is de terugval, geen placeholder.
  expect(html).toContain("Bank Van Nergens");
});

test("bankLogo matcht de bank, en weigert te gokken", () => {
  expect(bankLogo("ING")?.slug).toBe("ing");
  // Zoals Enable Banking en de parsers hem kunnen aanleveren.
  expect(bankLogo("ING Bank N.V.")?.slug).toBe("ing");
  expect(bankLogo("Coöperatieve Rabobank U.A.")?.slug).toBe("rabobank");
  expect(bankLogo("american express")?.slug).toBe("americanexpress");
  // Onbekend is onbekend: geen half-gelijkende naam, geen default.
  expect(bankLogo("Rabo")).toBeNull();
  expect(bankLogo("Bank Van Nergens")).toBeNull();
  expect(bankLogo("")).toBeNull();
});

test("elk gebundeld logo is een data-URI en de bundel blijft klein", () => {
  expect(BANK_LOGOS.length).toBeGreaterThan(5);
  for (const logo of BANK_LOGOS) {
    expect(logo.dataUri.startsWith("data:image/")).toBe(true);
    expect(logo.sourceUrl).toMatch(/^https:\/\//);
    expect(logo.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Een favicon per uitgever, geen og:image-poster: houd het per stuk klein.
    expect(logo.bytes).toBeLessThanOrEqual(24_000);
  }
  const totaal = BANK_LOGOS.reduce((n, l) => n + l.dataUri.length, 0);
  expect(totaal).toBeLessThan(250_000);
});

/* --- Kaarten uit de wizard die nog niet gekoppeld zijn ------------------- */

import { act } from "react";
import { createRoot } from "react-dom/client";

function mountKaarten(el: React.ReactElement) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(el));
  return {
    host,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

test("een in de wizard genoemde kaart staat er als 'nog niet gekoppeld', en Koppelen opent Rekeningen", () => {
  const seen: string[] = [];
  const m = mountKaarten(
    <KaartenBlock
      accounts={[]}
      statedCredit={["american-express-gold-card"]}
      statedDebit={[]}
      onNavigate={(v) => seen.push(v)}
    />,
  );
  const card = m.host.querySelector<HTMLElement>('article[aria-label$="nog niet gekoppeld"]');
  expect(card).not.toBeNull();
  expect(card!.getAttribute("aria-label")).toBe("American Express Gold Card, nog niet gekoppeld");
  expect(card!.textContent).toContain("Nog niet gekoppeld");
  // Geen saldo en geen IBAN: die heeft LaVega niet.
  expect(card!.textContent).not.toContain("geen IBAN bekend");
  expect(card!.textContent).not.toContain("Saldo");
  // American Express has no bank link: no dead-end Koppelen, only the file route.
  const labels = [...card!.querySelectorAll("button")].map((b) => b.textContent);
  expect(labels).toEqual(["Bestand uploaden"]);
  act(() => {
    card!.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  // No dialog provided in this mount: it falls back to Rekeningen.
  expect(seen).toEqual(["accounts"]);
  m.unmount();
});

test("een kaart met een bankkoppeling houdt Koppelen", () => {
  const m = mountKaarten(
    <KaartenBlock
      accounts={[]}
      statedCredit={["ing-creditcard"]}
      statedDebit={[]}
      onNavigate={() => {}}
    />,
  );
  const card = m.host.querySelector<HTMLElement>('article[aria-label$="nog niet gekoppeld"]')!;
  expect([...card.querySelectorAll("button")].map((b) => b.textContent)).toContain("Koppelen");
  m.unmount();
});

test("de lege tekst verdwijnt als er alleen placeholders zijn, en blijft zonder beide", () => {
  const only = renderToStaticMarkup(
    <KaartenBlock accounts={[]} statedCredit={["other"]} statedDebit={[]} onNavigate={() => {}} />,
  );
  expect(only).not.toContain("Nog geen rekeningen gekoppeld");
  expect(only).toContain("Een andere kaart");
  const none = renderToStaticMarkup(
    <KaartenBlock accounts={[]} statedCredit={[]} statedDebit={[]} onNavigate={() => {}} />,
  );
  expect(none).toContain("Nog geen rekeningen gekoppeld");
});

test("een placeholder komt na de echte kaarten, in dezelfde strip", () => {
  const html = renderToStaticMarkup(
    <KaartenBlock
      accounts={[amex]}
      statedCredit={["ics-creditcard"]}
      statedDebit={[]}
      onNavigate={() => {}}
    />,
  );
  expect(html.indexOf("American Express")).toBeGreaterThan(-1);
  expect(html.indexOf("American Express")).toBeLessThan(html.indexOf("nog niet gekoppeld"));
});

test("een Knab-betaalpas als placeholder krijgt het banklabel, en het logo als Knab er een heeft", () => {
  const html = renderToStaticMarkup(
    <KaartenBlock
      accounts={[]}
      statedCredit={[]}
      statedDebit={["knab-betaalpas"]}
      onNavigate={() => {}}
    />,
  );
  expect(html).toContain("nog niet gekoppeld");
  expect(html.includes("<img")).toBe(bankLogo("Knab") !== null);
});

test("bank logos carry the bank-logo class", () => {
  const html = renderToStaticMarkup(<KaartenBlock accounts={accounts} onNavigate={() => {}} />);
  const imgs = [...html.matchAll(/<img[^>]*>/g)].map((m) => m[0]);
  expect(imgs.length).toBeGreaterThan(0);
  for (const img of imgs) expect(img).toContain('class="bank-logo"');
  const placeholder = renderToStaticMarkup(
    <KaartenBlock
      accounts={[]}
      statedCredit={[]}
      statedDebit={["knab-betaalpas"]}
      onNavigate={() => {}}
    />,
  );
  for (const m of placeholder.matchAll(/<img[^>]*>/g)) expect(m[0]).toContain('class="bank-logo"');
});
