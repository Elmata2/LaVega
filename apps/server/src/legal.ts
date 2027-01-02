import { CONSENT_TEXT_EN, CONSENT_TEXT_NL, type ConsentBlock } from "./instinctConsent.js";

/* Privacy policy + terms of service, served as standalone HTML at /privacy and
 * /terms. Needed for the Enable Banking application registration (which asks for
 * a contact email + privacy + terms URL) and generally good practice. Content
 * reflects how LaVega actually works: local-first, data in the browser's
 * encrypted vault, read-only bank access via Enable Banking, server is a thin
 * proxy that does not store transactions or balances, but does store the bank link
 * (sealed session and account list) and the daily-message data. Keep this truthful.
 *
 * legal.test.ts enforces that: it fails when a processor appears in the code
 * and not on this page. The 2026-08-03 version drifted for four weeks because
 * nothing checked — the AI features, the invoice mail pipeline and the waitlist
 * all shipped while the page still said the server only did two things. */

export const CONTACT_EMAIL = "alexander.steunenberg@gmail.com";
const UPDATED = "2027-01-02";

const consentHtml = (blocks: readonly ConsentBlock[]): string =>
  blocks
    .map(
      ({ heading, items }) =>
        `<h3>${heading}</h3>\n<ul>\n${items.map((i) => `  <li>${i}</li>`).join("\n")}\n</ul>`,
    )
    .join("\n");

function page(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="nl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — LaVega</title>
<style>
  :root { color-scheme: light; }
  body { max-width: 760px; margin: 0 auto; padding: 48px 24px 96px; background: #f6f4ef; color: #1a1a17;
    font: 16px/1.65 -apple-system, "Segoe UI", Inter, system-ui, sans-serif; }
  h1 { font-family: Georgia, "Times New Roman", serif; font-weight: 600; font-size: 2rem; margin: 0 0 4px; }
  h2 { font-family: Georgia, serif; font-size: 1.25rem; margin: 32px 0 8px; }
  h3 { font-size: 1rem; margin: 16px 0 4px; }
  .muted { color: #6b6961; font-size: 0.9rem; margin-top: 0; }
  a { color: #1f4e6b; }
  ul { padding-left: 20px; }
  li { margin: 4px 0; }
  hr { border: none; border-top: 1px solid #e6e2d9; margin: 32px 0; }
  code { background: #efece4; padding: 1px 5px; border-radius: 5px; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 0.94rem; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e6e2d9; vertical-align: top; }
  th { color: #6b6961; font-weight: 600; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.04em; }
  @media (max-width: 560px) { th, td { padding: 6px 6px; font-size: 0.88rem; } }
</style></head><body>
${bodyHtml}
<hr>
<p class="muted">LaVega · Laatst bijgewerkt ${UPDATED} · Contact: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a> · <a href="/">Terug naar de app</a></p>
</body></html>`;
}

// DRAFT: owner legal review pending (Instinct phase 2)
export const privacyHtml = page(
  "Privacybeleid",
  `<h1>Privacybeleid</h1>
<p class="muted">Laatst bijgewerkt: ${UPDATED}</p>
<p>LaVega is een <strong>lokaal-eerst</strong> hulpmiddel om je eigen bankrekeningen te overzien. Privacy is het uitgangspunt van het ontwerp, niet een bijzaak.</p>
<p>LaVega is voor consumenten in Nederland en werkt met je privérekeningen. Het is een product van Alexander Steunenberg Consulting (KvK 97080330, Schietbaanlaan 5A-02, 3021 LA Rotterdam). Dat bedrijf is verantwoordelijk voor de gegevens die onze server verwerkt.</p>

<h2>Kort samengevat</h2>
<ul>
  <li>LaVega leest je bankgegevens alleen-lezen via Enable Banking, en pas nadat je daar bij je eigen bank uitdrukkelijk toestemming voor gaf. We gebruiken ze alleen om LaVega aan jou te leveren.</li>
  <li>Transacties en saldi die we bij je bank ophalen, bewaart de server niet. Ze staan in een versleutelde kluis in je browser. Alleen als je dat zelf aanzet, bewaren we een versleutelde back-up van die kluis. Zet je de dagelijkse melding aan, dan bewaren we de meldingen 90 dagen.</li>
  <li>De server bewaart wel de banksessie en de lijst met gekoppelde rekeningen, inclusief rekeningnummers, versleuteld. Dat duurt tot je toestemming bij de bank afloopt, hoogstens 181 dagen.</li>
  <li>We verkopen je gegevens niet, delen ze niet voor de eigen doelen van anderen en gebruiken ze niet voor reclame of kredietbeoordeling.</li>
  <li>Onze verwerkers handelen alleen op onze instructie.</li>
  <li>Je kunt je toestemming altijd intrekken en je gegevens altijd laten verwijderen (zie Jouw controle).</li>
</ul>

<h2>Welke gegevens en waar ze staan</h2>
<ul>
  <li>Je financiële gegevens (rekeningen, saldi, transacties) worden <strong>in je eigen browser</strong> bewaard, versleuteld (AES-GCM-256) met een sleutel die bij je account hoort. Er is geen kopie van je administratie op onze servers, tenzij je zelf een back-up maakt. Wat wel op de server staat, lees je bij Banktoegang en bij Wat er wél op de server staat.</li>
  <li>Die sleutel maken wij aan zodra je voor het eerst inlogt. We bewaren hem versleuteld met onze eigen serversleutel en geven hem alleen aan jou, na het inloggen. Daardoor ben je je gegevens niet kwijt als je je wachtwoord vergeet. Het betekent ook dat wij je kluis technisch zouden kunnen openen. Dat doen we niet, en geen enkel deel van onze software doet het.</li>
  <li><strong>Wel passeert er data.</strong> De functies hieronder sturen bepaalde gegevens via onze server naar een verwerker en tonen je het antwoord. Dat is verwerking in doorvoer, geen opslag — maar het is niet hetzelfde als "het verlaat je apparaat nooit", en dat willen we niet mooier opschrijven dan het is.</li>
</ul>

<h2>Banktoegang (Enable Banking)</h2>
<ul>
  <li>Koppelen van een bank verloopt via <strong>Enable Banking</strong> (Finland), een gelicentieerde dienstverlener voor rekeninginformatie (AISP, PSD2). Je kunt alleen privérekeningen bij Nederlandse banken koppelen. Je autoriseert de toegang rechtstreeks bij je eigen bank.</li>
  <li>De toegang is <strong>alleen-lezen</strong>: rekeninginformatie en transacties. LaVega kan <strong>geen betalingen</strong> initiëren.</li>
  <li>Opgehaalde transacties en saldi gaan direct door naar je lokale, versleutelde opslag. Die bewaren we niet op onze server.</li>
  <li><strong>Wat we wel bewaren.</strong> De bankkoppeling zelf: de sessie en de rekeninglijst zoals Enable Banking die teruggeeft, met rekeningnummers (IBAN) als je bank die geeft. Die twee staan versleuteld met onze serversleutel in de database, zodat de app je gegevens kan verversen.</li>
  <li>Koppel of ververs je zelf een bank, of ververst de app je bank direct nadat je hem opent, dan sturen we je IP-adres en browsergegevens (zoals type browser en taal) via Enable Banking naar je bank, zodat die weet dat je online bent.</li>
  <li lang="en">When you connect or refresh a bank yourself, or the app refreshes it right after you open it, we send your IP address and browser details (such as browser type and language) through Enable Banking to your bank, so that it knows you are online.</li>
  <li><strong>Wat de server kan lezen.</strong> Niet versleuteld en voor de server leesbaar zijn de einddatum van je toestemming en, tijdens het koppelen, de naam en het land van de bank.</li>
  <li><strong>Hoe lang.</strong> De koppeling werkt alleen zolang je toestemming bij je bank loopt. Bij een nieuwe koppeling vragen we je bank om een toestemming van ten hoogste 180 dagen. De server bewaart de koppeling tot je toestemming afloopt, hoogstens 181 dagen.</li>
  <li><strong>Verwijderen.</strong> De dagelijkse opschoning verwijdert de koppeling zodra je toestemming is afgelopen, ook als je niet meer inlogt; dat gebeurt binnen een dag. Eerder verdwijnt hij als je een bank koppelt, als de app bij het openen of verversen van je rekeningen ziet dat je toestemming is afgelopen of dat de bank hem weigert, of met een van de twee verwijderacties onder Jouw controle. Verdwijnt de koppeling door een nieuwe koppeling van dezelfde bank of door een van die twee verwijderacties, dan proberen we ook de sessie bij Enable Banking te beëindigen.</li>
  <li>Ook de dagelijkse melding hieronder, die je zelf aanzet en uitzet, bewaart geen transacties of saldi.</li>
</ul>

<h2>AI-functies — standaard uit</h2>
<p>LaVega heeft vijf functies die een AI-model van <strong>Mistral</strong> gebruiken. Ze zijn <strong>opt-in</strong>: je zet ze zelf aan, en wat er verstuurd wordt krijg je eerst te zien ter bevestiging. Uitzondering: de assistent stuurt na de eenmalige opt-in zonder bevestiging per bericht. Staan ze uit, dan gaat er niets heen.</p>
<ul>
  <li><strong>Factuur uitlezen</strong> — het factuurdocument dat je aanbiedt (PDF), om er bedrag, datum en leverancier uit te halen.</li>
  <li><strong>Transacties categoriseren</strong> — de tegenpartij en de omschrijving van een transactie, en of het geld erbij kwam of eraf ging, nadat een filter er IBANs, e-mailadressen, datums met een jaar (zoals 01-08-2026), bedragen met € of EUR ervoor, bedragen met twee decimalen en alle losse getallen (zoals 45 of 12) uit heeft gehaald. Alleen woorden, zoals een winkelnaam of een maand, blijven staan. Het bedrag zelf, je datum, je saldo en je rekeningnummer sturen we niet mee.</li>
  <li><strong>Chat</strong> — de context van het tabblad waar je op staat: rekeningtypes en saldi, abonnementen, facturen en btw-instellingen. Rekeningnummers gaan niet mee.</li>
  <li><strong>Reisfeiten opzoeken</strong> — de naam van een aanbieder of kaart, geen persoonsgegevens.</li>
  <li><strong>Vragen in de assistent</strong> — je vragen en de cijfers die nodig zijn om te antwoorden (bedragen, datums, categorieën en namen van tegenpartijen (winkels, maar ook personen en bedrijven waaraan je betaalt of van wie je geld krijgt), van je rekeningen en van rekeningen die je zelf invoerde, en de namen van je vaste lasten, facturen en abonnementen (een rekeningnaam kan de naam van een persoon bevatten); rekeningnummers halen we eruit voordat er iets verstuurd wordt); wij bewaren ze niet. Eerdere regels van het gesprek gaan mee, zodat een vervolgvraag klopt. De assistent opent je kluis in je browser, zoekt zelf de cijfers op die bij je vraag horen en stuurt alleen die mee. Je zet dit zelf aan in de assistent en kunt het daar altijd weer uitzetten.</li>
</ul>
<p>Mistral verwerkt deze gegevens <strong>binnen de EU</strong> (Frankrijk) om er een antwoord op te geven. De sleutel is van ons, niet van jou; je hoeft dus geen eigen account. Wij bewaren deze verzoeken niet.</p>
<p lang="en"><em>In English.</em> The assistant answers your questions about your own money. It opens your vault in your browser, looks up the figures your question needs and sends your question and those figures (amounts, dates, categories and the names of counterparties, that is shops but also people and companies you pay or receive money from, of your accounts and of accounts you entered yourself, and the names of the fixed costs, invoices and subscriptions you have in the app; an account name can contain a person's name; we remove account numbers before anything is sent) to Mistral (EU) to write the answer. LaVega does not store the conversation or the figures; the conversation is gone when you reload. You turn it on yourself in the assistant and can turn it off at any time.</p>
<p>Bij Chat en Reisfeiten zoekt het model ook op het open web; die pagina's komen van overal en vallen buiten deze garantie.</p>
<p><strong>Vragen via WhatsApp</strong> zijn een aparte opt-in. Bij het koppelen van WhatsApp vink je zelf aan dat de vragen die je daar stelt en de gegevens die nodig zijn voor het antwoord naar Mistral gaan, en dat LaVega onthoudt wat je daar over jezelf vertelt. Zonder dat vinkje beantwoordt LaVega geen vragen via WhatsApp en gaat er niets naar Mistral. Wat er dan heen gaat, staat bij "Dagelijkse melding" hieronder.</p>

<h2>Beleggingskant — AI</h2>
<p>De beleggingskant gebruikt AI voor het gesprek, de weekbrief, het aandelenonderzoek, de portfoliobeoordeling en het herkennen van onbekende kasstroomtypen. Er gaan geen bankgegevens of rekeningnummers mee.</p>
<ul>
  <li><strong>Gesprek, weekbrief en aandelenonderzoek</strong> lopen via <strong>OpenRouter</strong> (VS) naar de ingestelde modelaanbieder, standaard <strong>Mistral</strong> (EU); bij drukte kan OpenRouter een ander model gebruiken. Er gaat een samenvatting van je portefeuille mee: totale waarde, en per positie het symbool en de naam, het gewicht, de waarde, de kostprijs, het totale resultaat en de eerste aankoopdatum, plus je sectorverdeling en je vraag of opdracht. Bij het gesprek gaan ook de herinneringen mee die je hebt bevestigd (je risicoprofiel, doelen, these per aandeel en eerdere gesprekken) en wat de agent tijdens dat gesprek zelf opvraagt: posities, koersen, transacties en openbare bedrijfsgegevens. De weekbrief schrijven we automatisch wanneer je brokerstand verandert; het gesprek en het aandelenonderzoek start je zelf.</li>
  <li><strong>Portfoliobeoordeling en onbekende kasstroomtypen</strong> lopen via <strong>TypeSafe System One</strong>. De beoordeling krijgt dezelfde portefeuillegegevens, inclusief aantallen en resultaat per positie. Herkent een sync een kasstroomtype van je broker niet, dan sturen we alleen dat type, de broker, de omschrijving, de valuta en de richting (in of uit), en alleen als je die suggesties hebt aangezet. Voor instrument- en sectorherkenning sturen we namen, tickers en ISIN's; die functies staan standaard uit.</li>
</ul>
<p>De gesprekken, brieven, doelen, these en observaties bewaren we versleuteld in Neon, tot je ze verwijdert of je account verwijdert.</p>

<h2>Facturen per e-mail — alleen als je het aanzet</h2>
<p>Zet je het doorstuuradres voor facturen aan, dan loopt inkomende post langs <strong>Cloudflare</strong> (die het adres bedient) naar <strong>n8n</strong> (dat de mail en de bijlagen klaarzet voor je Facturen-scherm). Een factuur wordt pas geboekt nadat jij hem bevestigt. Gebruik je een eigen n8n-server, dan gaat het naar de jouwe.</p>

<h2>Dagelijkse melding, alleen als je het aanzet</h2>
${consentHtml(CONSENT_TEXT_NL)}
<ul>
  <li><strong>Wat de server leest.</strong> Voor elke gebruiker die dit aanzette leest de server één keer per dag, in de ochtend (tussen 08:00 en 10:00 Nederlandse tijd), de transacties en saldi van de laatste 90 dagen bij je bank (via Enable Banking, alleen om te lezen) en kiest daaruit hoogstens één melding per dag. Mislukt een poging, dan proberen we het de volgende dag opnieuw. Daarnaast sturen we zeven dagen voordat je bankkoppeling verloopt één herinnering. Stel je via WhatsApp een vraag waarvoor gegevens nodig zijn, dan leest de server je transacties ook op dat moment, hoogstens 3 keer per dag. Samen is dat nooit meer dan vier keer per dag lezen zonder dat jij erbij bent. De dagelijkse run gebeurt zonder dat jij erbij bent, binnen de toestemming die je bij je bank gaf. Verloopt die toestemming, dan stoppen de meldingen die gegevens nodig hebben en zeggen we dat één keer.</li>
  <li><strong>Wat de server niet bewaart.</strong> De transacties en saldi blijven alleen in het werkgeheugen tijdens die ene run of dat ene antwoord. Ze komen niet in de database en niet in logboeken. De bankkoppeling bewaren we wel: de sessie en de rekeninglijst zoals Enable Banking die teruggeeft, met rekeningnummers (IBAN) als je bank die geeft, versleuteld. De koppeling werkt alleen zolang je toestemming bij je bank loopt; daarna verwijdert de dagelijkse opschoning hem (zie Banktoegang). Uitzetten van de dagelijkse melding verwijdert de bankkoppeling niet, want de app gebruikt hem ook om te verversen. De meldingen en antwoorden zelf bewaren we wel (zie hieronder); een melding of antwoord kan een naam van een tegenpartij, een bedrag en een datum uit je eigen gegevens noemen.</li>
  <li><strong>Wat de server wel bewaart.</strong> Je instelling (aan of uit, kanalen, taal, je e-mailadres als je e-mail koos, de versie van deze toestemming), de meldingen en WhatsApp-antwoorden die we je stuurden, versleuteld met onze serversleutel (90 dagen; je kunt ze per melding of per gesprek wissen, en uitzetten wist ze allemaal), wat LaVega van je onthoudt (zie hieronder), en de kopie van je regels en deadlines op onze server, die je browser ons doorgeeft zodat de melding kan rekenen: de teksten van je categorieregels (woorden die jij zelf typte, vaak namen van winkels), de data van naderende deadlines (BTW-deadlines met hun naam, andere deadlines zonder naam en zonder bedrag) en de naam van een betere kaart met het jaarlijkse voordeel. Zolang je met de huidige toestemmingstekst akkoord bent, horen daar ook onleesbaar gemaakte codes van je zakelijke rekeningen bij, om zakelijk en privégeld uit elkaar te houden. Zo'n code is een hash van de rekeningsleutel of het IBAN; een IBAN is door waarden te proberen terug te vinden, daarom slaan we de codes versleuteld op. De server bewaart daarnaast een pushabonnement als je pushmeldingen koos, en een korte lijst van wat we je al meldden, versleuteld. Die gebruiken we 30 dagen om herhaling te voorkomen; daarna verwijdert de dagelijkse opschoning de regel, ook als je geen nieuwe melding meer krijgt. Een regel kan de naam van een tegenpartij en een bedrag bevatten.</li>
  <li><strong>Hoe lang.</strong> Meldingen bewaren we 90 dagen; daarna verwijdert de dagelijkse opschoning ze, ook als je niet terugkomt. Je kunt elke melding of een heel gesprek eerder verwijderen. Je instelling, de kopie van je regels en deadlines, je pushabonnement en je WhatsApp-nummer bewaren we tot je de melding uitzet, het nummer ontkoppelt of je account verwijdert. Herinneringen blijven ook na ontkoppelen staan (zie hieronder). Kopieën die al bezorgd zijn per e-mail, pushmelding of WhatsApp blijven staan in die apps; die vallen buiten het bereik van LaVega.</li>
  <li><strong>WhatsApp.</strong> Kies je WhatsApp, dan bezorgt <strong>Meta</strong> (WhatsApp Business Platform) de berichten die wij je sturen en de vragen die jij ons stuurt. Je telefoonnummer bewaren we versleuteld met onze serversleutel; om een binnenkomend bericht aan jou te koppelen bewaren we daarnaast een hash van het nummer met een eigen sleutel, waaruit het nummer niet terug te halen is. De gesprekken bewaren we 90 dagen, versleuteld, en je kunt ze per bericht of in één keer verwijderen. Je vragen via WhatsApp bewaren we zoals je ze typte, dus zonder het filter. Een koppelcode bewaren we alleen als hash; hij verloopt na 15 minuten en wordt verwijderd bij de volgende code, bij ontkoppelen en bij uitzetten. Een vraag die je via WhatsApp stelt, behandelen we alleen na je aparte toestemming bij het koppelen. Voordat je vraag en de eerdere berichten naar Mistral gaan, zoekt een filter naar rekeningnummers (IBAN), e-mailadressen, Nederlandse telefoonnummers (06…, 010… en +31) en burgerservicenummers die de elfproef doorstaan, en vervangt wat het herkent; bedragen blijven staan. Het filter herkent niet alles: een nummer dat anders is geschreven, zoals een buitenlands telefoonnummer of een rekeningnummer met punten, kan blijven staan. Andere persoonlijke tekst die je zelf typt herkennen we niet, bijvoorbeeld een naam of een ziekte; die gaat dan mee. Koppel je WhatsApp en stel je daar een vraag, dan leest LaVega op dat moment ook je transacties en saldi, hoogstens 3 keer per dag. Je vragen, de recente berichten van dat gesprek (hoogstens 24 uur terug) en de gegevens die nodig zijn voor het antwoord, zoals bedragen, saldi, datums, categorieën, abonnementen, namen van banken en de namen van winkels, van personen en bedrijven die je betaalt of van wie je geld krijgt, en van je rekeningen, gaan naar Mistral (EU), dat het antwoord schrijft. Rekeningnummers uit je bankgegevens sturen we niet mee. Typ je zelf persoonlijke informatie die ons filter niet herkent, dan gaat die ook naar Mistral. LaVega onthoudt zelf wat je daar vertelt over je voorkeuren, doelen en situatie. Die herinneringen bewaren we versleuteld tot je ze wist of de dagelijkse melding uitzet; WhatsApp ontkoppelen wist ze niet. Ze gaan met je vragen mee naar Mistral. Je ziet en wist ze in Meldingen, of stuur 'vergeet ...'. Bedragen, getallen van 3 of meer cijfers, rekeningnummers, telefoonnummers en e-mailadressen weigert LaVega te onthouden. Gevoelige informatie, zoals over je gezondheid, en namen van privépersonen moet LaVega niet onthouden, maar dat is niet gegarandeerd: deel die dus niet. Zonder je akkoord geen antwoorden via WhatsApp. Mistral schrijft het antwoord. Onze code rekent de bedragen uit en controleert elk bedrag in het antwoord: het moet uit die berekening of uit je eigen vraag komen. Een antwoord dat daar niet aan voldoet of dat advies geeft, sturen we niet. Kleine hele getallen (0 tot 31) en jaartallen zonder euroteken controleert de code niet, en ook niet of het bedrag bij de juiste omschrijving staat. De gegevens voor het antwoord kunnen ook categorienamen, banknamen, abonnementen en losse betalingen zijn. De eerdere berichten van het gesprek zijn hoogstens de laatste 8 uit de afgelopen 24 uur. De datum van vandaag gaat ook mee.</li>
  <li><strong>Wat LaVega onthoudt.</strong> Doel: de antwoorden via WhatsApp op jou afstemmen. Het zijn korte zinnen over je voorkeuren, doelen en situatie, versleuteld met onze serversleutel. We bewaren ze tot je ze wist, de dagelijkse melding uitzet of je gegevens op de server verwijdert (zie Jouw controle); WhatsApp ontkoppelen wist ze niet. Ze gaan met je vragen mee naar Mistral. Wissen kan per herinnering of alles tegelijk in Meldingen, of met 'vergeet ...' op WhatsApp. Wissen verwijdert de herinnering zelf. De berichten waarin je het zei, blijven hoogstens 90 dagen in het gesprek staan. Recente berichten (hoogstens 24 uur terug) kunnen nog met een nieuwe vraag naar Mistral gaan. LaVega weigert te onthouden: 3 of meer cijfers (ook met spaties of tekens ertussen), bedragen en valuta, getallen vanaf honderd in woorden, rekeningnummers, telefoonnummers en e-mailadressen.</li>
  <li><strong>Uitzetten.</strong> Je kunt de dagelijkse melding op elk moment uitzetten. Zet je de melding uit, dan verwijderen we in één keer je instelling, je meldingen, wat LaVega van je onthoudt, de kopie van je regels en deadlines op onze server, je pushabonnementen en je WhatsApp-koppeling met nummer, gesprekken en openstaande koppelcode. Ontkoppel je alleen WhatsApp, dan verwijderen we het nummer en de koppelcode; de gesprekken blijven staan tot je ze zelf verwijdert of tot 90 dagen voorbij zijn. Dat is niet terug te draaien. Dit verwijdert de bankkoppeling niet: die blijft bestaan, omdat de app hem ook gebruikt om je rekeningen te verversen. Je bankkoppeling blijft staan. Voor die koppeling gelden de regels onder Banktoegang.</li>
  <li><strong>Wie erbij betrokken is.</strong> Enable Banking levert de bankgegevens, Resend bezorgt een melding per e-mail, Meta bezorgt een melding of antwoord via WhatsApp, en de pushdienst van je eigen browser (Google, Apple of Mozilla) bezorgt een pushmelding. De melding komt via de kanalen die jij kiest: in LaVega, per e-mail, via WhatsApp of als pushmelding. Bij een pushmelding en het dagelijkse WhatsApp-bericht geldt: de inhoud lees je in LaVega of in je e-mail. Een melding of antwoord noemt alleen gegevens uit jouw eigen transacties en instellingen: een naam van een tegenpartij, een bedrag of een datum. Let op: de e-mail bevat de volledige tekst. De pushdienst en het dagelijkse WhatsApp-bericht krijgen een generieke tekst zonder namen of bedragen ("Je hebt een nieuwe melding."), dus op een vergrendelscherm of bij Meta staat geen inhoud van de dagelijkse melding; antwoorden op vragen die jij via WhatsApp stelt bevatten wel bedragen en namen uit je gegevens. Namen van tegenpartijen filteren we niet op gevoelige onderwerpen.</li>
</ul>
<div lang="en">
<p><em>In English.</em></p>
${consentHtml(CONSENT_TEXT_EN)}
</div>
<p lang="en">For users who turn it on, our server reads the last 90 days of transactions and balances from your bank once a day in the morning (between 08:00 and 10:00 Dutch time), picks at most one message a day for each user. The server does not store the transactions or balances. They stay in working memory only during that one run or that one answer. They are not written to the database or to logs. We store the bank link: the session and the account list as Enable Banking returns it, with account numbers (IBAN) where your bank provides them, encrypted with our server key. The link works only while your consent at the bank lasts; for a new link we ask your bank for at most 180 days, and our server keeps the link until the consent ends, at most 181 days. The daily cleanup deletes the link once your consent has ended, within a day and even if you never sign in again; earlier it is deleted when you link a bank, when the app finds on opening or refreshing your accounts that the consent has ended or the bank refuses it, or through one of the two delete actions under "Jouw controle". A failed attempt is retried the next day. We send one reminder seven days before your bank link expires. The daily read happens without you being there, within the consent you gave your bank. What LaVega remembers from WhatsApp is stored too (see below). The messages and answers themselves are stored for 90 days (see below) and can name a payee, an amount and a date taken from your own data. Copies already delivered by e-mail, push or WhatsApp stay in those apps and are outside LaVega's control. If you ask a question over WhatsApp that needs your data, it reads your transactions at that moment too, at most 3 times a day; together that is never more than four reads a day without you being there. It stores your settings, the messages it sent you (encrypted with our server key, kept 90 days), the copy of your rules and deadlines on our server (the text of the rules you typed, often shop names; upcoming deadline dates, VAT deadlines with their name and other deadlines without; and the name of a better card with the yearly gain), and, while you have agreed to the current consent text, scrambled codes of your business accounts to keep business and personal money apart (a hash of the account key or IBAN; an IBAN can be found again by trying values, so the codes are stored encrypted), plus any push subscription and a short list of what we already told you (encrypted; we use it for 30 days to avoid repeats, and the daily cleanup then deletes an older entry even if we never write another message; an entry can contain a counterparty name and an amount). Giving us this data is not required: the daily message is optional and the rest of the app works without it. Which message you get is chosen by calculation on your transactions and settings, for example a better card or interest rate; that is a calculation on your spending, shown to you as a suggestion. Messages are kept 90 days, and the daily cleanup then deletes them even if you never come back; your settings, that copy, the push subscription and your phone number are kept until you switch it off, unlink or delete your account. Push notifications and the daily WhatsApp message carry a generic text without names or amounts (you read the content in LaVega or your e-mail); the e-mail carries the full text, and replies to questions you ask over WhatsApp carry amounts and names from your data; we do not filter counterparty names for sensitive subjects. If you pick WhatsApp, Meta delivers the messages; your phone number is stored encrypted with a keyed hash for lookup, conversations are kept 90 days and can be deleted per message or as a whole, and link codes are kept as a hash and expire after 15 minutes; they are deleted when the next code is made, on unlinking and on turning the feature off. Unlinking removes the number; conversations stay until you delete them or 90 days pass. Questions over WhatsApp are only sent after a separate consent you give when linking. Before your question and the earlier messages go to Mistral, a filter looks for IBANs, e-mail addresses, Dutch phone numbers and social security numbers that pass the 11-proof, and replaces what it recognises; amounts stay. The filter does not recognise everything: a number written another way, such as a foreign phone number or an account number with dots, can stay in. Other personal text you type is not recognised and goes along, such as a name or an illness. We keep your WhatsApp questions as you typed them. If you link WhatsApp and ask a question there, LaVega also reads your transactions and balances at that moment, at most 3 times a day. Your questions, the recent messages of that conversation (at most 24 hours back) and the data needed for the answer, such as amounts, balances, dates, categories, subscriptions, bank names and the names of shops, of people and companies you pay or receive money from, and of your accounts, go to Mistral (EU), which writes the answer. We do not send account numbers from your bank data. If you type personal information our filter does not recognise, that also goes to Mistral. LaVega saves by itself what you tell it there about your preferences, goals and situation. We store these memories encrypted until you delete them or turn the daily message off; unlinking WhatsApp does not delete them. They go to Mistral with your questions. You see and delete them in Alerts, or send 'forget ...'. Deleting removes the memory itself. The messages in which you said it stay in the conversation for at most 90 days. Recent messages (at most 24 hours back) can still go to Mistral with a new question. LaVega refuses to save 3 or more digits (also with spaces or symbols between them), amounts and currencies, numbers from one hundred written as words, account numbers, phone numbers and e-mail addresses. LaVega is instructed not to save sensitive information, such as about your health, or names of private persons, but that is not guaranteed, so do not share them. Without your consent there are no WhatsApp answers. Mistral writes the answer. Our code calculates the amounts and checks every amount in the answer: it must come from that calculation or from your own question. An answer that fails this check or gives advice is not sent. Small whole numbers (0 to 31) and years written without a euro sign are not checked, and neither is whether an amount stands next to the right label. The data for the answer can also be category names, bank names, subscriptions and individual payments. The earlier messages are at most the last 8 of the past 24 hours; today's date is also sent. What LaVega remembers: short sentences about your preferences, goals and situation, encrypted with our server key. Purpose: to fit the WhatsApp answers to you. We keep them until you delete them, turn the daily message off or delete your data on the server; unlinking WhatsApp does not delete them. You can delete one memory or all of them in Alerts, or with 'forget ...' on WhatsApp. Turning the feature off deletes all of it, including what LaVega remembers, the copy of your rules and deadlines on our server and the WhatsApp link, at once. This does not include the bank link, which stays (see above). A message arrives through the channels you choose: in LaVega, by e-mail, via WhatsApp or as a push notification. You can turn the daily message off at any time. Your bank link stays.</p>

<h2>De rol van de server</h2>
<p>De server: (a) voert de Enable Banking-autorisatie uit en bewaart de bankkoppeling (zie Banktoegang); (b) haalt publieke, niet-persoonlijke spaarrentes op (bron: geld.nl) en wisselkoersen; (c) houdt de sleutels van de AI-diensten vast en is de enige plek die met de AI-modellen praat, zodat die sleutels nooit in je browser staan; en (d) bewaakt elke API achter een ingelogde sessie.</p>

<h2>Wat er wél op de server staat</h2>
<p>Hier stond eerder dat de server je administratie niet bewaart. Sinds we een database (Neon) gebruiken klopt dat niet meer, en we schrijven het liever precies op dan mooi.</p>
<ul>
  <li><strong>Een back-up van je kluis.</strong> Zet je de back-up aan, dan stuurt je browser de kluis versleuteld met je accountsleutel. Wij openen hem niet. Verwijder je je account, dan verwijderen we ook de sleutel; elke kopie van je kluis is daarna onleesbaar.</li>
  <li><strong>Beleggingsgegevens — die wij wél kunnen lezen.</strong> Koppel je een broker, dan bewaart de server je brokerkoppeling en de opgehaalde standen versleuteld, maar met <em>onze</em> sleutel: hij moet die koppeling immers zelf kunnen gebruiken om te synchroniseren. Dat is een echt verschil met de regel hierboven en het hoort niet weggeschreven te worden. Ook je beleggingsgesprekken, brieven, doelen, these en observaties staan daar, versleuteld met onze sleutel.</li>
  <li><strong>De bankkoppeling.</strong> Koppel je een bank, dan bewaart de server de sessie en de rekeninglijst die Enable Banking teruggeeft, versleuteld met <em>onze</em> sleutel, zodat de app je gegevens kan verversen. De rekeninglijst kan rekeningnummers (IBAN) bevatten. Zie Banktoegang voor hoe lang.</li>
  <li><strong>De dagelijkse melding.</strong> Zet je die aan, dan bewaart de server je instelling, de meldingen, de kopie van je regels en deadlines met de codes van je zakelijke rekeningen, wat LaVega onthoudt, een pushabonnement, je WhatsApp-koppeling en een lijst van wat we je al meldden. Zie Dagelijkse melding voor wat en hoe lang.</li>
  <li><strong>Je account</strong> (e-mailadres en inloggegevens), je voorkeuren, wanneer er voor het laatst gesynchroniseerd is, en een cache van publieke koersen.</li>
</ul>
<p>Elke rij is afgeschermd op gebruiker: een ingelogde sessie bepaalt van wie een verzoek is, en de database weigert rijen van iemand anders.</p>

<h2>Derden</h2>
<table>
  <tr><th align="left">Wie</th><th align="left">Wat er heen gaat</th><th align="left">Wanneer</th></tr>
  <tr><td><strong>Enable Banking</strong> (Finland)</td><td>Banktoegang (AISP, alleen-lezen), rekening- en transactiegegevens; wij bewaren de bankkoppeling (sessie en rekeninglijst) versleuteld bij onszelf</td><td>Als je een bank koppelt</td></tr>
  <tr><td><strong>Mistral</strong> (EU)</td><td>Factuurdocumenten, transactieomschrijvingen; bij vragen via WhatsApp je gefilterde vraag, de eerdere berichten van het gesprek, de datum en de gegevens die voor het antwoord nodig zijn (bedragen, saldi, datums, categorieën, abonnementen, losse betalingen en namen van winkels, andere tegenpartijen (ook personen), banken en rekeningen; geen rekeningnummers uit je bankgegevens) en wat LaVega van je onthoudt; bij de assistent in de app je vraag en de cijfers uit je eigen administratie die voor het antwoord nodig zijn (bedragen, datums, categorieën en namen van tegenpartijen (winkels, maar ook personen en bedrijven waaraan je betaalt of van wie je geld krijgt), van je rekeningen en van rekeningen die je zelf invoerde, en de namen van je vaste lasten, facturen en abonnementen (een rekeningnaam kan de naam van een persoon bevatten); rekeningnummers halen we eruit voordat er iets verstuurd wordt)</td><td>Alleen met AI-functies aan; WhatsApp-vragen alleen na de aparte toestemming bij het koppelen; de assistent alleen na je toestemming in de assistent</td></tr>
  <tr><td><strong>OpenRouter</strong> (VS)</td><td>Je vraag, de portefeuillesamenvatting en je bevestigde herinneringen; OpenRouter stuurt die door naar de modelaanbieder (standaard Mistral, EU)</td><td>Bij het beleggingsgesprek, de weekbrief en het aandelenonderzoek</td></tr>
  <tr><td><strong>TypeSafe</strong> (System One)</td><td>De portefeuillesamenvatting voor de portfoliobeoordeling; bij een onbekend kasstroomtype alleen dat type, de broker, de omschrijving, de valuta en de richting; namen, tickers en ISIN's voor instrument- en sectorherkenning</td><td>Bij de beoordeling; bij suggesties alleen als je ze hebt aangezet; instrument- en sectorherkenning staan standaard uit</td></tr>
  <tr><td><strong>Meta</strong> (WhatsApp Business Platform)</td><td>Je telefoonnummer en de berichten die je ons via WhatsApp stuurt en van ons krijgt: een generieke dagelijkse melding zonder namen of bedragen, en antwoorden op je vragen</td><td>Alleen als je WhatsApp koppelt</td></tr>
  <tr><td><strong>Cloudflare</strong></td><td>Inkomende factuurmail</td><td>Alleen met het factuuradres aan</td></tr>
  <tr><td><strong>n8n</strong></td><td>Diezelfde mail plus bijlagen</td><td>Alleen met het factuuradres aan</td></tr>
  <tr><td><strong>Resend</strong></td><td>Je e-mailadres en de inhoud van account-mails (bevestigingslink, wachtwoord resetten, nieuwe inloglink), en de dagelijkse melding als je e-mail koos</td><td>Bij het aanmaken van een account, bij inloggen of resetten, en bij de dagelijkse melding per e-mail</td></tr>
  <tr><td><strong>Pushdiensten van je browser</strong> (Google, Apple of Mozilla)</td><td>Een generieke pushmelding zonder namen of bedragen naar het adres van je browser; de dienst ziet dat adres en wanneer we iets sturen</td><td>Alleen als je pushmeldingen koos</td></tr>
  <tr><td><strong>Frankfurter</strong> (ECB)</td><td>Valutaparen — publiek, niet persoonlijk</td><td>Bij de valutafunctie</td></tr>
  <tr><td><strong>Vercel</strong> (bedrijf in de VS; serverfuncties in Frankfurt)</td><td>Hosting van de app en de server</td><td>Altijd</td></tr>
  <tr><td><strong>Sentry</strong></td><td>Foutmeldingen ter diagnose; zonder financiële gegevens; IP-adressen worden niet opgeslagen (EU-regio)</td><td>Alleen als er een fout optreedt</td></tr>
  <tr><td><strong>PostHog</strong></td><td>Technische gebruiksgebeurtenissen en foutmeldingen uit je browser (account-id, sessie-id, apparaat, scherm en pad zonder query); aan de serverkant modelnaam, latentie en tokenaantallen. Geen bedragen, rekeningnummers, tegenpartijen, vrije tekst of sessieopnamen.</td><td>Bij gebruik van de app; bij een AI-functie alleen als die aan staat</td></tr>
  <tr><td><strong>Neon</strong> (Frankfurt, bedrijf in de VS)</td><td>De database: versleutelde kluis-back-up, beleggingsgegevens, account en voorkeuren</td><td>Altijd</td></tr>
</table>
<p>Al onze verwerkers handelen alleen op onze instructie. Wij verkopen je gegevens niet, delen ze niet voor de eigen doelen van derden en gebruiken ze niet voor reclame of kredietbeoordeling. Geen verkoop van gegevens, geen advertenties en geen tracking voor advertenties. Voor foutopsporing en om te zien of een scherm werkt gebruiken we PostHog; dat krijgt geen bedragen, rekeningnummers, tegenpartijen of vrije tekst, en we nemen geen sessieopnamen op.</p>

<h2>Wie is verantwoordelijk en op welke grondslag</h2>
<p>LaVega is de naam van het product. Alexander Steunenberg Consulting (KvK 97080330, Schietbaanlaan 5A-02, 3021 LA Rotterdam) is de verwerkingsverantwoordelijke in de zin van de AVG voor de persoonsgegevens die onze server verwerkt. Gegevens die alleen versleuteld in je eigen browser staan en waar wij niet bij kunnen, beheer je zelf. Contact over privacy: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</p>
<p>Het geven van deze gegevens is niet verplicht. Je zet zelf aan: de dagelijkse melding, vragen via WhatsApp, het factuuradres, en het uitlezen van facturen en het categoriseren van transacties met AI. Een bankkoppeling blijft bestaan als je de dagelijkse melding uitzet (zie Banktoegang). Voor een account hebben we je e-mailadres en inloggegevens nodig. Zonder bankkoppeling kan de dagelijkse melding niet werken.</p>
<p>Welke dagelijkse melding je krijgt, kiest de server met vaste regels op je transacties en instellingen. Een melding kan een suggestie bevatten, zoals een betere kaart of rente. Die suggestie is een berekening op basis van je uitgaven en wordt aan jou getoond als suggestie.</p>
<table>
  <tr><th align="left">Verwerking</th><th align="left">Grondslag (AVG art. 6)</th></tr>
  <tr><td>Account, inloggen, beveiliging van je account</td><td>Uitvoering van de overeenkomst (lid 1 b)</td></tr>
  <tr><td>Back-up van je kluis, brokerkoppeling en opgehaalde standen, voorkeuren</td><td>Uitvoering van de overeenkomst (lid 1 b)</td></tr>
  <tr><td>AI-functies, de assistent, dagelijkse melding, WhatsApp-vragen, doorstuuradres voor facturen</td><td>Jouw toestemming (lid 1 a). Je trekt die in door de functie uit te zetten; dat maakt de eerdere verwerking niet onrechtmatig.</td></tr>
  <tr><td>Foutmeldingen en beveiligingslogs</td><td>Gerechtvaardigd belang (lid 1 f): de dienst stabiel en veilig houden</td></tr>
</table>

<h2>Bewaartermijnen</h2>
<ul>
  <li>Account, kluis-back-up, brokerkoppeling en voorkeuren: tot je ze zelf verwijdert of je account verwijdert.</li>
  <li>Bankkoppeling (sessie en rekeninglijst): hij werkt zolang je toestemming bij je bank loopt, en daarna verwijdert de dagelijkse opschoning hem. Hoogstens 181 dagen. Zie Banktoegang.</li>
  <li>Meldingen van de dagelijkse melding en WhatsApp-gesprekken: 90 dagen; daarna verwijdert de dagelijkse opschoning ze, ook als je niet terugkomt. Eerder als je ze zelf verwijdert.</li>
  <li>Dagelijkse melding, overige gegevens: instelling, kopie van je regels en deadlines, pushabonnement en WhatsApp-nummer tot je uitzet, ontkoppelt of je account verwijdert; de lijst van wat we je al meldden gebruiken we 30 dagen; daarna verwijdert de dagelijkse opschoning ze.</li>
  <li>Wat LaVega onthoudt van WhatsApp: tot je het wist, de dagelijkse melding uitzet of je gegevens op de server verwijdert. WhatsApp ontkoppelen wist het niet.</li>
  <li>Gesprekken met de beleggingsagent, je doelen, these en observaties, en de weekbrieven: tot je ze zelf verwijdert of je account verwijdert.</li>
  <li>Technische AI-gebruiksgegevens (model, tokens, kosten, uitkomst) zonder inhoud: zolang je account bestaat.</li>
  <li>Een publieke koerscache bevat geen persoonsgegevens.</li>
</ul>

<h2>Doorgifte buiten de Europese Economische Ruimte</h2>
<p>Een deel van onze verwerkers is een Amerikaans bedrijf of kan gegevens in de Verenigde Staten verwerken: Vercel, Neon, Meta, OpenRouter, Resend en de pushdiensten van je browser (Google, Apple, Mozilla). Onze database (Neon) staat in Frankfurt (aws-eu-central-1) en onze serverfuncties (Vercel) draaien in Frankfurt (fra1); het bedrijf achter beide is Amerikaans. Waar Vercel bestanden, cache en logboeken verwerkt, hebben we nog niet vastgelegd. Welke waarborg voor de doorgifte geldt (het EU-VS Data Privacy Framework of de standaardcontractbepalingen van de Europese Commissie) per verwerker, leggen we nog vast. Mistral verwerkt binnen de EU. Voor TypeSafe en PostHog hebben we de regio en de waarborg nog niet vastgelegd; die bevestigen we nog.</p>

<h2>Beveiliging en datalekken</h2>
<p>Financiële gegevens in je browser zijn versleuteld met AES-GCM-256. Gegevens op de server zijn per gebruiker afgeschermd (row-level security) en reizen over TLS. Bij een datalek dat een risico voor jou meebrengt melden wij dat binnen 72 uur aan de Autoriteit Persoonsgegevens, en aan jou als het risico hoog is.</p>

<h2>Leeftijd</h2>
<p>LaVega is bedoeld voor mensen van 16 jaar en ouder.</p>

<h2>Jouw controle</h2>
<p>Je administratie staat op je eigen apparaat: exporteren en verwijderen kan in de app. Het wissen van je browseropslag verwijdert je lokale kluis.</p>
<p><strong>Dat wist niet meer alles.</strong> Staat er een back-up, een bankkoppeling of een brokerkoppeling op de server, dan blijft die na het legen van je browser gewoon staan. Om die ook weg te halen zijn er twee aparte handelingen op het scherm Back-up:</p>
<ul>
  <li><strong>Servergegevens verwijderen</strong> verwijdert in één keer deze gegevens van je account: je kluis-back-up en de sleutel van je kluis, je bankkoppelingen, je brokerkoppelingen en opgehaalde standen, je voorkeuren, je synchronisatiestand, je dagelijkse melding met alles wat daarbij hoort, je agent-geschiedenis en je beleggingsbrieven, en je account zelf: je inlog en je sessies. Je kunt daarna niet meer inloggen met dit account.</li>
  <li><strong>Persoonlijke gegevens wissen</strong> verwijdert alleen de persoonlijke kant: de kopie van je kluis op de server, je bankkoppelingen, je dagelijkse melding met alles wat daarbij hoort, je doorstuuradres voor facturen en het gedeelde totaal, en daarnaast je lokale kluis in deze browser. Je login, de sleutel van je kluis en je beleggingsgegevens blijven staan.</li>
</ul>
<p>Beide zijn niet terug te draaien. Wij houden zelf geen kopie bij. Een kopie in een andere browser of op een ander apparaat blijft daar staan tot je die ook wist.</p>
<p>Verder heb je de rechten uit de AVG: inzage, correctie, verwijdering, beperking, bezwaar en overdraagbaarheid, en het recht een klacht in te dienen bij de Autoriteit Persoonsgegevens. Wil je een van die rechten gebruiken, mail dan <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>. We reageren binnen één maand.</p>
<p lang="en"><em>In English.</em> On the Backup screen (Dutch: "Back-up"), "Delete server data" (Dutch: "Servergegevens verwijderen") deletes in one go the data the server links to your account, including your bank links and your login. "Clear personal data" (Dutch: "Persoonlijke gegevens wissen") clears the personal side only, including your bank links, and keeps your login, your vault key and your investing data. To use your rights of access, correction, erasure, restriction, objection and portability, e-mail us; we answer within one month.</p>

<h2>Contact</h2>
<p>Vragen? Mail <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</p>`,
);

export const termsHtml = page(
  "Gebruiksvoorwaarden",
  `<h1>Gebruiksvoorwaarden</h1>
<p class="muted">Laatst bijgewerkt: ${UPDATED}</p>
<p>Door LaVega te gebruiken ga je akkoord met het volgende.</p>

<h2>Doel</h2>
<p>LaVega is een persoonlijk hulpmiddel van Alexander Steunenberg Consulting (KvK 97080330) om je eigen rekeningen te overzien en te plannen. Het is <strong>geen financieel, fiscaal of beleggingsadvies</strong>. Prognoses en vergelijkingen (waaronder rentes) zijn indicatief; controleer belangrijke beslissingen zelf bij de bron.</p>

<h2>Jouw verantwoordelijkheid</h2>
<ul>
  <li>Je gebruikt de app voor je eigen rekeningen en autorisaties.</li>
  <li>Je bent verantwoordelijk voor je wachtwoord. Wachtwoord vergeten? Stel een nieuw in via 'Wachtwoord vergeten'; je gegevens blijven bewaard. Je gegevens staan in je browser: wis je die zonder back-up, dan zijn ze weg.</li>
  <li>LaVega is voor consumenten in Nederland en werkt met je privérekeningen. Zakelijke rekeningen en banken buiten Nederland kun je niet koppelen.</li>
  <li>Banktoegang is alleen-lezen en verloopt via Enable Banking; hun voorwaarden zijn ook van toepassing.</li>
</ul>

<h2>Zonder garantie</h2>
<p>De app wordt aangeboden "as is", zonder garanties op juistheid, beschikbaarheid of geschiktheid voor een bepaald doel. Voor zover wettelijk toegestaan is LaVega niet aansprakelijk voor schade die voortvloeit uit het gebruik.</p>

<h2>Wijzigingen</h2>
<p>Deze voorwaarden kunnen worden aangepast; de datum bovenaan geeft de laatste versie aan.</p>

<h2>Contact</h2>
<p>Vragen? Mail <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</p>`,
);
