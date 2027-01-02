import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CONSENT_TEXT_EN, CONSENT_TEXT_NL } from "./instinctConsent.js";
import { privacyHtml, termsHtml } from "./legal.js";

/* legal.ts says of itself: "Content reflects how LaVega actually works. Keep
 * this truthful." It stopped being true on 2026-08-03, when the AI features,
 * the invoice mail pipeline and the waitlist shipped without the policy moving.
 * These tests are the thing that was missing — they fail when a processor is in
 * the code but not in the policy. */

test("every third party the code sends data to is named in the policy", () => {
  // Railway was here until 2026-09-01, when hosting moved to Vercel and the
  // database to Neon. A processor leaving the stack has to leave the policy too,
  // or it names a company that no longer holds anything.
  for (const processor of [
    "Enable Banking",
    "Mistral",
    "Cloudflare",
    "n8n",
    "Resend",
    "Vercel",
    "Neon",
    "Sentry",
    "Frankfurter",
    "Meta",
    "OpenRouter",
    "TypeSafe",
    "PostHog",
  ]) {
    expect(privacyHtml, `policy does not name ${processor}`).toContain(processor);
  }
});

test("the policy no longer claims financial data is NEVER sent to a LaVega server", () => {
  // Transaction descriptions, invoice PDFs and chat context do pass through the
  // server on their way to Mistral. Redacted and opt-in, but not "never".
  expect(privacyHtml).not.toMatch(/nooit<\/strong> naar servers van LaVega/);
});

test("the policy says the AI features are opt-in, which is what the code enforces", () => {
  expect(privacyHtml.toLowerCase()).toContain("opt-in");
});

test("the policy names where the AI processor handles the data, which is the AVG-relevant fact", () => {
  expect(privacyHtml).toMatch(/binnen de EU/i);
});

test("the policy and terms say a forgotten password no longer loses the data", () => {
  // docs/adr/0009: the vault key belongs to the account, so "password lost =
  // data lost" and "the key never leaves your device" became false.
  expect(termsHtml).not.toContain("Wachtwoord kwijt = gegevens kwijt");
  expect(termsHtml).toContain("Wachtwoord vergeten");
  expect(privacyHtml).not.toContain("sleutel alleen op je apparaat");
  expect(privacyHtml).toContain("technisch zouden kunnen openen");
});

test("the policy does not claim the server stores nothing, now that Neon does", () => {
  // It said "De LaVega-server bewaart je administratie niet" while a vault
  // backup, broker credentials and preferences sat in Neon. That is the same
  // failure as the one above: the architecture moved and the policy did not.
  expect(privacyHtml).not.toContain("bewaart je administratie niet");
  expect(privacyHtml).toContain("Wat er wél op de server staat");
});

test("the policy does not claim a vault we cannot read", () => {
  // Both the personal vault key and the broker vault are sealed with OUR key
  // (docs/adr/0009). Claiming otherwise would be false.
  expect(privacyHtml).not.toMatch(/die wij niet kunnen lezen/);
  expect(privacyHtml).toMatch(/die wij wél kunnen lezen/);
});

test("the policy tells the user how to erase what is on the server", () => {
  // Wiping browser storage no longer removes everything, so the policy has to
  // say what survives it and what removes that.
  expect(privacyHtml).not.toContain("het wissen van de browseropslag verwijdert alles definitief");
  // The label is the UI name; the old gloss "het verwijderen van je gegevens op de server" was circular next to it.
  expect(privacyHtml).toContain("Servergegevens verwijderen");
  expect(privacyHtml).toContain("Autoriteit Persoonsgegevens");
});

test("the policy names Resend for account mail and no longer names the retired waitlist processor", () => {
  expect(privacyHtml).toContain("Resend");
  expect(privacyHtml).not.toContain("Apps Script");
  expect(privacyHtml).not.toMatch(/wachtlijst/i);
});

test("the policy carries the daily message consent blocks verbatim, and says what is read and kept", () => {
  for (const { heading, items } of [...CONSENT_TEXT_NL, ...CONSENT_TEXT_EN]) {
    expect(privacyHtml).toContain(`<h3>${heading}</h3>`);
    for (const item of items) expect(privacyHtml).toContain(`<li>${item}</li>`);
  }
  expect(privacyHtml).toMatch(
    /leest de server elke ochtend \([^<]*transacties en saldi van de laatste 90 dagen/,
  );
  expect(privacyHtml).toMatch(/Meldingen bewaren we 90 dagen/);
  expect(privacyHtml).toContain("Dagelijkse melding");
  expect(privacyHtml).toMatch(/Zet je de melding uit, dan verwijderen we in één keer/);
});

test("the policy covers the WhatsApp link: Meta, the sealed number, 90 days, 15 minute codes, and Mistral for answers (F2)", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toMatch(/Meta/);
  expect(text).toMatch(/WhatsApp Business/);
  expect(text).toMatch(/telefoonnummer[^.]*versleuteld/i);
  expect(text).toMatch(/hash/i);
  expect(text).toMatch(/90 dagen/);
  expect(text).toMatch(/15 minuten/);
  expect(text).toMatch(/per bericht of in één keer/);
  expect(text).toMatch(/vragen[^.]*WhatsApp[^.]*Mistral/i);
  expect(text).toMatch(/aparte toestemming/i);
  // The Mistral table row and the "Uitzetten" bullet name WhatsApp too.
  expect(privacyHtml).toMatch(/<strong>Mistral<\/strong>[\s\S]*?WhatsApp[\s\S]*?<\/tr>/);
  expect(privacyHtml).toMatch(/<strong>Uitzetten\.<\/strong>[^<]*WhatsApp/);
  expect(text).toMatch(/WhatsApp[^.]*in English|In English[\s\S]*WhatsApp/);
});

test("the policy states when the server reads: one daily morning run for everyone, retry next day, WhatsApp questions, memory only", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).not.toMatch(/elke nacht|each night|every night/i);
  expect(text).not.toContain("standaard 08:00");
  expect(text).not.toContain("kijkt elk uur");
  expect(text).not.toContain("tot 2 uur na dat tijdstip");
  expect(text).not.toContain("up to 2 hours after that time");
  expect(text).toContain("tussen 08:00 en 10:00 Nederlandse tijd");
  expect(text).toContain("between 08:00 and 10:00 Dutch time");
  expect(text).toContain("elke gebruiker die dit aanzette");
  expect(text).toContain("de volgende dag");
  expect(text).toContain("the next day");
  expect(text).toContain("rond het middaguur (tussen 12:00 en 14:00)");
  expect(text).toContain("late in the afternoon (between 17:00 and 19:00)");
  expect(text).toContain("ouder dan 4 uur");
  expect(text).toContain("older than 4 hours");
  expect(text).toContain("alleen in het werkgeheugen tijdens die ene run of dat ene antwoord");
  // The old cap of three reads for questions, and the single daily read, are gone.
  expect(text).not.toMatch(/3 keer per dag|at most 3 times a day|één keer per dag|once a day/);
});

test("the policy states the stored copy, retention, reminder, filter limits and the push text (nl and en)", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const needle of [
    "de teksten van je categorieregels (woorden die jij zelf typte, vaak namen van winkels)",
    "de naam van een betere kaart met het jaarlijkse voordeel",
    "de kopie van je regels en deadlines op onze server",
    "zeven dagen voordat je bankkoppeling verloopt",
    "burgerservicenummers die de elfproef doorstaan",
    "Andere persoonlijke tekst die je zelf typt herkennen we niet",
    "een korte lijst van wat we je al meldden, versleuteld",
    "tot je de melding uitzet, het nummer ontkoppelt of je account verwijdert",
    "Je vragen via WhatsApp bewaren we zoals je ze typte",
    "een generieke tekst zonder namen of bedragen",
    "het dagelijkse WhatsApp-bericht krijgen een generieke tekst zonder namen of bedragen",
    "de e-mail bevat de volledige tekst",
    "text of the rules you typed",
    "the name of a better card with the yearly gain",
    "the copy of your rules and deadlines on our server",
    "seven days before your bank link expires",
    "social security numbers that pass the 11-proof",
    "Other personal text you type is not recognised",
    "a generic text without names or amounts",
    "Push notifications and the daily WhatsApp message carry a generic text without names or amounts",
    "the e-mail carries the full text",
  ])
    expect(text, needle).toContain(needle);
});

/* The consent card is short, so what it leaves out has to be here. */
test("the policy holds what the short consent blocks leave out (nl and en)", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const needle of [
    "om zakelijk en privégeld uit elkaar te houden",
    "in LaVega, per e-mail, via WhatsApp of als pushmelding",
    "de inhoud lees je in LaVega of in je e-mail",
    "Ze gaan met je vragen mee naar Mistral.",
    "Je kunt de dagelijkse melding op elk moment uitzetten.",
    "Je bankkoppeling blijft staan.",
    "en dat LaVega onthoudt wat je daar over jezelf vertelt",
    "through the channels you choose: in LaVega, by e-mail, via WhatsApp or as a push notification",
    "They go to Mistral with your questions.",
    "You can turn the daily message off at any time.",
    "Your bank link stays.",
  ])
    expect(text, needle).toContain(needle);
});

test("Mistral writes the WhatsApp answer and our code checks every amount", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain("Mistral schrijft het antwoord");
  expect(text).toContain("controleert elk bedrag");
  expect(text).toContain("Mistral writes the answer");
  expect(text).toContain("checks every amount");
  // The old selection path is gone, so nothing may describe it.
  expect(text).not.toMatch(/welke berekening past|which calculation fits/);
  expect(text).not.toMatch(/vaste lijst|fixed list of category|from a fixed list/);
  expect(text).not.toMatch(/schrijft zelf niets|writes nothing that is sent/);
});

test("the policy names the sealed bank copy, its limits and the business codes (nl and en)", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  // The earlier promise that nothing is kept is no longer true and may not come back.
  expect(text).not.toMatch(/The server does not store the transactions or balances\./);
  expect(text).not.toContain("Ze komen niet in de database");
  for (const needle of [
    "De server bewaart ze niet, met één uitzondering: gebruik je vragen via WhatsApp, dan bewaart hij de laatste lezing versleuteld, hoogstens 24 uur",
    "Wat de server van die lezing bewaart.",
    "Only for those WhatsApp users the server keeps the last read per bank",
    "encrypted with our server key, for at most 24 hours",
    "Kopie van je laatste banklezing (alleen met vragen via WhatsApp): hoogstens 24 uur.",
    "nooit meer dan vier keer per dag",
    "never more than four reads a day without you being there",
    "onleesbaar gemaakte codes van je zakelijke rekeningen",
    "scrambled codes of your business accounts",
    "door waarden te proberen terug te vinden",
    "can be found again by trying values",
    "hoogstens de laatste 8 uit de afgelopen 24 uur",
  ])
    expect(text, needle).toContain(needle);
});

test("the policy names the purpose, storage period and deletion of memories (nl and en)", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const needle of [
    "Doel: de antwoorden via WhatsApp op jou afstemmen.",
    "Purpose: to fit the WhatsApp answers to you.",
    "tot je ze wist, de dagelijkse melding uitzet of je gegevens op de server verwijdert",
    "until you delete them, turn the daily message off or delete your data on the server",
    "Wissen kan per herinnering of alles tegelijk in Meldingen, of met 'vergeet ...' op WhatsApp.",
    "Wissen verwijdert de herinnering zelf. De berichten waarin je het zei, blijven hoogstens 90 dagen in het gesprek staan. Recente berichten (hoogstens 24 uur terug) kunnen nog met een nieuwe vraag naar Mistral gaan.",
    "LaVega weigert te onthouden: 3 of meer cijfers (ook met spaties of tekens ertussen), bedragen en valuta, getallen vanaf honderd in woorden, rekeningnummers, telefoonnummers en e-mailadressen.",
    "Deleting removes the memory itself. The messages in which you said it stay in the conversation for at most 90 days. Recent messages (at most 24 hours back) can still go to Mistral with a new question.",
    "LaVega refuses to save 3 or more digits (also with spaces or symbols between them), amounts and currencies, numbers from one hundred written as words, account numbers, phone numbers and e-mail addresses.",
    "You can delete one memory or all of them in Alerts, or with 'forget ...' on WhatsApp.",
    "WhatsApp ontkoppelen wist ze niet",
    "unlinking WhatsApp does not delete them",
    "maar dat is niet gegarandeerd",
    "but that is not guaranteed",
    "en wat LaVega van je onthoudt",
  ])
    expect(text, needle).toContain(needle);
});

test("the policy says the messages themselves are stored and can name a payee, amount and date", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain("De meldingen en antwoorden zelf bewaren we wel");
  expect(text).toContain(
    "een naam van een tegenpartij, een bedrag en een datum uit je eigen gegevens",
  );
  expect(text).toContain("versleuteld met onze serversleutel (90 dagen;");
  expect(text).toContain("per melding of per gesprek wissen");
  expect(text).toContain("can name a payee, an amount and a date taken from your own data");
  expect(text).not.toContain("Een melding noemt alleen jouw eigen cijfers");
  expect(text).toContain("blijven staan in die apps; die vallen buiten het bereik van LaVega");
  expect(text).toContain("are outside LaVega's control");
  expect(text).toContain("De dagelijkse run gebeurt zonder dat jij erbij bent");
  expect(text).toContain(
    "The daily read happens without you being there, within the consent you gave your bank.",
  );
});

test("the policy names the investing AI path and what it sends (OpenRouter, TypeSafe)", () => {
  expect(privacyHtml).toContain("Beleggingskant — AI");
  expect(privacyHtml).toContain("OpenRouter");
  expect(privacyHtml).toContain("TypeSafe System One");
  // The portfolio summary really does carry these fields (renderPortfolioBrief).
  expect(privacyHtml).toContain("de kostprijs");
  expect(privacyHtml).toContain("de eerste aankoopdatum");
  expect(privacyHtml).toContain("je vraag of opdracht");
  expect(privacyHtml).toContain("weekbrief");
  // Both providers have a table row, not only a sentence in the prose.
  expect(privacyHtml).toMatch(/<strong>OpenRouter<\/strong>[\s\S]*?<\/tr>/);
  expect(privacyHtml).toMatch(/<strong>TypeSafe<\/strong>[\s\S]*?<\/tr>/);
});

test("the policy discloses PostHog and drops the absolute no-analytics claim", () => {
  // PostHog runs in the browser (events, exceptions) and on the server (AI
  // generation metadata and purpose-written logs). "Geen tracking of analytics"
  // was false the moment it shipped.
  expect(privacyHtml).not.toContain("geen tracking of analytics");
  expect(privacyHtml).toContain("geen tracking voor advertenties");
  expect(privacyHtml).toContain("PostHog");
  expect(privacyHtml).toContain("geen sessieopnamen");
});

test("the retention list covers the investing conversations, letters and AI usage metadata", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain(
    "Gesprekken met de beleggingsagent, je doelen, these en observaties, en de weekbrieven",
  );
  expect(text).toContain(
    "Technische AI-gebruiksgegevens (model, tokens, kosten, uitkomst) zonder inhoud",
  );
});

test("erase-all also removes the portfolio letters", () => {
  expect(privacyHtml).toContain("je agent-geschiedenis en je beleggingsbrieven");
});

test("the AI opt-in promise stays true: WhatsApp questions need their own consent, not a hidden default", () => {
  expect(privacyHtml).toContain("Staan ze uit, dan gaat er niets heen");
  expect(privacyHtml).toMatch(/Zonder dat vinkje[^.]*Mistral/);
});

test("the owner-review marker sits in the source, once", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./legal.ts", import.meta.url), "utf8");
  expect(src.match(/DRAFT: owner legal review pending \(Instinct phase 2\)/g)).toHaveLength(1);
});

/* W2: the WhatsApp paragraph says what the code does, no more. The chat engine runs
 * `scrubIdentifiers` on the question and the history: IBANs, e-mail addresses, Dutch phone
 * numbers and BSNs go out, amounts stay. */
test("the WhatsApp paragraph lists exactly what the question filter removes (W2)", async () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain(
    "Voordat je vraag en de eerdere berichten naar Mistral gaan, zoekt een filter naar rekeningnummers (IBAN), e-mailadressen, Nederlandse telefoonnummers (06…, 010… en +31) en burgerservicenummers die de elfproef doorstaan, en vervangt wat het herkent; bedragen blijven staan. Het filter herkent niet alles",
  );
  expect(text).not.toMatch(/bedragen met € of EUR ervoor \(zoals € 45\) eruit haalt/);
  expect(text).not.toContain("amounts with € or EUR in front");
  // The filter in code really does what the text lists.
  const { scrubIdentifiers } = await import("@lavega/core");
  const out = scrubIdentifiers("NL91ABNA0417164300 a@b.nl 06 12345678 111222333 € 45,00");
  expect(out).toContain("[IBAN]");
  expect(out).toContain("[EMAIL]");
  expect(out).toContain("[TEL]");
  expect(out).toContain("[BSN]");
  expect(out).toContain("€ 45,00");
  // The text says the filter misses other spellings: it does.
  const missed = "+49 30 123456 en NL91.ABNA.0417.1643.00";
  expect(scrubIdentifiers(missed)).toBe(missed);
  expect(text).toContain("The filter does not recognise everything");
  // The first import of the whole core package takes a few seconds on a loaded CI runner.
}, 30_000);

test("link codes expire after 15 minutes and are deleted on the next code, on unlink and on turn-off (W2)", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain(
    "Een koppelcode bewaren we alleen als hash; hij verloopt na 15 minuten en wordt verwijderd bij de volgende code, bij ontkoppelen en bij uitzetten.",
  );
  expect(text).not.toMatch(/hash en hij verloopt/);
  expect(text).toContain(
    "link codes are kept as a hash and expire after 15 minutes; they are deleted when the next code is made, on unlinking and on turning the feature off",
  );
  expect(text).not.toContain("kept as a hash for 15 minutes");
});

test("unlinking removes the number, but conversations stay until the user deletes them or 90 days pass (W2)", () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain(
    "Ontkoppel je alleen WhatsApp, dan verwijderen we het nummer, de koppelcode en de kopie van je laatste banklezing; de gesprekken blijven staan tot je ze zelf verwijdert of tot 90 dagen voorbij zijn.",
  );
  expect(text).toContain(
    "Unlinking removes the number and the copy of your last bank read; conversations stay until you delete them or 90 days pass.",
  );
  // One DRAFT marker, consent sentence untouched.
  expect(privacyHtml).toContain("Wat de server van die lezing bewaart.");
});

test("the categorise bullet says exactly what redactForAi removes and what is sent (A4)", async () => {
  const text = privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain(
    "Transacties categoriseren — de tegenpartij en de omschrijving van een transactie, en of het geld erbij kwam of eraf ging, nadat een filter er IBANs, e-mailadressen, datums met een jaar (zoals 01-08-2026), bedragen met € of EUR ervoor, bedragen met twee decimalen en alle losse getallen (zoals 45 of 12) uit heeft gehaald. Alleen woorden, zoals een winkelnaam of een maand, blijven staan. Het bedrag zelf, je datum, je saldo en je rekeningnummer sturen we niet mee.",
  );
  expect(text).not.toMatch(/filter dat IBANs, bedragen en datums er vooraf uit haalt/);
  const { redactForAi } = await import("@lavega/core");
  expect(
    redactForAi("AH 45 betaald 14 juli 14-07 NL91ABNA0417164300 01-08-2026 € 45 12,50 123456"),
  ).toBe("AH 45 betaald 14 juli 14-07");
});

const NEW_NAMES =
  "namen van tegenpartijen (winkels, maar ook personen en bedrijven waaraan je betaalt of van wie je geld krijgt), van je rekeningen en van rekeningen die je zelf invoerde, en de namen van je vaste lasten, facturen en abonnementen (een rekeningnaam kan de naam van een persoon bevatten)";

/* The Assistent chat (issue #363): the AI-functions list, the Mistral row and the
 * legal-basis row must say what the chat really sends. Nothing about Mistral's own
 * retention or training is claimed: that is not verified. */
test("the policy lists the assistant chat as the fifth AI function, with what goes and what does not", () => {
  expect(privacyHtml).toContain("vijf functies die een AI-model van <strong>Mistral</strong>");
  expect(privacyHtml).not.toContain("vier functies die een AI-model");
  const item =
    /<li><strong>Vragen in de assistent<\/strong>[^<]*<\/li>/.exec(privacyHtml)?.[0] ?? "";
  expect(item).toContain(NEW_NAMES);
  expect(item).toContain("rekeningnummers halen we eruit voordat er iets verstuurd wordt");
  expect(item).not.toContain("geen rekeningnummers");
  expect(item).toContain("wij bewaren ze niet");
});

test("the policy says the assistant answers from figures in your browser and can be switched off", () => {
  expect(privacyHtml).toMatch(/assistent[^<]*uitzetten|uitzetten[^<]*assistent/i);
  expect(privacyHtml).toContain("opent je kluis in je browser");
});

test("the policy has an English line for the assistant", () => {
  const en =
    /<p lang="en"><em>In English\.<\/em> The assistant[^<]*<\/p>/.exec(privacyHtml)?.[0] ?? "";
  expect(en).toContain("counterparties");
  expect(en).toContain("fixed costs, invoices and subscriptions");
  expect(en).toContain("person's name");
  expect(en).toContain("account numbers");
  expect(en).toContain("does not store");
  expect(en).toContain("turn it off");
});

test("the Mistral row and the legal-basis row name the assistant; the WhatsApp wording stays true", () => {
  const row =
    /<tr><td><strong>Mistral<\/strong> \(EU\)<\/td>[\s\S]*?<\/tr>/.exec(privacyHtml)?.[0] ?? "";
  expect(row).toContain("bij de assistent");
  expect(row).toContain(NEW_NAMES);
  expect(row).toContain("toestemming in de assistent");
  expect(row).toContain("bij vragen via WhatsApp je gefilterde vraag, de eerdere berichten");
  expect(row).not.toContain("geen losse transacties");
  const basis = /<tr><td>AI-functies[^<]*<\/td>/.exec(privacyHtml)?.[0] ?? "";
  expect(basis).toContain("de assistent");
});

test("the assistant text claims nothing about what Mistral does with the data", () => {
  const section = privacyHtml.slice(
    privacyHtml.indexOf("<h2>AI-functies"),
    privacyHtml.indexOf("<h2>Beleggingskant"),
  );
  expect(section).not.toMatch(/trainen|training|nul dagen|zero.retention/i);
});

test("D4: the 'you see what is sent first' sentence has the exception for the assistant", () => {
  const intro = /<p>LaVega heeft vijf functies[^]*?<\/p>/.exec(privacyHtml)?.[0] ?? "";
  expect(intro).toContain("wat er verstuurd wordt krijg je eerst te zien ter bevestiging");
  expect(intro).toMatch(/Uitzondering: de assistent[^<]*zonder bevestiging per bericht/);
});

/* #348: the text matches what the code does (re-verified 2026-12-01). */
const plain = () => privacyHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const IBAN_LIST =
  "de rekeninglijst zoals Enable Banking die teruggeeft, met rekeningnummers (IBAN) als je bank die geeft";

test("#348 Banktoegang names the stored bank link, what is encrypted and what is readable (nl)", () => {
  const section = privacyHtml.slice(
    privacyHtml.indexOf("<h2>Banktoegang"),
    privacyHtml.indexOf("<h2>AI-functies"),
  );
  const text = section.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain("Wat we wel bewaren. De bankkoppeling zelf");
  expect(text).toContain(IBAN_LIST);
  expect(text).toContain("Die twee staan versleuteld met onze serversleutel");
  expect(text).toContain(
    "de einddatum van je toestemming en, tijdens het koppelen, de naam en het land van de bank",
  );
  // True for every row, legacy rows included: the bank refuses a dead consent.
  expect(text).toContain("De koppeling werkt alleen zolang je toestemming bij je bank loopt");
  expect(text).toContain("vragen we je bank om een toestemming van ten hoogste 180 dagen");
  expect(text).not.toContain("ten hoogste 180 dagen na het koppelen");
  expect(text).toContain(
    "De dagelijkse opschoning verwijdert de koppeling zodra je toestemming is afgelopen, ook als je niet meer inlogt",
  );
  expect(text).toContain("als je een bank koppelt");
  expect(text).toContain(
    "bij het openen of verversen van je rekeningen ziet dat je toestemming is afgelopen of dat de bank hem weigert",
  );
  expect(text).toContain("een van de twee verwijderacties onder Jouw controle");
  expect(text).not.toContain("pas als je");
  expect(text).not.toContain("niet automatisch op die datum");
  expect(text).not.toContain("ze worden niet blijvend op onze server bewaard");
  expect(text).not.toContain("zodra je ververst");
});

test("#348 the 181-day ceiling is stated (Annex 3), but no deletion on refresh is claimed", () => {
  const text = plain();
  expect(text).toContain("hoogstens 181 dagen");
  // #417: retention is scheduled, not a side effect of the user coming back.
  expect(text).not.toContain("niet op een vast tijdstip");
  expect(text).not.toContain("at a fixed time");
  expect(text).not.toContain("nooit langer dan");
  expect(text).not.toContain("no longer than");
  expect(text).not.toContain("zodra je ververst");
});

test("#348 the bank link is stated in the daily-message bullets and the English paragraph", () => {
  const text = plain();
  expect(text).toContain("De bankkoppeling bewaren we wel");
  expect(text).toContain("We store the bank link");
  expect(text).toContain(
    "The daily cleanup deletes the link once your consent has ended, within a day and even if you never sign in again",
  );
  expect(text).toContain(
    "when you link a bank, when the app finds on opening or refreshing your accounts that the consent has ended or the bank refuses it, or through one of the two delete actions",
  );
  expect(text).toContain("The link works only while your consent at the bank lasts");
  expect(text).not.toContain(
    "It can therefore still be in the database after the consent has ended",
  );
  expect(text).not.toContain("only when you link a bank");
  expect(text).not.toContain(
    "De transacties, saldi en rekeningnummers blijven alleen in het werkgeheugen",
  );
});

test("#348 turning the daily message off does not delete the bank link (nl and en), the consent sentence says so too", () => {
  const text = plain();
  const off = /<strong>Uitzetten\.<\/strong>[^<]*<\/li>/.exec(privacyHtml)?.[0] ?? "";
  expect(off).toContain("Dit verwijdert de bankkoppeling niet");
  expect(off).toContain("Banktoegang");
  expect(text).not.toContain("In de zin hierboven");
  expect(text).not.toContain("In the sentence above");
  expect(text).toContain("Je bankkoppeling blijft staan.");
  expect(text).toContain("Your bank link stays.");
  expect(text).toContain(
    "and the WhatsApp link, at once. This does not include the bank link, which stays",
  );
});

test("#348 the bank link is in the Derden row, the server-role sentence and the lists of what is stored", () => {
  const row = /<tr><td><strong>Enable Banking<\/strong>[\s\S]*?<\/tr>/.exec(privacyHtml)?.[0] ?? "";
  expect(row).toContain("bankkoppeling");
  const text = plain();
  expect(text).not.toContain("kortstondige sessietokens");
  expect(text).toContain("bewaart de bankkoppeling");
  expect(text).toContain("tenzij je zelf een back-up maakt. Wat wel op de server staat");
  const stored = privacyHtml.slice(
    privacyHtml.indexOf("<h2>Wat er wél op de server staat"),
    privacyHtml.indexOf("<h2>Derden"),
  );
  expect(stored).toContain("De bankkoppeling.");
  expect(stored).toContain("De dagelijkse melding.");
  const retention = privacyHtml.slice(
    privacyHtml.indexOf("<h2>Bewaartermijnen"),
    privacyHtml.indexOf("<h2>Doorgifte"),
  );
  expect(retention).toContain("Bankkoppeling");
  expect(retention).toContain("daarna verwijdert de dagelijkse opschoning hem");
  expect(retention).not.toContain("geen vaste verwijdertijd");
  expect(retention).not.toContain("geen automatische opruiming");
  expect(retention).toContain("Dagelijkse melding");
});

test("#348 Vercel is not described as all-Frankfurt", () => {
  const row = /<tr><td><strong>Vercel<\/strong>[\s\S]*?<\/tr>/.exec(privacyHtml)?.[0] ?? "";
  expect(row).toContain("serverfuncties in Frankfurt");
  const text = plain();
  expect(text).toContain(
    "Waar Vercel bestanden, cache en logboeken verwerkt, hebben we nog niet vastgelegd",
  );
});

test("#348 the legal qualification stays off the page; the factual sentence stays", () => {
  const text = plain();
  expect(text).not.toContain("laten wij nog juridisch beoordelen");
  expect(text).not.toMatch(/profilering|geautomatiseerde besluitvorming/);
  expect(text).toContain("Welke dagelijkse melding je krijgt, kiest de server met vaste regels");
  expect(text).toContain("berekening op basis van je uitgaven");
});

test("#348 the opt-in sentence names only functions the code gates, and the pending-auth rows are described", () => {
  const text = plain();
  expect(text).toContain(
    "Je zet zelf aan: de dagelijkse melding, vragen via WhatsApp, het factuuradres, en het uitlezen van facturen en het categoriseren van transacties met AI.",
  );
  expect(text).not.toContain("zet je zelf aan, en het uitlezen");
});

test("#348 the English date and category-list sentence, and the English button labels", () => {
  const text = plain();
  expect(text).toContain("today's date is also sent");
  expect(text).toContain('"Delete server data"');
  expect(text).toContain('"Clear personal data"');
  expect(text).toContain("the Backup screen");
});

test("#348 the transfer section names Neon as hosted in Frankfurt and adds Resend and the push services", () => {
  const section = privacyHtml.slice(
    privacyHtml.indexOf("<h2>Doorgifte"),
    privacyHtml.indexOf("<h2>Beveiliging"),
  );
  expect(section).toContain("Frankfurt");
  expect(section).toContain("Resend");
  for (const push of ["Google", "Apple", "Mozilla"]) expect(section).toContain(push);
  expect(section).not.toContain("hangt de regio af van de configuratie");
  expect(section).toContain("PostHog");
  expect(section).toContain("TypeSafe");
  expect(privacyHtml).not.toMatch(/<strong>Neon<\/strong> \(VS\)/);
  expect(privacyHtml).toMatch(/<strong>Neon<\/strong> \(Frankfurt/);
});

test("#348 account deletion: the policy says which action deletes the login", () => {
  const text = plain();
  expect(text).not.toContain("Je account zelf (je inlog) verwijderen we op verzoek");
  expect(text).toContain("Servergegevens verwijderen");
  expect(text).toContain("Persoonlijke gegevens wissen");
  expect(text).toMatch(/Servergegevens verwijderen[^.]*verwijdert[^.]*je account zelf/);
  expect(text).toMatch(/Persoonlijke gegevens wissen[\s\S]*?Je login[^.]*blijven/);
});

test("#348 art. 13: optional data, suggestion statement, how to exercise rights within a month", () => {
  const text = plain();
  expect(text).toContain("Het geven van deze gegevens is niet verplicht");
  expect(text).toContain("berekening op basis van je uitgaven");
  expect(text).toContain("binnen één maand");
  expect(text).toContain("within one month");
  expect(text).toContain("We store the bank link");
  // No legal conclusion about art. 22 is asserted in the text.
  expect(text).not.toMatch(/art(ikel)?\.? 22/i);
  expect(text).not.toContain("geen geautomatiseerd besluit");
  expect(text).not.toContain("art. 22");
});

test("#348 the sent-keys list: encrypted, used 30 days, deleted by the daily sweep", () => {
  const text = plain();
  expect(text).toContain("een korte lijst van wat we je al meldden, versleuteld");
  expect(text).toContain("Die gebruiken we 30 dagen om herhaling te voorkomen");
  // #417: no longer "stays until we write the next message or you turn it off".
  expect(text).toContain(
    "daarna verwijdert de dagelijkse opschoning de regel, ook als je geen nieuwe melding meer krijgt",
  );
  expect(text).toContain(
    "the daily cleanup then deletes an older entry even if we never write another message",
  );
  expect(text).not.toContain("blijft staan tot we de volgende melding schrijven");
  expect(text).not.toContain("stays until we write the next message");
  expect(text).toContain("kan de naam van een tegenpartij en een bedrag bevatten");
});

test("#348 the update date moved and the DRAFT marker is still in the source", () => {
  expect(privacyHtml).toContain("2027-01-02");
  const source = readFileSync(new URL("./legal.ts", import.meta.url), "utf8");
  expect(source).toContain("// DRAFT: owner legal review pending");
});

test("#348 Servergegevens verwijderen is not described as deleting everything, and no copy is promised away", () => {
  const text = plain();
  expect(text).toMatch(
    /Servergegevens verwijderen verwijdert in één keer deze gegevens van je account:/,
  );
  expect(text).not.toContain("alles wat de server over je bewaart");
  expect(text).not.toContain("wij bewaren daarna geen kopie");
  expect(text).toContain("Wij houden zelf geen kopie bij");
  expect(text).not.toContain("het verwijderen van je gegevens op de server");
});

/* #417: the sweep really exists (apps/server/src/agent/retentionSweep.ts, run by
 * the daily cron). The policy may only promise what that job deletes, for users
 * who never come back. */
test("#417 the policy says the daily sweep deletes these rows without the user returning", () => {
  const text = plain();
  expect(text).toContain(
    "daarna verwijdert de dagelijkse opschoning ze, ook als je niet terugkomt",
  );
  expect(text).toContain(
    "Messages are kept 90 days, and the daily cleanup then deletes them even if you never come back",
  );
  // No sentence ties retention to the next user action.
  expect(text).not.toContain("tot we de volgende melding schrijven");
  expect(text).not.toContain("until we write the next message");
});

test("#348 the transfer section does not promise a legal check", () => {
  const text = plain();
  expect(text).not.toContain("na juridische controle");
  expect(text).toContain("leggen we nog vast");
});

test("#348 the push subscription and sent-keys list are a sentence, not a fragment", () => {
  const text = plain();
  expect(text).toContain(
    "De server bewaart daarnaast een pushabonnement als je pushmeldingen koos",
  );
  expect(text).not.toContain("Daarnaast een pushabonnement");
});

test("#348 the English text does not say the server data is deleted in full", () => {
  const text = plain();
  expect(text).toContain(
    "deletes in one go the data the server links to your account, including your bank links and your login",
  );
  expect(text).not.toContain("deletes everything the server holds about you");
});

test("#348 the policy names Alexander Steunenberg Consulting as controller and LaVega as the product", () => {
  const text = plain();
  expect(text).toContain(
    "LaVega is de naam van het product. Alexander Steunenberg Consulting (KvK 97080330, Schietbaanlaan 5A-02, 3021 LA Rotterdam) is de verwerkingsverantwoordelijke",
  );
  expect(text).not.toContain("LaVega is de verwerkingsverantwoordelijke");
  expect(text).not.toContain("NOG INVULLEN");
});

test("EB production: operator, 181 days, processors and Annex 3 limits are on the page", () => {
  const text = plain();
  for (const needle of [
    "KvK 97080330",
    "Schietbaanlaan 5A-02, 3021 LA Rotterdam",
    "181 dagen",
    "Resend",
    "WhatsApp",
    "Mistral",
    "Enable Banking",
    "De server bewaart ze niet",
    "at most 181 days",
    "back-up van die kluis",
    "nooit meer dan vier keer per dag",
    "reclame of kredietbeoordeling",
    "alleen op onze instructie",
    "ook de sessie bij Enable Banking te beëindigen",
  ]) {
    expect(text).toContain(needle);
  }
  expect(text).not.toContain("kortstondige");
  expect(privacyHtml).toContain("2027-01-02");
});

test("EB production: the terms say consumers in the Netherlands, personal accounts, read-only", () => {
  const text = termsHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(text).toContain("consumenten in Nederland");
  expect(text).toContain("privérekeningen");
  expect(text).toContain("alleen-lezen");
  expect(text).toContain("KvK 97080330");
  expect(text).not.toContain("kortstondige");
});

test("removing an account in the app is not said to end the bank link or the copy", async () => {
  const html = privacyHtml;
  expect(html).not.toContain("die bank verwijdert");
  expect(html).not.toContain("disconnect or reconnect");
  expect(html).toContain(
    'Een rekening in de app verwijderen beëindigt de bankkoppeling op onze server niet; "Servergegevens verwijderen" doet dat wel, en de koppeling eindigt ook als je toestemming bij je bank afloopt.',
  );
  expect(html).toContain(
    'Removing an account in the app does not end the bank link on our server; "Delete server data" does, and the link also ends when your consent at the bank ends.',
  );
});
