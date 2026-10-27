# Package: staged vs master
 .../2026-10-27-spending-advice/evidence/browser.md |  12 +
 .../2026-10-27-spending-advice/evidence/plan.png   | Bin 0 -> 243979 bytes
 .../2026-10-27-spending-advice/evidence/plan.txt   | 576 +++++++++++++++++++++
 .../evidence/spending-advice.png                   | Bin 0 -> 147841 bytes
 .../evidence/spending-advice.txt                   |  38 ++
 .../sdd/2026-10-27-spending-advice/report.md       |  31 ++
 apps/web/src/copy/plan/plan.test.ts                |  11 +-
 apps/web/src/copy/plan/shared.ts                   |   7 +-
 apps/web/src/copy/plan/shell.ts                    |   6 +-
 apps/web/src/copy/plan/spending.ts                 | 244 ++++++++-
 apps/web/src/plan/sections/SpendingAdvice.tsx      | 229 ++++++++
 apps/web/src/plan/sections/SpendingSection.tsx     |   2 +
 apps/web/src/plan/sections/sections.test.tsx       |  97 ++++
 .../plans/2026-10-27-spending-advice.md            |   8 +
 .../specs/2026-10-27-spending-advice-design.md     |  34 ++
 packages/core/src/plan/compute.ts                  |   2 +-
 packages/core/src/plan/index.ts                    |   2 +
 packages/core/src/plan/profileView.ts              |   3 +
 packages/core/src/plan/spending.test.ts            |  84 ++-
 packages/core/src/plan/spending.ts                 | 120 ++++-
 packages/core/src/plan/spendingAdvice.test.ts      | 197 +++++++
 packages/core/src/plan/spendingAdvice.ts           | 252 +++++++++
 packages/core/src/plan/spendingReferences.test.ts  |  38 ++
 packages/core/src/plan/spendingReferences.ts       | 184 +++++++
 packages/core/src/plan/thresholds.test.ts          |   5 +
 packages/core/src/plan/thresholds.ts               |  17 +-
 packages/core/src/plan/types.ts                    |   1 +
 27 files changed, 2166 insertions(+), 34 deletions(-)
```diff
diff --git a/.superpowers/sdd/2026-10-27-spending-advice/evidence/browser.md b/.superpowers/sdd/2026-10-27-spending-advice/evidence/browser.md
new file mode 100644
index 00000000..4da80275
--- /dev/null
+++ b/.superpowers/sdd/2026-10-27-spending-advice/evidence/browser.md
@@ -0,0 +1,12 @@
+# Browser walk, port 8803, 27 Oct 2026 (headless Playwright, NL)
+Wizard: Samen, child born 2021, synthetic statement ~/Downloads/lavega-voorbeeld-transacties-ing.csv (6 full months Apr-Sep 2026). Script: scratchpad pw/sawalk.mjs.
+
+| Check | Result |
+|---|---|
+| Section no longer "Te weinig gegevens" | chip "OP SCHEMA", 6 months used (plan.txt) |
+| Per-category judgements vs sourced reference | Boodschappen EUR 573 vs 708 Normaal; Eten & drinken EUR 187 vs 291 Laag (spending-advice.txt) |
+| Category without reference says so | "Geen gepubliceerde referentie gevonden, dus niet beoordeeld: Wonen & energie, ..., Transport, ..." |
+| At least one reduction with estimated saving + "Zo is het berekend" | Bezorgmaaltijden: ongeveer EUR 35 per maand (2 orders/month, EUR 70, 50% scenario), calculation expanded |
+| Low-spend line | "Eten & drinken: EUR 187 per maand, het gangbare bedrag is EUR 291." |
+| Sources with links and date | Nibud 2025, CBS 85419NED, CBS 83131NED |
+Honest note: no category was above 125% of the usual amount, so the saving shown is the takeaway scenario, not a reference gap. Screenshots: spending-advice.png, plan.png.
diff --git a/.superpowers/sdd/2026-10-27-spending-advice/evidence/plan.png b/.superpowers/sdd/2026-10-27-spending-advice/evidence/plan.png
new file mode 100644
index 00000000..9fc20937
Binary files /dev/null and b/.superpowers/sdd/2026-10-27-spending-advice/evidence/plan.png differ
diff --git a/.superpowers/sdd/2026-10-27-spending-advice/evidence/plan.txt b/.superpowers/sdd/2026-10-27-spending-advice/evidence/plan.txt
new file mode 100644
index 00000000..a20b6e5e
--- /dev/null
+++ b/.superpowers/sdd/2026-10-27-spending-advice/evidence/plan.txt
@@ -0,0 +1,576 @@
+Jouw plan
+
+Plan per 27 okt 2026
+
+bankgegevens tot 24 okt 2026; profiel bevestigd op 27 okt 2026
+
+Wat LaVega weet
+Aannames
+
+Uit je antwoorden
+Samen
+1 kind (geboortejaar 2021)
+Loondienst
+Freelance / zzp
+Netto inkomen per maand
+Wijzig
+opgegeven, voor jullie samen
+€5.600
+binnengekomen op je gekoppelde rekeningen
+€5.920
+middelste maand: jul 2026
+Uitgaven per maand
+Wijzig
+opgegeven, voor jullie samen
+€2.500 – €3.500
+uitgegeven op je gekoppelde rekeningen
+€4.694
+middelste maand: jul 2026
+
+Staan niet al jullie rekeningen in LaVega, dan is dit bedrag lager.
+
+Vier onderdelen
+
+Deze pagina laat cijfers zien bij vier onderdelen: buffer, schulden, doelen en wat er niet is toegewezen.
+
+Buffer: 8,9 maanden aan vaste lasten
+Schulden: nog niet te berekenen
+Doelen: €20.000
+Niet toegewezen per maand: €767 tot €2.363
+Wat is er veranderd
+
+Dit is je eerste plan. Er is nog niets om mee te vergelijken.
+
+Je maand
+Middelste maand €1.226
+✓
+OP SCHEMA
+CIJFERS
+
+In de middelste maand was de ruimte minstens 10% van je inkomen en geen maand was negatief. Dat percentage is een markering van LaVega zelf, geen regel.
+
+Wat er per maand overblijft
+Middelste maand €1.226
+Laagste maand
+€897
+Middelste maand
+€1.226
+Hoogste maand
+€2.493
+Vaste lasten
+€1.350
+Overige uitgaven
+€3.344
+Spaarquote
+24%
+Waarvan naar eigen spaarrekeningen verplaatst
+€0
+
+Je gaf aan dat je (ook) als zzp'er of ondernemer werkt. Inkomstenbelasting en btw die je zelf afdraagt, zitten niet apart in deze cijfers.
+
+UITLEG
+
+In de afgelopen 3 maanden bleef er per maand tussen €897 en €2.493 over; de middelste maand was €1.226.
+
+Vaste lasten zijn 22,8% van je inkomen; de rest is 56,5%.
+
+Je spaarquote was 24%.
+
+Meer detail
+Dit hielp
+Dit hielp niet
+ZO IS HET BEREKEND
+We nemen de drie meest recente volle maanden van je persoonlijke rekeningen, laten overboekingen tussen eigen rekeningen weg en tellen per maand inkomsten min uitgaven. De middelste van de drie is de middelste maand.
+De vaste lasten zijn het bedrag uit je profiel: woonlasten plus de vaste lasten die je hebt bevestigd. Het is hetzelfde cijfer als bij Wat LaVega weet.
+Overige uitgaven zijn de uitgaven van de middelste maand min de vaste lasten.
+Het bedrag dat naar je eigen spaarrekeningen ging, gemiddeld over de gebruikte maanden.
+Per maand: wat er overbleef (inkomsten min uitgaven; overboekingen naar je eigen rekeningen tellen niet als uitgave), gedeeld door het inkomen van die maand. De spaarquote is het gemiddelde van die maanden. Het bedrag dat naar je eigen spaarrekeningen ging, staat ernaast en wordt er niet nog eens bij opgeteld.
+BRONNEN
+Buffer
+8,9 maanden aan vaste lasten
+✓
+OP SCHEMA
+CIJFERS
+
+Je buffer is gelijk aan of groter dan je eigen streefwaarde.
+
+Direct beschikbaar spaargeld
+€12.000
+Vaste lasten
+€1.350
+Buffer voor inkomen
+8,9 maanden aan vaste lasten
+Jouw streefwaarde
+3 maanden
+Verschil met je streefwaarde
+0 maanden (€0)
+Buffer voor grote kosten
+–
+
+3 maanden vaste lasten is €4.050.
+
+Je gaf aan dat een deel van je inkomen kan wisselen. Je buffer is hier gemeten in maanden vaste lasten.
+
+JOUW AANNAMES
+Jouw cijfers
+Jouw streefwaarde voor de buffer, in maanden vaste lasten
+Opslaan
+
+Een getal van 0 tot en met 60, met hooguit één cijfer achter de komma.
+
+Aantal maanden waarover je de buffer aanvult
+Opslaan
+
+Een heel getal van 1 tot en met 120. Het telt mee in wat niet is toegewezen.
+
+Uitkomst van een rekenhulp voor een buffer voor grote kosten, in euro
+Opslaan
+
+Het bedrag dat een rekenhulp je gaf. LaVega rekent dit niet zelf uit.
+
+UITLEG
+
+Je hebt 8,9 maanden aan vaste lasten gespaard; je streefwaarde is 3, die heb je bereikt.
+
+Meer detail
+Dit hielp
+Dit hielp niet
+ZO IS HET BEREKEND
+Direct beschikbaar spaargeld is de som van je persoonlijke spaar- en betaalrekeningen in euro, zonder rekeningen die aan een doel zijn gekoppeld. Als er geen saldo bekend is, gebruiken we het bedrag dat je zelf hebt ingevuld en markeren we dat als ingevuld.
+Maanden aan buffer is het spaargeld gedeeld door je vaste lasten per maand.
+Het verschil is je streefwaarde min de maanden die je hebt, in maanden en in euro (maanden maal je vaste lasten).
+BRONNEN
+Schulden
+–
+?
+TE WEINIG GEGEVENS
+CIJFERS
+
+Bij minstens één schuld ontbreekt de rente, dus de kosten zijn niet te berekenen.
+
+De rente van een schuld ontbreekt. De schuld staat in de lijst, maar haar kosten zijn niet berekend en er is geen rente aangenomen. Er is niets geschat.
+
+Vul het cijfer in
+
+DUO: de rente ontbreekt, dus de kosten zijn niet berekend.
+
+De rente ontbreekt, dus er is geen einddatum berekend.
+
+studielening (DUO)
+
+Rente per jaar bij DUO, in procent
+Opslaan
+
+Het percentage uit de voorwaarden van de schuld, bijvoorbeeld 4,5.
+
+Openstaand bedrag bij DUO, in euro
+Opslaan
+
+Het bedrag dat nu nog openstaat.
+
+Schulden bij andere banken of privéleningen zijn voor LaVega niet zichtbaar. Geen schuld te zien betekent dus niet dat er geen schuld is.
+
+JOUW AANNAMES
+Jouw cijfers
+Extra per maand bij DUO, in euro
+Opslaan
+
+Een bedrag bovenop je huidige betaling. Het laat zien wat dat verandert.
+
+UITLEG
+
+DUO: de rente ontbreekt, dus de kosten zijn niet berekend.
+
+Meer detail
+Dit hielp
+Dit hielp niet
+ZO IS HET BEREKEND
+BRONNEN
+Uitgaven per categorie
+sep 2026: €4.334
+✓
+OP SCHEMA
+CIJFERS
+
+Je hebt geen eigen grenzen ingesteld.
+
+Hoog of laag, per categorie
+
+Gemiddeld per maand over de laatste 6 volle maanden, naast het gangbare bedrag voor een stel met 1 kind.
+
+CATEGORIE	JIJ, PER MAAND	GANGBAAR BEDRAG	OORDEEL	VERLOOP
+BOODSCHAPPEN	€573	€708	Normaal	Lager (€581 naar €565)
+ETEN & DRINKEN	€187	€291	Laag	Gelijk (€189 naar €185)
+
+Hoog is meer dan 125% van het gangbare bedrag, laag is minder dan 75%. Die grenzen zijn van LaVega zelf; de bronnen geven gemiddelden, geen grenzen.
+
+Verloop zet de eerste helft van de maanden naast de tweede helft, per maand gemiddeld.
+
+Geen gepubliceerde referentie gevonden, dus niet beoordeeld: Wonen & energie, onbekend, Verzekeringen, Transport, Belastingen & overheid, Abonnementen, Online shopping, Gezondheid, Entertainment.
+
+Het Nibud-minimum is berekend voor een voorbeeldgezin met kinderen van 8 jaar.
+
+Zo kun je minder uitgeven
+
+Gerangschikt naar wat het per maand oplevert. Het zijn schattingen: de besparing is het verschil met het gangbare bedrag, geen belofte.
+
+Bezorgmaaltijden: ongeveer €35 per maand
+
+Je bestelde gemiddeld 2 keer per maand bij een bezorgdienst, samen €70 per maand (uit je eigen transacties). Bestel je 50% minder, dan scheelt dat ongeveer €35 per maand. Die 50% is een rekenvoorbeeld van LaVega, geen meting.
+
+Zo is het berekend
+
+Bezorgdiensten (Thuisbezorgd, Uber Eats en dergelijke) in je eigen transacties: €70 per maand gemiddeld. 50% daarvan = €35 per maand. Er is geen referentiebedrag voor bezorgmaaltijden gebruikt.
+
+Hier geef je weinig uit
+
+Eten & drinken: €187 per maand, het gangbare bedrag is €291.
+
+Bronnen voor de vergelijking
+Nibud minimumvoorbeeldbegrotingen, juli 2025 (overgenomen op 27 okt 2026)
+CBS StatLine 85419NED, Bestedingen huishoudens (budgetonderzoek 2020) (overgenomen op 27 okt 2026)
+CBS StatLine 83131NED, Consumentenprijzen (2015=100), jaargemiddelde 2020 en 2025 (overgenomen op 27 okt 2026)
+
+Het CBS-budgetonderzoek is van 2020, het laatst gepubliceerde; de bedragen zijn naar 2025-prijzen omgerekend en op ongeveer 100 euro per jaar afgerond. Het CBS-gemiddelde voor gezinnen telt alle gezinnen met kinderen onder de 18, ook die met meer kinderen; voor één kind ligt het echte gangbare bedrag dus eerder iets lager.
+
+CATEGORIE	VORIGE MAAND	GEM. 3 MAANDEN	MEDIAAN	PLAATS BINNEN JE EIGEN MAANDEN	GRENS
+ABONNEMENTEN	€78	€78	€78	–	–
+BELASTINGEN & OVERHEID	€128	€128	€128	–	–
+BOODSCHAPPEN	€527	€565	€580	–	–
+ENTERTAINMENT	€32	€32	€32	–	–
+ETEN & DRINKEN	€196	€185	€189	–	–
+GEZONDHEID	€49	€48	€51	–	–
+ONBEKEND	€574	€498	€493	–	–
+ONLINE SHOPPING	€78	€64	€60	–	–
+TRANSPORT	€213	€198	€190	–	–
+TUSSEN PERSONEN	€640	€640	€640	–	–
+VERZEKERINGEN	€303	€303	€303	–	–
+WONEN & ENERGIE	€1.516	€1.516	€1.516	–	–
+
+De kolom "Plaats binnen je eigen maanden" heeft 7 volle maanden nodig; tot dan blijft die leeg.
+
+JOUW AANNAMES
+Jouw cijfers
+Jouw grens voor Abonnementen per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor Belastingen & overheid per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor Boodschappen per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor Entertainment per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor Eten & drinken per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor Gezondheid per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor onbekend per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor Online shopping per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor Transport per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor Tussen personen per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor Verzekeringen per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+Jouw grens voor Wonen & energie per maand, in euro
+Opslaan
+
+Je eigen bedrag per maand. Het wordt vergeleken met de uitgaven van de laatste maanden.
+
+UITLEG
+
+De kolom "Plaats binnen je eigen maanden" heeft 7 volle maanden nodig; tot dan blijft die leeg.
+
+Bij Wonen & energie gaf je vorige maand €1.516 uit; je gewone maand is €1.516.
+
+Bij Tussen personen gaf je vorige maand €640 uit; je gewone maand is €640.
+
+Bij onbekend gaf je vorige maand €574 uit; je gewone maand is €493.
+
+Meer detail
+Dit hielp
+Dit hielp niet
+ZO IS HET BEREKEND
+We tellen per categorie de uitgaven van je persoonlijke rekeningen per volle kalendermaand, zonder overboekingen tussen eigen rekeningen en zonder regels in een andere valuta.
+De gewone maand is de middelste waarde van de volle maanden in de laatste twaalf. Maanden zonder gegevens tellen niet mee.
+Per categorie nemen we het gemiddelde van de laatste volle maanden en zetten dat naast het gangbare bedrag voor jouw huishouden. Boven 125% is hoog, onder 75% is laag. Zonder gepubliceerde referentie beoordelen we niet.
+Bij bezorgmaaltijden nemen we je eigen uitgave bij bezorgdiensten en rekenen met 50% minder. Dat percentage is een rekenvoorbeeld, geen meting.
+BRONNEN
+Abonnementen
+€121 per maand
+✓
+OP SCHEMA
+CIJFERS
+
+Er is geen prijsverhoging gezien in de laatste twaalf maanden en geen twee abonnementen zijn in dezelfde categorie ingedeeld.
+
+Totaal, Per maand
+€121
+Totaal, Per jaar
+€1.458
+
+Basic-Fit Nederland
+
+Per maand
+€29,99
+Per jaar
+€360
+Maanden actief
+7
+
+Gebruik onbekend.
+
+Houden
+Bekijken
+Opzeggen
+Deze maand gebruikt
+
+Netflix International BV
+
+Per maand
+€13,99
+Per jaar
+€168
+Maanden actief
+7
+
+Gebruik onbekend.
+
+Houden
+Bekijken
+Opzeggen
+Deze maand gebruikt
+
+Simyo
+
+Per maand
+€15,00
+Per jaar
+€180
+Maanden actief
+7
+
+Gebruik onbekend.
+
+Houden
+Bekijken
+Opzeggen
+Deze maand gebruikt
+
+Ziggo Services BV
+
+Per maand
+€62,50
+Per jaar
+€750
+Maanden actief
+7
+
+Gebruik onbekend.
+
+Houden
+Bekijken
+Opzeggen
+Deze maand gebruikt
+
+Een abonnement wordt herkend na meerdere betalingen met hetzelfde bedrag en ritme.
+
+5 vaste lasten zijn hier niet meegeteld: Centraal Beheer, Kinderopvang Het Zonnetje, Vattenfall Klantenservice, Vitens NV, Zilveren Kruis Zorgverzekeringen. Ze tellen alleen mee in je vaste lasten als je ze in je profiel hebt bevestigd.
+
+UITLEG
+
+4 abonnementen herkend: samen €121 per maand, €1.458 per jaar.
+
+Meer detail
+Dit hielp
+Dit hielp niet
+ZO IS HET BEREKEND
+We zoeken terugkerende betalingen met hetzelfde bedrag en ritme in je persoonlijke rekeningen. Regels in een andere valuta en afbetalingen aan een geldverstrekker tellen niet mee.
+Het bedrag per maand maal twaalf is het bedrag per jaar.
+Kaarten en punten
+€13.692 aan uitgaven die met een kaart te betalen zijn
+?
+TE WEINIG GEGEVENS
+CIJFERS
+Jouw kaarten
+Creditcards
+American Express Gold Card
+Jaarlijkse kosten: €240,00 (€20,00 per maand)
+gecontroleerd op 4 jul 2024, bron
+voorwaarden
+Opslag buitenlandse valuta: 2,5%
+gecontroleerd op 1 mrt 2022, bron
+voorwaarden
+Wisselkoersopslag op het omgewisselde bedrag in euro, voor transacties (en terugbetalingen) die niet in euro zijn uitgevoerd; bij omrekening via Amerikaanse dollars wordt slechts eenmaal een wisselkoersopslag in rekening gebracht; als u een derde partij (bijvoorbeeld het kaartaccepterende bedrijf) toestaat de transactie vóór verwerking in euro's om te zetten, brengen wij geen wisselkoersopslag in rekening. Geldt volgens de Overeenkomst voor de American Express Consumenten Kaarthouders (per maart 2022).
+Punten per euro: 1
+gecontroleerd op 20 aug 2026, bron
+voorwaarden
+
+Deze kaarten staan niet in je bankgegevens. Zonder uitgaven op de kaart is er geen nettowaarde te berekenen. Er is niets geschat.
+
+Betaalpassen
+Revolut Standard betaalpas
+Jaarlijkse kosten: niet bekend
+Opslag buitenlandse valuta: 1%
+gecontroleerd op 19 jul 2025, bron
+voorwaarden
+Geldt alleen boven de wissellimiet van het Standard-plan: 'Standard: wissellimiet van EUR 1.000 per maand. Daarna zijn er fair usage-kosten van 1% per geldwissel van toepassing.' Binnen de limiet en op weekdagen (tussen 18:00 uur op zondag en 17:00 uur op vrijdag, New York tijd) gelden geen kosten; bij wisselen in het weekend geldt een kost van 1%.
+
+Ook opgegeven, staat hieronder bij je rekeningen: ING betaalpas
+
+Totaal €240,00 per jaar aan kaartkosten. 1 kaart zonder bekende kosten telt niet mee.
+
+De volgorde is op naam. Elke kolom is te sorteren; geen rij staat voorop.
+
+Kaart	Jaarkosten	Cashback	Opslag bij andere valuta	Punten per euro	Punten verlopen	Overdrachtsverhouding	Verzekering
+ING (JOUW KAART)	onbekend	0%
+aangenomen: een gewone kaart zonder cashback
+	1,4%
+per 15 jun 2026
+	onbekend	onbekend	onbekend	onbekend
+
+Het aandeel in de jaarkosten telt alleen de 6 maanden waarover gegevens zijn. Er is niets doorgetrokken naar een heel jaar.
+
+ING: de cashback is onbekend, dus er is geen nettowaarde berekend.
+
+ING: het bedrag waarbij de jaarkosten zijn terugverdiend is niet te berekenen.
+
+UITLEG
+
+Over 6 maanden was €13.692 aan uitgaven met een kaart te betalen.
+
+ING: de cashback is onbekend, dus er is geen nettowaarde berekend.
+
+Meer detail
+Dit hielp
+Dit hielp niet
+ZO IS HET BEREKEND
+Het totaal van je uitgaven van de laatste volle maanden (hooguit 12) die met een kaart te betalen zijn, in euro, zonder huur, hypotheek, belasting, verzekeringen, aflossingen en eigen overboekingen en zonder regels in een andere valuta. Er is niets doorgetrokken naar een heel jaar.
+De opbrengst is het cashbackpercentage van de kaart over die uitgaven, alsof alles op die kaart ging.
+Het aandeel in de jaarkosten is de jaarkosten maal het aantal maanden met gegevens, gedeeld door twaalf.
+De nettowaarde is de opbrengst min het aandeel in de jaarkosten. Is een deel onbekend, dan is er geen nettowaarde.
+BRONNEN
+Doelen
+€767 tot €2.363 per maand niet toegewezen
+✓
+OP SCHEMA
+CIJFERS
+
+Bij elk doel met een einddatum is het gespaarde bedrag gelijk aan of hoger dan het schema in een rechte lijn.
+
+Je ruimte van €897 tot €2.493 per maand, min de maandelijkse aanvulling van je buffer (€0) en min wat je doelen bij 0% rendement nodig hebben (€130, een rekensom van LaVega zelf; je hebt zelf niets gepland). Per maand is €767 tot €2.363 niet toegewezen.
+
+Draagkracht uit je cijfers (schaal 1 tot 5): 5. Risicotolerantie uit je antwoorden (schaal 1 tot 5): 4.
+
+Deze twee liggen dicht bij elkaar.
+
+Studie kind: €0 van €20.000 gespaard (0%).
+
+Het ingevulde bedrag geldt per 27 okt 2026. Het wordt niet bijgewerkt tot je het opnieuw invult.
+
+Het verschil met het doel is €20.000.
+
+Het gespaarde bedrag is gelijk aan of hoger dan het schema in een rechte lijn van €0 voor vandaag.
+
+Het schema loopt in een rechte lijn van de stand op 27 okt 2026 naar het doelbedrag op 1 sep 2039.
+
+Voor dit doel haalt €130 per maand bij 0% het doel op 1 sep 2039.
+
+Voor dit doel haalt €114 per maand bij 2% het doel op 1 sep 2039.
+
+Voor dit doel haalt €100 per maand bij 4% het doel op 1 sep 2039.
+
+Voor dit doel haalt €87 per maand bij 6% het doel op 1 sep 2039.
+
+JOUW AANNAMES
+Jouw cijfers
+Je gegevens bij Studie kind
+
+Rekeningen die bij dit doel horen
+
+NL91INGB0001234567 (ING, EUR)
+Gespaard voor Studie kind tot nu toe, in euro
+Opslaan
+
+Wordt gebruikt zolang er geen rekening aan dit doel is gekoppeld.
+
+Wat je per maand voor Studie kind opzij wilt zetten, in euro
+Opslaan
+
+Jouw eigen bedrag. Het telt mee in wat per maand niet is toegewezen.
+
+UITLEG
+
+Je ruimte van €897 tot €2.493 per maand, min de maandelijkse aanvulling van je buffer (€0) en min wat je doelen bij 0% rendement nodig hebben (€130, een rekensom van LaVega zelf; je hebt zelf niets gepland). Per maand is €767 tot €2.363 niet toegewezen.
+
+Studie kind: €0 van €20.000 gespaard (0%).
+
+Meer detail
+Dit hielp
+Dit hielp niet
+ZO IS HET BEREKEND
+Het gespaarde bedrag is de som van de gekoppelde rekeningen in euro. Zonder gekoppelde rekening is het het bedrag dat jij hebt ingevuld. Een rekening die aan meer doelen hangt, staat bij elk doel; de totalen tellen haar één keer.
+Het maandbedrag waarmee het gespaarde bedrag het doel bereikt in de resterende maanden: bij 0% is dat het verschil gedeeld door de maanden, bij de andere rendementen met maandelijkse rente-op-rente en inleg aan het einde van de maand.
+Het schema in een rechte lijn loopt van de stand op de startdatum, het gespaarde bedrag op de dag dat het voor het eerst of voor het laatst is vastgelegd, naar het doelbedrag op de einddatum. Het gespaarde bedrag wordt vergeleken met het punt van vandaag op die lijn.
+De ruimte per maand (laagste en hoogste) min de maandelijkse aanvulling van de buffer min het maandbedrag van alle doelen. Voor een doel is dat het bedrag dat jij zelf hebt gepland; heb je niets gepland, dan is het wat het doel bij 0% rendement nodig heeft, een rekensom van LaVega zelf. Dezelfde aftrekposten gaan van beide uiteinden af. Kan een aftrekpost niet worden berekend, dan stopt de regel en staat erbij welke.
+Een voorbeeld met vaste aannames
+
+Een illustratie met vermelde aannames, geen voorspelling en geen keuze voor jou.
+
+€100 per maand gedurende 18 jaar (€21.600 ingelegd). Rendement vóór kosten 2%, 4% en 6%; kosten 0,2% en 1,5% per jaar. Maandelijkse rente-op-rente, inleg aan het einde van de maand, vast rendement, geen belasting, geen inflatie.
+
+RENDEMENT VÓÓR KOSTEN / KOSTEN PER JAAR	0,2%	1,5%
+2%	€25.487
+Bij 2% rendement en 0,2% kosten per jaar is het eindbedrag €25.487.
+	€22.597
+Bij 2% rendement en 1,5% kosten per jaar is het eindbedrag €22.597.
+
+4%	€30.936
+Bij 4% rendement en 0,2% kosten per jaar is het eindbedrag €30.936.
+	€27.244
+Bij 4% rendement en 1,5% kosten per jaar is het eindbedrag €27.244.
+
+6%	€37.933
+Bij 6% rendement en 0,2% kosten per jaar is het eindbedrag €37.933.
+	€33.187
+Bij 6% rendement en 1,5% kosten per jaar is het eindbedrag €33.187.
+
+Deze pagina geeft informatie en uitleg. Het is geen financieel advies en LaVega kiest geen producten voor je.
+
+Laatst berekend op 27 okt 2026
+
+Nu opnieuw berekenen
\ No newline at end of file
diff --git a/.superpowers/sdd/2026-10-27-spending-advice/evidence/spending-advice.png b/.superpowers/sdd/2026-10-27-spending-advice/evidence/spending-advice.png
new file mode 100644
index 00000000..eaa79953
Binary files /dev/null and b/.superpowers/sdd/2026-10-27-spending-advice/evidence/spending-advice.png differ
diff --git a/.superpowers/sdd/2026-10-27-spending-advice/evidence/spending-advice.txt b/.superpowers/sdd/2026-10-27-spending-advice/evidence/spending-advice.txt
new file mode 100644
index 00000000..4a729364
--- /dev/null
+++ b/.superpowers/sdd/2026-10-27-spending-advice/evidence/spending-advice.txt
@@ -0,0 +1,38 @@
+Hoog of laag, per categorie
+
+Gemiddeld per maand over de laatste 6 volle maanden, naast het gangbare bedrag voor een stel met 1 kind.
+
+CATEGORIE	JIJ, PER MAAND	GANGBAAR BEDRAG	OORDEEL	VERLOOP
+BOODSCHAPPEN	€573	€708	Normaal	Lager (€581 naar €565)
+ETEN & DRINKEN	€187	€291	Laag	Gelijk (€189 naar €185)
+
+Hoog is meer dan 125% van het gangbare bedrag, laag is minder dan 75%. Die grenzen zijn van LaVega zelf; de bronnen geven gemiddelden, geen grenzen.
+
+Verloop zet de eerste helft van de maanden naast de tweede helft, per maand gemiddeld.
+
+Geen gepubliceerde referentie gevonden, dus niet beoordeeld: Wonen & energie, onbekend, Verzekeringen, Transport, Belastingen & overheid, Abonnementen, Online shopping, Gezondheid, Entertainment.
+
+Het Nibud-minimum is berekend voor een voorbeeldgezin met kinderen van 8 jaar.
+
+Zo kun je minder uitgeven
+
+Gerangschikt naar wat het per maand oplevert. Het zijn schattingen: de besparing is het verschil met het gangbare bedrag, geen belofte.
+
+Bezorgmaaltijden: ongeveer €35 per maand
+
+Je bestelde gemiddeld 2 keer per maand bij een bezorgdienst, samen €70 per maand (uit je eigen transacties). Bestel je 50% minder, dan scheelt dat ongeveer €35 per maand. Die 50% is een rekenvoorbeeld van LaVega, geen meting.
+
+Zo is het berekend
+
+Bezorgdiensten (Thuisbezorgd, Uber Eats en dergelijke) in je eigen transacties: €70 per maand gemiddeld. 50% daarvan = €35 per maand. Er is geen referentiebedrag voor bezorgmaaltijden gebruikt.
+
+Hier geef je weinig uit
+
+Eten & drinken: €187 per maand, het gangbare bedrag is €291.
+
+Bronnen voor de vergelijking
+Nibud minimumvoorbeeldbegrotingen, juli 2025 (overgenomen op 27 okt 2026)
+CBS StatLine 85419NED, Bestedingen huishoudens (budgetonderzoek 2020) (overgenomen op 27 okt 2026)
+CBS StatLine 83131NED, Consumentenprijzen (2015=100), jaargemiddelde 2020 en 2025 (overgenomen op 27 okt 2026)
+
+Het CBS-budgetonderzoek is van 2020, het laatst gepubliceerde; de bedragen zijn naar 2025-prijzen omgerekend en op ongeveer 100 euro per jaar afgerond. Het CBS-gemiddelde voor gezinnen telt alle gezinnen met kinderen onder de 18, ook die met meer kinderen; voor één kind ligt het echte gangbare bedrag dus eerder iets lager.
\ No newline at end of file
diff --git a/.superpowers/sdd/2026-10-27-spending-advice/report.md b/.superpowers/sdd/2026-10-27-spending-advice/report.md
new file mode 100644
index 00000000..803d7618
--- /dev/null
+++ b/.superpowers/sdd/2026-10-27-spending-advice/report.md
@@ -0,0 +1,31 @@
+# Spending advice: report (27 Oct 2026)
+
+## Built
+Jouw plan "Uitgaven per categorie" now judges each category high / normal / low against a sourced reference for the household (Alleen/Samen, children under 18), ranks ways to spend less by euros per month, shows the trend, lists where spending is low, and says which categories have no reference.
+
+## Why "Te weinig gegevens" (and whether it was right)
+Synthetic statement = 6 full months (Apr-Sep). The whole section was gated on 7 months (`MIN_HISTORY_PERIODS + 1`), a need of the percentile column only. Not right. Section now gated on 3 months (`judgeMinMonths`); percentile column still waits for 7. Two old tests (5 and 6 months expected not-enough-data) were rewritten to 2 months and "6 months judges".
+
+## Decisions
+1. Reference = two sourced layers. Nibud minimumvoorbeeldbegrotingen jul 2025 (food, clothing; a social-minimum floor, used to warn that low can be below the minimum) and CBS budget survey 2020 (85419NED) moved to 2025 prices with CBS CPI (83131NED) of the same category = "usual amount". Covered: Boodschappen, Kleding & winkelen, Eten & drinken. Everything else says "no reference". Every figure also exported as a PublicFact (value, URL, date 2026-10-27).
+2. High > 125%, low < 75% of usual: LaVega's own cut-offs, stated on the page.
+3. Saving = gap to usual amount; overlap subscription = cheapest overlapping one; takeaway tip = 50% of delivery spend, labelled a worked example (no reference exists). Takeaway context also attached to a high eating-out tip.
+4. Income level NOT used: CBS publishes no type x income table; multiplying two marginals would invent a figure. Open question for owner.
+
+## Files
+Core: packages/core/src/plan/{spendingReferences,spendingAdvice}.ts (+tests), spending.ts, thresholds.ts, types.ts, profileView.ts (householdKind), compute.ts (subs passed in), index.ts.
+Web: apps/web/src/plan/sections/SpendingAdvice.tsx, SpendingSection.tsx, copy/plan/{spending,shared,shell}.ts, tests plan.test.ts, sections.test.tsx.
+Docs: docs/superpowers/specs/2026-10-27-spending-advice-design.md, plans/2026-10-27-spending-advice.md.
+
+## Evidence
+- RED then GREEN: spendingAdvice tests failed (module missing), then 15 passed; spending integration tests failed (no `advice`), then passed; takeaway-frequency test failed, then passed. Exception: spendingReferences.ts was written before its test (test passed first run, no RED).
+- Gate: `pnpm test --continue` all packages green (core 1811, web 1789); `pnpm typecheck --force` 9/9; `pnpm lint` clean. Plain `pnpm test` once failed on adapters import-boundaries (5 s timeout under load); passes alone (0.3 s) and in the --continue run.
+- Browser: see evidence/browser.md.
+
+## Open / known gaps
+- verifiedBy on facts is "claude-agent (owner check pending)": owner should confirm figures.
+- CBS data is 2020 (next survey late 2027); family average covers all kids counts, so for 1 child it overstates usual (disclosed on page).
+- Nibud example children are 8 / 8+13 / 11+13+15; the child born 2021 is 5 (disclosed).
+- With the synthetic data nothing is "high", so the acceptance recommendation is the takeaway scenario, not a reference gap.
+- "onbekend" appears lowercase in the no-reference list.
+- Fixed costs not judged. No baseline browser screenshot of the old section (not captured before changes).
diff --git a/apps/web/src/copy/plan/plan.test.ts b/apps/web/src/copy/plan/plan.test.ts
index ffcecabf..e7911a6c 100644
--- a/apps/web/src/copy/plan/plan.test.ts
+++ b/apps/web/src/copy/plan/plan.test.ts
@@ -255,16 +255,19 @@ const spendRow = (n: number, over: Partial<SpendHistoryRow> = {}): SpendHistoryR
   overLimitMonths: 2,
   ...over,
 });
 
 const spendingProbes = (): SpendingFigures[] => {
   const base = {
     externalBenchmark: null,
     budgetAdviceLink: "nibud-persoonlijk-budgetadvies" as const,
+    judgeable: true,
+    household: { kind: "together" as const, kids: 1 },
+    advice: { judgements: [], recommendations: [], low: [] },
   };
   const out: SpendingFigures[] = [
     { ...base, months: 0, firstMonth: null, lastMonth: null, excludedForeignCount: 0, rows: [] },
   ];
   for (const n of SPREAD)
     out.push({
       ...base,
       months: 7,
@@ -1174,24 +1177,24 @@ describe("plan copy: review fixes", () => {
   test("exhaustiveness is also checked at build time", () => {
     expect(REASON_KEYS_ARE_ALL_COVERED).toBe(true);
     expect(MISSING_KINDS_ARE_ALL_COVERED).toBe(true);
   });
 
   test.each(LOCALES)("%s: spending says the number core needs, not a literal six", (l) => {
     expect(PLAN_NUMBERS.spendingMonths).toBe(MIN_HISTORY_PERIODS + 1);
     const c = spendingCopy[l];
-    const texts = [
+    const percentileTexts = [c.needsSixMonths, c.percentileReason["te-weinig-geschiedenis"]];
+    for (const t of percentileTexts) expect(t).toContain(String(MIN_HISTORY_PERIODS + 1));
+    const judgeTexts = [
       c.reasons["history-short-6m"],
-      c.needsSixMonths,
-      c.percentileReason["te-weinig-geschiedenis"],
       c.empty["history-6m"],
       planShellCopy[l].missing["history-6m"],
     ];
-    for (const t of texts) expect(t).toContain(String(MIN_HISTORY_PERIODS + 1));
+    for (const t of judgeTexts) expect(t).toContain(String(PLAN_NUMBERS.judgeMonths));
     expect(c.howCalculated["spend-percentile"]).toContain(String(MIN_HISTORY_PERIODS));
   });
 
   test("no template carries a threshold as a literal (they come from core through PLAN_NUMBERS)", () => {
     const dir = join(__dirname);
     const files = readdirSync(dir).filter(
       (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "wording.ts",
     );
diff --git a/apps/web/src/copy/plan/shared.ts b/apps/web/src/copy/plan/shared.ts
index bf3d92de..d822e8bb 100644
--- a/apps/web/src/copy/plan/shared.ts
+++ b/apps/web/src/copy/plan/shared.ts
@@ -88,16 +88,21 @@ export function planFmt(locale: Locale): PlanFmt {
 /** Every cut-off the copy mentions, read from core. No literal number of this
  *  kind may be written in a template: change it in core and the copy follows. */
 export const PLAN_NUMBERS = {
   /** Earlier full months a percentile needs. */
   earlierMonths: MIN_HISTORY_PERIODS,
   /** Full months before spending can be compared with the user's own history
    *  (the earlier months plus the latest one). */
   spendingMonths: MIN_HISTORY_PERIODS + 1,
+  /** Full months before categories are judged against a reference. */
+  judgeMonths: PLAN_THRESHOLDS.spending.judgeMinMonths,
+  highAbovePct: Math.round(PLAN_THRESHOLDS.spending.highAbove * 100),
+  lowBelowPct: Math.round(PLAN_THRESHOLDS.spending.lowBelow * 100),
+  takeawayCutPct: Math.round(PLAN_THRESHOLDS.spending.takeawayCutShare * 100),
   historyDays: PLAN_THRESHOLDS.month.history.minDays,
   subsDays: PLAN_THRESHOLDS.subscriptions.minDays,
   roomShare: PLAN_THRESHOLDS.month.roomShareOnTrack,
   overLimitMonths: PLAN_THRESHOLDS.spending.overLimitMonths,
   betterCardMargin: PLAN_THRESHOLDS.cards.betterCardMargin,
   cardHorizonMonths: PLAN_THRESHOLDS.cards.horizonMonths,
   priceIncreasePct: PRICE_INCREASE_MIN_PCT,
   priceIncreaseCents: PRICE_INCREASE_MIN_CENTS,
@@ -122,17 +127,17 @@ export type DebtsReasonKey = Extract<
   | "debt-no-payments"
   | "debt-payments"
   | "debt-payment-below-interest"
   | "debt-rate-missing"
   | "debts-not-asked"
 >;
 export type SpendingReasonKey = Extract<
   StatusReasonKey,
-  "within-limits" | "no-limits" | "over-limit" | "history-short-6m" | "data-stale"
+  "within-limits" | "no-limits" | "over-limit" | "above-reference" | "history-short-6m" | "data-stale"
 >;
 export type SubsReasonKey = Extract<
   StatusReasonKey,
   "clean" | "price-increase" | "overlap" | "none-short-history"
 >;
 export type CardsReasonKey = Extract<
   StatusReasonKey,
   | "no-better-card"
diff --git a/apps/web/src/copy/plan/shell.ts b/apps/web/src/copy/plan/shell.ts
index f872487f..d0727d5c 100644
--- a/apps/web/src/copy/plan/shell.ts
+++ b/apps/web/src/copy/plan/shell.ts
@@ -179,17 +179,17 @@ const nl: PlanShellCopy = {
     "on-track": { word: "Op schema", symbol: "✓" },
     attention: { word: "Aandacht", symbol: "!" },
     "not-enough-data": { word: "Te weinig gegevens", symbol: "?" },
   },
   missing: {
     "bank-data": "Banktransacties",
     "history-60d": `Minstens ${PLAN_NUMBERS.historyDays} dagen transacties`,
     "history-90d": `Minstens ${PLAN_NUMBERS.subsDays} dagen transacties`,
-    "history-6m": `Minstens ${PLAN_NUMBERS.spendingMonths} volle maanden transacties`,
+    "history-6m": `Minstens ${PLAN_NUMBERS.judgeMonths} volle maanden transacties`,
     "savings-balance": "Een spaarsaldo",
     "fixed-costs": "Vaste lasten",
     "buffer-target": "Je eigen streefbuffer",
     "debt-rate": "De rente van een schuld",
     "debt-balance": "Het openstaande bedrag van een schuld",
     debts: "Het antwoord op de vraag naar schulden",
     "account-stale": "Recente gegevens van een rekening",
     cards: "Een kaart",
@@ -263,16 +263,17 @@ const nl: PlanShellCopy = {
     fixed_share: "Aandeel vaste lasten in je inkomen",
     savings_rate: "Spaarquote",
     spend_months: "Maanden met uitgaven",
     spend_first_month: "Eerste maand met uitgaven",
     spend_last_month: "Laatste maand met uitgaven",
     spend_foreign_excluded: "Uitgaven in een andere valuta, niet meegeteld",
     spend_last_month_total: "Uitgaven in de laatste maand",
     spend_categories_over_limit: "Categorieën boven je eigen grens",
+    spend_saving_month: "Geschatte besparing per maand",
     sub_count: "Aantal abonnementen",
     sub_total_month: "Abonnementen per maand",
     sub_total_year: "Abonnementen per jaar",
     sub_whatif_year: "Abonnementen per jaar zonder de gemarkeerde",
     sub_coverage_days: "Dagen aan transacties voor abonnementen",
     sub_foreign_excluded: "Abonnementen in een andere valuta, niet meegeteld",
     sub_fixed_excluded: "Vaste lasten die geen abonnement zijn, niet meegeteld",
   },
@@ -353,17 +354,17 @@ const en: PlanShellCopy = {
     "on-track": { word: "On track", symbol: "✓" },
     attention: { word: "Attention", symbol: "!" },
     "not-enough-data": { word: "Not enough data", symbol: "?" },
   },
   missing: {
     "bank-data": "Bank transactions",
     "history-60d": `At least ${PLAN_NUMBERS.historyDays} days of transactions`,
     "history-90d": `At least ${PLAN_NUMBERS.subsDays} days of transactions`,
-    "history-6m": `At least ${PLAN_NUMBERS.spendingMonths} full months of transactions`,
+    "history-6m": `At least ${PLAN_NUMBERS.judgeMonths} full months of transactions`,
     "savings-balance": "A savings balance",
     "fixed-costs": "Fixed costs",
     "buffer-target": "Your own buffer target",
     "debt-rate": "The interest rate of a debt",
     "debt-balance": "The balance of a debt",
     debts: "The answer to the question about debts",
     "account-stale": "Recent data from an account",
     cards: "A card",
@@ -437,16 +438,17 @@ const en: PlanShellCopy = {
     fixed_share: "Share of income going to fixed costs",
     savings_rate: "Savings rate",
     spend_months: "Months of spending",
     spend_first_month: "First month of spending",
     spend_last_month: "Last month of spending",
     spend_foreign_excluded: "Spending in another currency, not counted",
     spend_last_month_total: "Spending in the last month",
     spend_categories_over_limit: "Categories over your own limit",
+    spend_saving_month: "Estimated saving per month",
     sub_count: "Number of subscriptions",
     sub_total_month: "Subscriptions per month",
     sub_total_year: "Subscriptions per year",
     sub_whatif_year: "Subscriptions per year without the flagged ones",
     sub_coverage_days: "Days of transactions behind the subscriptions",
     sub_foreign_excluded: "Subscriptions in another currency, not counted",
     sub_fixed_excluded: "Fixed costs that are not subscriptions, not counted",
   },
diff --git a/apps/web/src/copy/plan/spending.ts b/apps/web/src/copy/plan/spending.ts
index 7719b865..fd3df176 100644
--- a/apps/web/src/copy/plan/spending.ts
+++ b/apps/web/src/copy/plan/spending.ts
@@ -1,22 +1,30 @@
-import type { SpendHistoryRow, SpendingCalcId, SpendingFigures } from "@lavega/core";
+import type {
+  HouseholdRef,
+  NoJudgement,
+  SpendHistoryRow,
+  SpendingCalcId,
+  SpendingFigures,
+} from "@lavega/core";
 import type { Locale } from "../../locale.js";
 import {
   DASH,
   PLAN_NUMBERS,
   type FactSlot,
   type PlanFmt,
   type SectionCopy,
   type SpendingMissingKind,
   type SpendingReasonKey,
 } from "./shared.js";
 
-/** Section 4: Spending per category. Only ever compared with the user's own
- *  history. No category is called too high, and no other household is named. */
+/** Section 4: Spending per category. Compared with the user's own months and,
+ *  from 27 Oct 2026, with sourced reference figures for a household of their
+ *  own makeup (owner decision: LaVega may point out what is high and how to
+ *  bring it down). Every figure on a recommendation carries its sum. */
 export type SpendingCopy = SectionCopy<
   SpendingFigures,
   SpendingReasonKey,
   SpendingMissingKind,
   SpendingCalcId
 > & {
   labels: {
     category: string;
@@ -32,24 +40,77 @@ export type SpendingCopy = SectionCopy<
   trendLine: (cents: number[], fmt: PlanFmt) => string;
   percentileLine: (ratio: number, fmt: PlanFmt) => string;
   percentileReason: Record<NonNullable<SpendHistoryRow["percentileReason"]>, string>;
   limitLine: (category: string, limit: string, months: number) => string;
   /** Shown while there are too few months for a comparison. */
   needsSixMonths: string;
   /** Outside figures render only from a verified public fact. */
   facts: { referenceBudget: FactSlot };
+  advice: AdviceCopy;
+};
+
+export type AdviceCopy = {
+  title: string;
+  intro: (months: number, household: string) => string;
+  household: (h: HouseholdRef) => string;
+  ruleLine: (highPct: number, lowPct: number) => string;
+  columns: { category: string; perMonth: string; usual: string; verdict: string; trend: string };
+  levels: { high: string; normal: string; low: string; none: string };
+  noJudgement: Record<NoJudgement, string>;
+  /** Shown once under the table when some category has no reference. */
+  noReferenceLine: (categories: string) => string;
+  trend: {
+    up: (earlier: string, later: string) => string;
+    down: (earlier: string, later: string) => string;
+    flat: (earlier: string, later: string) => string;
+    note: string;
+  };
+  floorLine: (category: string, floor: string) => string;
+  nibudAges: (ages: string) => string;
+  recsTitle: string;
+  recsOrder: string;
+  noRecs: string;
+  gapHeadline: (category: string, saving: string) => string;
+  gapBody: (monthly: string, usual: string, saving: string) => string;
+  takeaway: (orders: string, monthly: string) => string;
+  takeawayHeadline: (saving: string) => string;
+  takeawayBody: (orders: string, monthly: string, cutPct: number, saving: string) => string;
+  howTakeaway: (monthly: string, cutPct: number, saving: string) => string;
+  overlapHeadline: (saving: string) => string;
+  overlapBody: (names: string, group: string, saving: string) => string;
+  how: string;
+  howGap: (p: {
+    monthly: string;
+    usual: string;
+    saving: string;
+    months: number;
+    yearly2020: string;
+    cpi2020: string;
+    cpi2025: string;
+    cbsLabel: string;
+    typeLabel: string;
+  }) => string;
+  howOverlap: (amounts: string, saving: string) => string;
+  lowTitle: string;
+  lowLine: (category: string, monthly: string, usual: string) => string;
+  sourcesTitle: string;
+  sourceLine: (checked: string) => string;
+  cbsType: Record<"alone" | "couple" | "couple-kids" | "single-parent", string>;
+  indexNote: string;
 };
 
 const nl: SpendingCopy = {
   reasons: {
     "within-limits": "Elke categorie bleef binnen je eigen grens.",
     "no-limits": "Je hebt geen eigen grenzen ingesteld.",
     "over-limit": "Een categorie lag twee of meer maanden achter elkaar boven je eigen grens.",
-    "history-short-6m": `Er zijn minder dan ${PLAN_NUMBERS.spendingMonths} volle maanden aan gegevens: ${PLAN_NUMBERS.earlierMonths} eerdere maanden plus de laatste.`,
+    "above-reference":
+      "Een of meer categorieën liggen boven het gangbare bedrag voor jouw huishouden.",
+    "history-short-6m": `Er zijn minder dan ${PLAN_NUMBERS.judgeMonths} volle maanden aan gegevens, te weinig om te vergelijken.`,
     "data-stale": "Een rekening heeft geen gegevens over de laatste volle maand.",
   },
   labels: {
     category: "Categorie",
     lastMonth: "Vorige maand",
     average3: "Gemiddelde van drie maanden",
     median: "Gewone maand (mediaan)",
     trend: "Verloop per maand",
@@ -69,18 +130,95 @@ const nl: SpendingCopy = {
     "te-weinig-geschiedenis": `Voor een vergelijking met je eigen maanden zijn ${PLAN_NUMBERS.spendingMonths} volle maanden nodig.`,
     "nieuwe-categorie":
       "Deze categorie is nieuw; er zijn geen eerdere maanden om mee te vergelijken.",
     "te-kort-bekend": "Deze categorie bestaat nog te kort voor een vergelijking.",
     "geen-verschil": "Alle eerdere maanden waren even hoog, dus er is geen plaats te bepalen.",
   },
   limitLine: (category, limit, months) =>
     `Bij ${category} lag je uitgave ${months} maand${months === 1 ? "" : "en"} achter elkaar boven je eigen grens van ${limit}.`,
-  needsSixMonths: `Voor een vergelijking met je eigen geschiedenis zijn ${PLAN_NUMBERS.spendingMonths} volle maanden nodig. Tot dan staan hier alleen de maandtotalen.`,
+  needsSixMonths: `De kolom "Plaats binnen je eigen maanden" heeft ${PLAN_NUMBERS.spendingMonths} volle maanden nodig; tot dan blijft die leeg.`,
   facts: { referenceBudget: (value, source) => `Referentiebudget: ${value} (${source})` },
+  advice: {
+    title: "Hoog of laag, per categorie",
+    intro: (months, household) =>
+      `Gemiddeld per maand over de laatste ${months} volle maanden, naast het gangbare bedrag voor ${household}.`,
+    household: (h) =>
+      h.kind === "alone"
+        ? h.kids === 0
+          ? "een alleenstaande"
+          : `een alleenstaande met ${h.kids} ${h.kids === 1 ? "kind" : "kinderen"}`
+        : h.kids === 0
+          ? "een stel zonder kinderen"
+          : `een stel met ${h.kids} ${h.kids === 1 ? "kind" : "kinderen"}`,
+    ruleLine: (high, low) =>
+      `Hoog is meer dan ${high}% van het gangbare bedrag, laag is minder dan ${low}%. Die grenzen zijn van LaVega zelf; de bronnen geven gemiddelden, geen grenzen.`,
+    columns: {
+      category: "Categorie",
+      perMonth: "Jij, per maand",
+      usual: "Gangbaar bedrag",
+      verdict: "Oordeel",
+      trend: "Verloop",
+    },
+    levels: { high: "Hoog", normal: "Normaal", low: "Laag", none: "Niet beoordeeld" },
+    noJudgement: {
+      "no-reference":
+        "Voor deze categorie is geen gepubliceerde referentie gevonden, dus ze is niet beoordeeld.",
+      "no-household": "Vul in of je alleen of samen bent om te kunnen vergelijken.",
+      "household-unsupported":
+        "Voor jouw gezinssamenstelling is geen referentie gepubliceerd (meer dan drie kinderen, of een kind van 18 of ouder).",
+    },
+    noReferenceLine: (categories) => `Geen gepubliceerde referentie gevonden, dus niet beoordeeld: ${categories}.`,
+    trend: {
+      up: (e, l) => `Hoger (${e} naar ${l})`,
+      down: (e, l) => `Lager (${e} naar ${l})`,
+      flat: (e, l) => `Gelijk (${e} naar ${l})`,
+      note: "Verloop zet de eerste helft van de maanden naast de tweede helft, per maand gemiddeld.",
+    },
+    floorLine: (category, floor) =>
+      `Bij ${category} lig je onder het minimum dat het Nibud voor jouw huishoudtype noemt (${floor} per maand). Laag is hier dus niet per se goed.`,
+    nibudAges: (ages) =>
+      `Het Nibud-minimum is berekend voor een voorbeeldgezin met kinderen van ${ages} jaar.`,
+    recsTitle: "Zo kun je minder uitgeven",
+    recsOrder:
+      "Gerangschikt naar wat het per maand oplevert. Het zijn schattingen: de besparing is het verschil met het gangbare bedrag, geen belofte.",
+    noRecs:
+      "Geen categorie lag boven het gangbare bedrag, en er zijn geen overlappende abonnementen gevonden.",
+    gapHeadline: (category, saving) => `${category}: tot ${saving} per maand minder`,
+    gapBody: (monthly, usual, saving) =>
+      `Je geeft gemiddeld ${monthly} per maand uit; het gangbare bedrag voor jouw huishouden is ${usual}. Kom je daar dichter bij, dan scheelt dat tot ${saving} per maand.`,
+    takeaway: (orders, monthly) =>
+      `Daarvan ging ${monthly} per maand naar bezorgdiensten, gemiddeld ${orders} bestellingen per maand (uit je eigen transacties).`,
+    takeawayHeadline: (saving) => `Bezorgmaaltijden: ongeveer ${saving} per maand`,
+    takeawayBody: (orders, monthly, cut, saving) =>
+      `Je bestelde gemiddeld ${orders} keer per maand bij een bezorgdienst, samen ${monthly} per maand (uit je eigen transacties). Bestel je ${cut}% minder, dan scheelt dat ongeveer ${saving} per maand. Die ${cut}% is een rekenvoorbeeld van LaVega, geen meting.`,
+    howTakeaway: (monthly, cut, saving) =>
+      `Bezorgdiensten (Thuisbezorgd, Uber Eats en dergelijke) in je eigen transacties: ${monthly} per maand gemiddeld. ${cut}% daarvan = ${saving} per maand. Er is geen referentiebedrag voor bezorgmaaltijden gebruikt.`,
+    overlapHeadline: (saving) => `Overlappende abonnementen: minstens ${saving} per maand`,
+    overlapBody: (names, group, saving) =>
+      `${names} doen hetzelfde (${group}). Zeg je er één op, dan scheelt dat minstens ${saving} per maand.`,
+    how: "Zo is het berekend",
+    howGap: (p) =>
+      `Jouw gemiddelde over ${p.months} volle maanden: ${p.monthly}. Gangbaar bedrag: CBS-budgetonderzoek 2020, ${p.cbsLabel} voor ${p.typeLabel}, ${p.yearly2020} per jaar, gedeeld door 12 en omgerekend naar 2025-prijzen met de CBS-prijsindex van dezelfde categorie (${p.cpi2020} naar ${p.cpi2025}) = ${p.usual} per maand. Verschil: ${p.monthly} min ${p.usual} = ${p.saving} per maand.`,
+    howOverlap: (amounts, saving) =>
+      `De overlappende abonnementen kosten per maand ${amounts}. We rekenen met het goedkoopste, omdat je er minstens één kunt opzeggen: ${saving} per maand.`,
+    lowTitle: "Hier geef je weinig uit",
+    lowLine: (category, monthly, usual) =>
+      `${category}: ${monthly} per maand, het gangbare bedrag is ${usual}.`,
+    sourcesTitle: "Bronnen voor de vergelijking",
+    sourceLine: (checked) => `overgenomen op ${checked}`,
+    cbsType: {
+      alone: "alleenstaanden",
+      couple: "paren zonder kinderen",
+      "couple-kids": "paren met kinderen onder de 18",
+      "single-parent": "eenoudergezinnen met kinderen onder de 18",
+    },
+    indexNote:
+      "Het CBS-budgetonderzoek is van 2020, het laatst gepubliceerde; de bedragen zijn naar 2025-prijzen omgerekend en op ongeveer 100 euro per jaar afgerond. Het CBS-gemiddelde voor gezinnen telt alle gezinnen met kinderen onder de 18, ook die met meer kinderen; voor één kind ligt het echte gangbare bedrag dus eerder iets lager.",
+  },
   headline: (f, fmt) => {
     if (f.rows.length === 0 || f.lastMonth === null) return DASH;
     const total = f.rows.reduce((s, r) => s + r.lastMonthCents, 0);
     return `${fmt.monthLabel(f.lastMonth)}: ${fmt.eur(total)}`;
   },
   explain: {
     simple: (f, fmt) => {
       const out: string[] = [];
@@ -106,42 +244,49 @@ const nl: SpendingCopy = {
       if (f.excludedForeignCount > 0)
         out.push(`${f.excludedForeignCount} regels in een andere valuta zijn niet meegeteld.`);
       return out;
     },
   },
   empty: {
     "account-stale":
       "Een rekening heeft geen gegevens over de laatste volle maand. Zolang dat zo is, zijn de uitgaven per categorie niet berekend. Er is niets geschat.",
-    "history-6m": `Er zijn minder dan ${PLAN_NUMBERS.spendingMonths} volle maanden aan transacties. Een vergelijking met je eigen geschiedenis is dan niet te maken en er is geen plaats berekend. Er is niets geschat.`,
+    "history-6m": `Er zijn minder dan ${PLAN_NUMBERS.judgeMonths} volle maanden aan transacties. Een vergelijking is dan niet te maken. Er is niets geschat.`,
   },
   howCalculated: {
     "spend-months":
       "We tellen per categorie de uitgaven van je persoonlijke rekeningen per volle kalendermaand, zonder overboekingen tussen eigen rekeningen en zonder regels in een andere valuta.",
     "spend-median":
       "De gewone maand is de middelste waarde van de volle maanden in de laatste twaalf. Maanden zonder gegevens tellen niet mee.",
     "spend-percentile": `De plaats van vorige maand binnen je eigen eerdere maanden in dezelfde categorie. Het wordt pas berekend met minstens ${PLAN_NUMBERS.earlierMonths} eerdere maanden en de laatste volle maand.`,
     "over-limit":
       "Het aantal maanden achter elkaar, tot en met de laatste volle maand, waarin de uitgave boven je eigen grens lag.",
+    "judge-reference": `Per categorie nemen we het gemiddelde van de laatste volle maanden en zetten dat naast het gangbare bedrag voor jouw huishouden. Boven ${PLAN_NUMBERS.highAbovePct}% is hoog, onder ${PLAN_NUMBERS.lowBelowPct}% is laag. Zonder gepubliceerde referentie beoordelen we niet.`,
+    "reduce-gap":
+      "De besparing is het verschil tussen jouw gemiddelde en het gangbare bedrag, per maand. De som staat bij elke tip.",
+    "reduce-takeaway": `Bij bezorgmaaltijden nemen we je eigen uitgave bij bezorgdiensten en rekenen met ${PLAN_NUMBERS.takeawayCutPct}% minder. Dat percentage is een rekenvoorbeeld, geen meting.`,
+    "reduce-overlap":
+      "Bij overlappende abonnementen rekenen we met het goedkoopste: dat bedrag valt weg als je er één opzegt.",
   },
   education: [
     {
       conceptId: "own-history",
       title: "Je eigen maanden als maatstaf",
       body: "Een percentage bij een categorie laat zien hoeveel van je eigen eerdere maanden in die categorie lager lagen dan vorige maand.",
     },
   ],
 };
 
 const en: SpendingCopy = {
   reasons: {
     "within-limits": "Every category stayed within your own limit.",
     "no-limits": "You have not set any limits of your own.",
     "over-limit": "A category was above your own limit for two or more months in a row.",
-    "history-short-6m": `There are fewer than ${PLAN_NUMBERS.spendingMonths} full months of data: ${PLAN_NUMBERS.earlierMonths} earlier months plus the latest.`,
+    "above-reference": "One or more categories are above the usual amount for your household.",
+    "history-short-6m": `There are fewer than ${PLAN_NUMBERS.judgeMonths} full months of data, too few to compare.`,
     "data-stale": "An account has no data for the last full month.",
   },
   labels: {
     category: "Category",
     lastMonth: "Last month",
     average3: "Three-month average",
     median: "Usual month (median)",
     trend: "Month by month",
@@ -160,18 +305,93 @@ const en: SpendingCopy = {
     "geen-gegevens": "There is no data for this category.",
     "te-weinig-geschiedenis": `A comparison with your own months needs ${PLAN_NUMBERS.spendingMonths} full months.`,
     "nieuwe-categorie": "This category is new; there are no earlier months to compare with.",
     "te-kort-bekend": "This category has existed too briefly for a comparison.",
     "geen-verschil": "All earlier months were equal, so no position can be given.",
   },
   limitLine: (category, limit, months) =>
     `In ${category}, spending was above your own limit of ${limit} for ${months} month${months === 1 ? "" : "s"} in a row.`,
-  needsSixMonths: `A comparison with your own history needs ${PLAN_NUMBERS.spendingMonths} full months. Until then only the monthly totals are shown.`,
+  needsSixMonths: `The "Position within your own months" column needs ${PLAN_NUMBERS.spendingMonths} full months; until then it stays empty.`,
   facts: { referenceBudget: (value, source) => `Reference budget: ${value} (${source})` },
+  advice: {
+    title: "High or low, per category",
+    intro: (months, household) =>
+      `Monthly average over the last ${months} full months, next to the usual amount for ${household}.`,
+    household: (h) =>
+      h.kind === "alone"
+        ? h.kids === 0
+          ? "a single adult"
+          : `a single adult with ${h.kids} ${h.kids === 1 ? "child" : "children"}`
+        : h.kids === 0
+          ? "a couple without children"
+          : `a couple with ${h.kids} ${h.kids === 1 ? "child" : "children"}`,
+    ruleLine: (high, low) =>
+      `High is more than ${high}% of the usual amount, low is less than ${low}%. LaVega set those limits itself; the sources give averages, not limits.`,
+    columns: {
+      category: "Category",
+      perMonth: "You, per month",
+      usual: "Usual amount",
+      verdict: "Verdict",
+      trend: "Trend",
+    },
+    levels: { high: "High", normal: "Normal", low: "Low", none: "Not judged" },
+    noJudgement: {
+      "no-reference": "No published reference was found for this category, so it is not judged.",
+      "no-household": "Say whether you live alone or together so we can compare.",
+      "household-unsupported":
+        "No reference is published for your household makeup (more than three children, or a child aged 18 or over).",
+    },
+    noReferenceLine: (categories) => `No published reference found, so not judged: ${categories}.`,
+    trend: {
+      up: (e, l) => `Higher (${e} to ${l})`,
+      down: (e, l) => `Lower (${e} to ${l})`,
+      flat: (e, l) => `Level (${e} to ${l})`,
+      note: "Trend sets the first half of the months next to the second half, as a monthly average.",
+    },
+    floorLine: (category, floor) =>
+      `In ${category} you are below the minimum Nibud gives for your household type (${floor} a month). Low is not necessarily good here.`,
+    nibudAges: (ages) =>
+      `The Nibud minimum is worked out for an example family with children aged ${ages}.`,
+    recsTitle: "How you can spend less",
+    recsOrder:
+      "Ranked by what each one saves per month. These are estimates: the saving is the gap to the usual amount, not a promise.",
+    noRecs: "No category was above the usual amount, and no overlapping subscriptions were found.",
+    gapHeadline: (category, saving) => `${category}: up to ${saving} less per month`,
+    gapBody: (monthly, usual, saving) =>
+      `You spend ${monthly} a month on average; the usual amount for your household is ${usual}. Moving closer to it saves up to ${saving} a month.`,
+    takeaway: (orders, monthly) =>
+      `Of that, ${monthly} a month went to delivery services, ${orders} orders a month on average (from your own transactions).`,
+    takeawayHeadline: (saving) => `Delivered meals: about ${saving} a month`,
+    takeawayBody: (orders, monthly, cut, saving) =>
+      `You ordered from a delivery service ${orders} times a month on average, ${monthly} a month in total (from your own transactions). Ordering ${cut}% less saves about ${saving} a month. The ${cut}% is a worked example by LaVega, not a measurement.`,
+    howTakeaway: (monthly, cut, saving) =>
+      `Delivery services (Thuisbezorgd, Uber Eats and similar) in your own transactions: ${monthly} a month on average. ${cut}% of that = ${saving} a month. No reference amount was used for delivered meals.`,
+    overlapHeadline: (saving) => `Overlapping subscriptions: at least ${saving} a month`,
+    overlapBody: (names, group, saving) =>
+      `${names} do the same job (${group}). Cancelling one saves at least ${saving} a month.`,
+    how: "How this is calculated",
+    howGap: (p) =>
+      `Your average over ${p.months} full months: ${p.monthly}. Usual amount: CBS household budget survey 2020, ${p.cbsLabel} for ${p.typeLabel}, ${p.yearly2020} a year, divided by 12 and moved to 2025 prices with the CBS price index of the same category (${p.cpi2020} to ${p.cpi2025}) = ${p.usual} a month. Gap: ${p.monthly} minus ${p.usual} = ${p.saving} a month.`,
+    howOverlap: (amounts, saving) =>
+      `The overlapping subscriptions cost ${amounts} a month. We use the cheapest one, because you can cancel at least one: ${saving} a month.`,
+    lowTitle: "Where you spend little",
+    lowLine: (category, monthly, usual) =>
+      `${category}: ${monthly} a month, the usual amount is ${usual}.`,
+    sourcesTitle: "Sources for the comparison",
+    sourceLine: (checked) => `taken over on ${checked}`,
+    cbsType: {
+      alone: "single adults",
+      couple: "couples without children",
+      "couple-kids": "couples with children under 18",
+      "single-parent": "single parents with children under 18",
+    },
+    indexNote:
+      "The CBS household budget survey is from 2020, the latest published; amounts are moved to 2025 prices and rounded to about 100 euros a year. The CBS average for families counts all families with children under 18, including those with more children; for one child the real usual amount is likely a little lower.",
+  },
   headline: (f, fmt) => {
     if (f.rows.length === 0 || f.lastMonth === null) return DASH;
     const total = f.rows.reduce((s, r) => s + r.lastMonthCents, 0);
     return `${fmt.monthLabel(f.lastMonth)}: ${fmt.eur(total)}`;
   },
   explain: {
     simple: (f, fmt) => {
       const out: string[] = [];
@@ -197,26 +417,32 @@ const en: SpendingCopy = {
       if (f.excludedForeignCount > 0)
         out.push(`${f.excludedForeignCount} lines in another currency are not counted.`);
       return out;
     },
   },
   empty: {
     "account-stale":
       "An account has no data for the last full month. While that is so, spending per category has not been calculated. Nothing has been estimated.",
-    "history-6m": `There are fewer than ${PLAN_NUMBERS.spendingMonths} full months of transactions. A comparison with your own history cannot be made and no position has been calculated. Nothing has been estimated.`,
+    "history-6m": `There are fewer than ${PLAN_NUMBERS.judgeMonths} full months of transactions. A comparison cannot be made. Nothing has been estimated.`,
   },
   howCalculated: {
     "spend-months":
       "For each category we add up the spending of your personal accounts per full calendar month, leaving out transfers between your own accounts and lines in another currency.",
     "spend-median":
       "The usual month is the middle value of the full months in the last twelve. Months without data do not count.",
     "spend-percentile": `The position of last month within your own earlier months in the same category. It is only calculated with at least ${PLAN_NUMBERS.earlierMonths} earlier months and the latest full month.`,
     "over-limit":
       "The number of months in a row, up to the latest full month, in which spending was above your own limit.",
+    "judge-reference": `For each category we take the average of the latest full months and set it next to the usual amount for your household. Above ${PLAN_NUMBERS.highAbovePct}% is high, below ${PLAN_NUMBERS.lowBelowPct}% is low. Without a published reference we do not judge.`,
+    "reduce-gap":
+      "The saving is the gap between your average and the usual amount, per month. The sum is shown with each tip.",
+    "reduce-takeaway": `For delivered meals we take your own spending at delivery services and work with ${PLAN_NUMBERS.takeawayCutPct}% less. That percentage is a worked example, not a measurement.`,
+    "reduce-overlap":
+      "For overlapping subscriptions we use the cheapest one: that amount goes away if you cancel one.",
   },
   education: [
     {
       conceptId: "own-history",
       title: "Your own months as the yardstick",
       body: "A percentage on a category shows how many of your own earlier months in that category were lower than last month.",
     },
   ],
diff --git a/apps/web/src/plan/sections/SpendingAdvice.tsx b/apps/web/src/plan/sections/SpendingAdvice.tsx
new file mode 100644
index 00000000..c7a4c09b
--- /dev/null
+++ b/apps/web/src/plan/sections/SpendingAdvice.tsx
@@ -0,0 +1,229 @@
+import type { CategoryJudgement, Recommendation, SpendingFigures } from "@lavega/core";
+import { CHECKED_ON, type ReferenceSource } from "@lavega/core";
+import { categoryLabel } from "../../copy/money.js";
+import { DASH, PLAN_NUMBERS, spendingCopy } from "../../copy/plan/index.js";
+import { Table, TableWrap, Td, Th } from "../../components/ui/Table.js";
+import { Lines, useSectionCopy } from "./common.js";
+
+/** The judged categories, the ways to spend less, where spending is low, and
+ *  the sources. Everything shown is text from the user's own figures and the
+ *  sourced references; a category without a reference says so. */
+export default function SpendingAdvice({ figures: f }: { figures: SpendingFigures }) {
+  const { locale, fmt } = useSectionCopy();
+  const c = spendingCopy[locale].advice;
+  if (!f.judgeable || f.advice.judgements.length === 0) return null;
+  const { judgements, recommendations, low } = f.advice;
+  const name = (cat: string) => categoryLabel(locale, cat);
+  const household = f.household !== null && f.household !== "unsupported" ? f.household : null;
+
+  const judged = judgements.filter((j) => j.level !== null);
+  const unjudged = judgements.filter((j) => j.level === null);
+  const noRef = unjudged.filter((j) => j.why === "no-reference");
+  const blocking = unjudged.find((j) => j.why !== "no-reference");
+  const sources = new Map<string, ReferenceSource>();
+  for (const j of judged) for (const s of j.reference?.sources ?? []) sources.set(s.id, s);
+  const floorRows = judged.filter((j) => j.belowFloor && j.reference?.floorCents != null);
+  const nibudAges = judged.find((j) => j.reference?.nibudAges && j.reference.nibudAges.length > 0)
+    ?.reference?.nibudAges;
+
+  const levelWord = (j: CategoryJudgement) =>
+    j.level === null ? c.levels.none : c.levels[j.level];
+  const trendText = (j: CategoryJudgement) => {
+    if (j.trend === null) return DASH;
+    const e = fmt.eur(j.trend.earlierCents);
+    const l = fmt.eur(j.trend.laterCents);
+    return c.trend[j.trend.direction](e, l);
+  };
+
+  return (
+    <div className="mb-3" data-testid="plan-spending-advice">
+      {judged.length > 0 && household !== null && (
+        <>
+          <h4 className="m-0 mb-1 text-[0.95rem] font-semibold">{c.title}</h4>
+          <p className="m-0 mb-1 text-[0.9rem]">
+            {c.intro(judgements[0]!.months, c.household(household))}
+          </p>
+          <TableWrap>
+            <Table data-testid="plan-spending-judgements" aria-label={c.title}>
+              <thead>
+                <tr>
+                  <Th scope="col">{c.columns.category}</Th>
+                  <Th scope="col" numeric>
+                    {c.columns.perMonth}
+                  </Th>
+                  <Th scope="col" numeric>
+                    {c.columns.usual}
+                  </Th>
+                  <Th scope="col">{c.columns.verdict}</Th>
+                  <Th scope="col">{c.columns.trend}</Th>
+                </tr>
+              </thead>
+              <tbody>
+                {judged.map((j) => (
+                  <tr key={j.category} data-testid="plan-spending-judgement" data-level={j.level}>
+                    <Th scope="row">{name(j.category)}</Th>
+                    <Td numeric>{fmt.eur(j.monthlyCents)}</Td>
+                    <Td numeric>{j.reference ? fmt.eur(j.reference.typicalCents) : DASH}</Td>
+                    <Td>{levelWord(j)}</Td>
+                    <Td>{trendText(j)}</Td>
+                  </tr>
+                ))}
+              </tbody>
+            </Table>
+          </TableWrap>
+          <Lines
+            lines={[c.ruleLine(PLAN_NUMBERS.highAbovePct, PLAN_NUMBERS.lowBelowPct), c.trend.note]}
+          />
+        </>
+      )}
+      {blocking !== undefined && (
+        <p className="m-0 mb-1 text-[0.9rem]">{c.noJudgement[blocking.why!]}</p>
+      )}
+      {noRef.length > 0 && (
+        <p className="m-0 mb-1 text-[0.9rem]" data-testid="plan-spending-noref">
+          {c.noReferenceLine(noRef.map((j) => name(j.category)).join(", "))}
+        </p>
+      )}
+      {floorRows.map((j) => (
+        <p key={j.category} className="m-0 mb-1 text-[0.9rem]">
+          {c.floorLine(name(j.category), fmt.eur(j.reference!.floorCents!))}
+        </p>
+      ))}
+      {nibudAges !== undefined && nibudAges !== null && (
+        <p className="m-0 mb-1 text-[0.85rem] text-muted">{c.nibudAges(nibudAges.join(", "))}</p>
+      )}
+
+      {household !== null && judged.length > 0 && (
+        <section className="mt-3" data-testid="plan-spending-recs">
+          <h4 className="m-0 mb-1 text-[0.95rem] font-semibold">{c.recsTitle}</h4>
+          {recommendations.length === 0 ? (
+            <p className="m-0 text-[0.9rem]">{c.noRecs}</p>
+          ) : (
+            <>
+              <p className="m-0 mb-2 text-[0.85rem] text-muted">{c.recsOrder}</p>
+              <ol className="m-0 mb-2 grid list-none gap-3 p-0">
+                {recommendations.map((r, k) => (
+                  <RecItem key={`${r.kind}-${k}`} r={r} months={judgements[0]!.months} />
+                ))}
+              </ol>
+            </>
+          )}
+        </section>
+      )}
+
+      {low.length > 0 && (
+        <section className="mt-3" data-testid="plan-spending-low">
+          <h4 className="m-0 mb-1 text-[0.95rem] font-semibold">{c.lowTitle}</h4>
+          <Lines
+            lines={low.map((j) =>
+              c.lowLine(
+                name(j.category),
+                fmt.eur(j.monthlyCents),
+                fmt.eur(j.reference!.typicalCents),
+              ),
+            )}
+          />
+        </section>
+      )}
+
+      {sources.size > 0 && (
+        <section className="mt-3" data-testid="plan-spending-sources">
+          <h4 className="m-0 mb-1 text-[0.95rem] font-semibold">{c.sourcesTitle}</h4>
+          <ul className="m-0 grid list-none gap-1 p-0 text-[0.85rem]">
+            {[...sources.values()].map((s) => (
+              <li key={s.id}>
+                <a href={s.url} target="_blank" rel="noopener noreferrer">
+                  {s.name}
+                </a>{" "}
+                ({c.sourceLine(fmt.date(CHECKED_ON))})
+              </li>
+            ))}
+          </ul>
+          <p className="m-0 mt-1 text-[0.85rem] text-muted">{c.indexNote}</p>
+        </section>
+      )}
+    </div>
+  );
+}
+
+function RecItem({ r, months }: { r: Recommendation; months: number }) {
+  const { locale, fmt, a } = useSectionCopy();
+  const c = spendingCopy[locale].advice;
+  if (r.kind === "reference-gap") {
+    const cat = categoryLabel(locale, r.category);
+    const ref = r.reference;
+    return (
+      <li data-testid="plan-spending-rec" data-kind={r.kind}>
+        <p className="m-0 font-semibold">{c.gapHeadline(cat, fmt.eur(r.savingMonthlyCents))}</p>
+        <p className="m-0 text-[0.9rem]">
+          {c.gapBody(
+            fmt.eur(r.monthlyCents),
+            fmt.eur(r.typicalCents),
+            fmt.eur(r.savingMonthlyCents),
+          )}
+        </p>
+        {r.takeaway !== null && (
+          <p className="m-0 text-[0.9rem]">
+            {c.takeaway(fmt.plain(r.takeaway.ordersPerMonth), fmt.eur(r.takeaway.monthlyCents))}
+          </p>
+        )}
+        <details className="text-[0.85rem]">
+          <summary>{c.how}</summary>
+          <p className="m-0">
+            {c.howGap({
+              monthly: fmt.eur(r.monthlyCents),
+              usual: fmt.eur(r.typicalCents),
+              saving: fmt.eur(r.savingMonthlyCents),
+              months,
+              yearly2020: fmt.eur(ref.typical.cbsYearlyCents2020),
+              cpi2020: fmt.plain(ref.typical.cpi2020),
+              cpi2025: fmt.plain(ref.typical.cpi2025),
+              cbsLabel: ref.cbsLabel,
+              typeLabel: c.cbsType[ref.typical.type],
+            })}
+          </p>
+        </details>
+      </li>
+    );
+  }
+  if (r.kind === "takeaway-frequency") {
+    const cutPct = Math.round(r.cutShare * 100);
+    return (
+      <li data-testid="plan-spending-rec" data-kind={r.kind}>
+        <p className="m-0 font-semibold">{c.takeawayHeadline(fmt.eur(r.savingMonthlyCents))}</p>
+        <p className="m-0 text-[0.9rem]">
+          {c.takeawayBody(
+            fmt.plain(r.ordersPerMonth),
+            fmt.eur(r.monthlyCents),
+            cutPct,
+            fmt.eur(r.savingMonthlyCents),
+          )}
+        </p>
+        <details className="text-[0.85rem]">
+          <summary>{c.how}</summary>
+          <p className="m-0">
+            {c.howTakeaway(fmt.eur(r.monthlyCents), cutPct, fmt.eur(r.savingMonthlyCents))}
+          </p>
+        </details>
+      </li>
+    );
+  }
+  const group = a.subs.functions[r.group] ?? a.subs.otherFunction;
+  return (
+    <li data-testid="plan-spending-rec" data-kind={r.kind}>
+      <p className="m-0 font-semibold">{c.overlapHeadline(fmt.eurExact(r.savingMonthlyCents))}</p>
+      <p className="m-0 text-[0.9rem]">
+        {c.overlapBody(r.names.join(", "), group, fmt.eurExact(r.savingMonthlyCents))}
+      </p>
+      <details className="text-[0.85rem]">
+        <summary>{c.how}</summary>
+        <p className="m-0">
+          {c.howOverlap(
+            r.monthlyCents.map((m) => fmt.eurExact(m)).join(", "),
+            fmt.eurExact(r.savingMonthlyCents),
+          )}
+        </p>
+      </details>
+    </li>
+  );
+}
diff --git a/apps/web/src/plan/sections/SpendingSection.tsx b/apps/web/src/plan/sections/SpendingSection.tsx
index 0eef9a33..19c78944 100644
--- a/apps/web/src/plan/sections/SpendingSection.tsx
+++ b/apps/web/src/plan/sections/SpendingSection.tsx
@@ -1,13 +1,14 @@
 import type { SpendingFigures } from "@lavega/core";
 import { categoryLabel } from "../../copy/money.js";
 import { DASH, PLAN_NUMBERS, factLine, spendingCopy } from "../../copy/plan/index.js";
 import { Table, TableWrap, Td, Th } from "../../components/ui/Table.js";
 import SectionCard from "../SectionCard.js";
+import SpendingAdvice from "./SpendingAdvice.js";
 import {
   CalcList,
   Group,
   Lines,
   Sources,
   StatusBody,
   ValueInput,
   useSectionCopy,
@@ -34,16 +35,17 @@ export default function SpendingSection({ result, ctx }: SectionProps<SpendingFi
   );
 
   return (
     <SectionCard section="spending" result={result}>
       {{
         figures: (
           <div>
             <StatusBody section="spending" result={result} ctx={ctx} />
+            <SpendingAdvice figures={f} />
             {rows.length > 0 && (
               <TableWrap>
                 <Table data-testid="plan-spending-table">
                   <thead>
                     <tr>
                       <Th scope="col">{copy.labels.category}</Th>
                       <Th scope="col" numeric>
                         {a.spending.columns.lastMonth}
diff --git a/apps/web/src/plan/sections/sections.test.tsx b/apps/web/src/plan/sections/sections.test.tsx
index 0dbae55e..e060d96b 100644
--- a/apps/web/src/plan/sections/sections.test.tsx
+++ b/apps/web/src/plan/sections/sections.test.tsx
@@ -1,14 +1,15 @@
 // @vitest-environment jsdom
 import { act, useEffect, useMemo, useState } from "react";
 import { createRoot, type Root } from "react-dom/client";
 import { afterEach, beforeEach, expect, test, vi } from "vitest";
 import {
   SECTION_IDS,
+  adviseSpending,
   computePlan,
   emptyPlanPreferences,
   findAdviceLanguage,
   goalAnchorEventOf,
   goalAnchorsOf,
   mergeEvents,
   planEventOf,
   type Account,
@@ -775,16 +776,112 @@ test("B5: the spending reference line renders only from a verified public fact",
   expect(without.textContent).not.toMatch(/Reference budget|reference source/i);
   unmount();
   const withFact = mount(<SpendingSection result={base} ctx={{ ...ctx, publicFacts: [fact] }} />);
   openAll(withFact);
   expect(withFact.textContent).toContain("Reference budget: €400 for groceries (Reference source)");
   expect(findAdviceLanguage(withFact.textContent!, "en")).toEqual([]);
 });
 
+/** Six months, a couple with one child: groceries high, eating out high with
+ *  takeaway, clothing low, transport without a reference, two streaming
+ *  subscriptions that overlap. */
+function adviceResult(household: SpendingFigures["household"] = { kind: "together", kids: 1 }) {
+  const base = richSections().spending as SectionResult<SpendingFigures>;
+  const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
+  const per = (c: number) => new Map(months.map((m) => [m, c]));
+  const advice = adviseSpending({
+    months,
+    byCategory: new Map([
+      ["Boodschappen", per(100_000)],
+      ["Eten & drinken", per(60_000)],
+      ["Kleding & winkelen", per(5_000)],
+      ["Transport", per(20_000)],
+    ]),
+    household,
+    takeaway: new Map(months.map((m) => [m, { cents: 9_000, count: 3 }])),
+    subs: [
+      { key: "n", name: "Netflix", monthlyCents: 1399, overlapGroup: "streaming" },
+      { key: "d", name: "Disney+", monthlyCents: 999, overlapGroup: "streaming" },
+    ],
+  });
+  const result: SectionResult<SpendingFigures> = {
+    ...base,
+    figures: { ...base.figures, judgeable: true, household, advice },
+  };
+  return result;
+}
+
+test("spending advice: judgements, ranked reductions with their sums, low line, no-reference line, sources, in both languages", () => {
+  for (const locale of ["nl", "en"] as const) {
+    setLocale(locale);
+    const c = mount(<SpendingSection result={adviceResult()} ctx={cardsCtx().ctx} />);
+    openAll(c);
+    const rows = [...c.querySelectorAll("[data-testid='plan-spending-judgement']")];
+    expect(rows.map((r) => r.getAttribute("data-level"))).toEqual(["high", "high", "low"]);
+    const recs = [...c.querySelectorAll("[data-testid='plan-spending-rec']")];
+    expect(recs.map((r) => r.getAttribute("data-kind"))).toEqual([
+      "reference-gap",
+      "reference-gap",
+      "overlap-subscription",
+    ]);
+    expect(c.querySelector("[data-testid='plan-spending-low']")!.textContent).toMatch(/50/);
+    expect(c.querySelector("[data-testid='plan-spending-noref']")!.textContent).toMatch(
+      /Transport/,
+    );
+    expect(recs[0]!.textContent).toMatch(
+      locale === "nl" ? /Zo is het berekend/ : /How this is calculated/,
+    );
+    expect(recs[0]!.textContent).toMatch(/Eten|Eating/);
+    expect(recs[0]!.textContent).toMatch(/3/);
+    const links = [...c.querySelectorAll("[data-testid='plan-spending-sources'] a")].map((a) =>
+      a.getAttribute("href"),
+    );
+    expect(links.some((h) => h!.includes("nibud"))).toBe(true);
+    expect(links.some((h) => h!.includes("85419NED"))).toBe(true);
+    expect(findAdviceLanguage(c.textContent!, locale)).toEqual([]);
+    unmount();
+  }
+});
+
+test("spending advice: a takeaway tip stands on its own with its stated assumption, in both languages", () => {
+  const base = richSections().spending as SectionResult<SpendingFigures>;
+  const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
+  const advice = adviseSpending({
+    months,
+    byCategory: new Map([["Eten & drinken", new Map(months.map((m) => [m, 18_700]))]]),
+    household: { kind: "together", kids: 1 },
+    takeaway: new Map(months.map((m) => [m, { cents: 9_000, count: 3 }])),
+    subs: [],
+  });
+  const result: SectionResult<SpendingFigures> = {
+    ...base,
+    figures: { ...base.figures, judgeable: true, household: { kind: "together", kids: 1 }, advice },
+  };
+  for (const locale of ["nl", "en"] as const) {
+    setLocale(locale);
+    const c = mount(<SpendingSection result={result} ctx={cardsCtx().ctx} />);
+    openAll(c);
+    const rec = c.querySelector("[data-testid='plan-spending-rec']")!;
+    expect(rec.getAttribute("data-kind")).toBe("takeaway-frequency");
+    expect(rec.textContent).toMatch(/50%/);
+    expect(rec.textContent).toMatch(/€45/);
+    expect(findAdviceLanguage(c.textContent!, locale)).toEqual([]);
+    unmount();
+  }
+});
+
+test("spending advice: no household answer says so and shows no recommendation", () => {
+  setLocale("en");
+  const c = mount(<SpendingSection result={adviceResult(null)} ctx={cardsCtx().ctx} />);
+  openAll(c);
+  expect(c.textContent).toMatch(/alone or together/);
+  expect(c.querySelector("[data-testid='plan-spending-rec']")).toBeNull();
+});
+
 test("B7/B13: the buffer card shows a worked example, not a 'time to close' row, and the stated-overlap note only when it applies", () => {
   const base = richSections().buffer;
   const fig = (over: Partial<BufferFigures>): SectionResult<BufferFigures> => ({
     ...base,
     figures: {
       ...base.figures,
       gapCents: 270000,
       closeMonths: { low: 4, high: 4 },
diff --git a/docs/superpowers/plans/2026-10-27-spending-advice.md b/docs/superpowers/plans/2026-10-27-spending-advice.md
new file mode 100644
index 00000000..d86284f4
--- /dev/null
+++ b/docs/superpowers/plans/2026-10-27-spending-advice.md
@@ -0,0 +1,8 @@
+# Spending advice plan (27 Oct 2026)
+
+1. spendingReferences.ts + test (Nibud floors, CBS typical, facts showable).
+2. spendingAdvice.ts + test (household, levels, recommendations, ordering, trend, no-reference).
+3. spending.ts: takeaway counts, judgement gate (3 months), advice in figures, status "above-reference", calc ids; update the old 5/6-month tests (finding above).
+4. profileView householdKind; compute.ts passes subscriptions into spending.
+5. Copy NL + EN (spending.ts, shell labels, PLAN_NUMBERS), SpendingAdvice.tsx, section wiring, section tests (both locales, advice-language scan).
+6. Gate: test, typecheck --force, lint. Browser walk on port 8803 with the synthetic statement.
diff --git a/docs/superpowers/specs/2026-10-27-spending-advice-design.md b/docs/superpowers/specs/2026-10-27-spending-advice-design.md
new file mode 100644
index 00000000..a168eb45
--- /dev/null
+++ b/docs/superpowers/specs/2026-10-27-spending-advice-design.md
@@ -0,0 +1,34 @@
+# Spending advice: high/low per category and how to spend less
+
+Status: built on feat/spending-advice, 27 Oct 2026. Owner: Alexander.
+
+## Intent
+Owner: "je maakt een analyse van de uitgaven en maakt aanbeveling wat veel is en wat weinig is en hoe ze dat kunnen verminderen". Jouw plan, section "Uitgaven per categorie" (`packages/core/src/plan/spending.ts`), showed totals only. It now judges each category high / normal / low against a sourced reference for the user's own household, ranks ways to spend less by euros per month, and names where spending is low.
+
+## Why the section said "Te weinig gegevens" with the synthetic statement
+The statement has six full months (Apr-Sep 2026; Oct is partial). The whole section was gated on `MIN_HISTORY_PERIODS + 1 = 7` months, which only the percentile column needs (six earlier months plus the month ranked). Six months therefore showed "history-short-6m" for the entire section, while totals, average, median and trend were computable. Not right: fixed by gating the section on `PLAN_THRESHOLDS.spending.judgeMinMonths = 3` and leaving only the percentile column on 7.
+
+## Goals
+- Per category: high / normal / low against a reference for the household (Alleen/Samen, children under 18 by birth year).
+- Per high category: a reduction with an estimated saving per month and "Zo is het berekend"; ranked by saving. Overlapping subscriptions (from the subscriptions section) join the same ranking. Takeaway frequency comes from the user's own transactions.
+- Trend per category (earlier half vs later half of the months, needs 4+).
+- Where spending is low: one short factual line, no praise.
+- A category without a reference says so.
+
+## Non-goals
+Investing products. Fixed costs (rent, insurance, energy) are not judged (no reference chosen). No AI. No new stored data.
+
+## Decisions
+1. Two sourced layers (`spendingReferences.ts`, every figure also exported as a `PublicFact` with value, source URL and check date):
+   - Nibud minimumvoorbeeldbegrotingen, July 2025: monthly food and clothing for alone / couple with 0-3 children. This is the social-minimum budget, a floor, not a norm. Used to flag "below the minimum" on a low category (so low is not read as good).
+   - CBS budget survey 2020 (StatLine 85419NED), average spend of a household type, moved to 2025 prices with the CBS CPI (83131NED) of the same category. This is the "usual amount" the judgement uses. Covers Boodschappen (food), Kleding & winkelen (clothing), Eten & drinken (restaurants and hotels).
+   Why not Nibud alone: Nibud's example budgets are minimum-income budgets; judging a middle-class household against them would call everything high. Why not income level: CBS does not publish type x income; combining two marginals would invent a figure. Left out and reported.
+2. Thresholds are LaVega's own and said so on the page: high > 125% of usual, low < 75% (`PLAN_THRESHOLDS.spending`). The sources give averages, not limits.
+3. Saving for a high category = monthly average minus the usual amount (the gap), nothing more. Takeaway orders are shown as context on eating out, not multiplied into a made-up saving. Overlap saving = the cheapest of the overlapping subscriptions (at least one can go).
+4. Judged on the mean of the last (up to) 6 full months, months without spend counting 0. Needs 3+ months.
+5. Household comes from the profile (`householdKind`, children birth years). Child aged 18+ or 4+ children: "no reference published", no guess.
+6. Copy avoids the shared banned-language list (`findAdviceLanguage`): the test scan stays green without exemptions.
+7. `verifiedBy` on the generated facts is "claude-agent (owner check pending)": figures were read from the sources on 2026-10-27 but the owner has not signed them off.
+
+## What the user sees
+Under the status line: "Hoog of laag, per categorie" table (you per month, usual amount, verdict, trend); the rule line; the Nibud floor note and example-family ages; "Zo kun je minder uitgeven" ranked list, each item with a collapsed "Zo is het berekend"; "Hier geef je weinig uit"; "Geen referentie, dus niet beoordeeld: ..."; the sources as links with the check date. The existing table, limits and percentile column are unchanged.
diff --git a/packages/core/src/plan/compute.ts b/packages/core/src/plan/compute.ts
index f48986c0..4d05af8c 100644
--- a/packages/core/src/plan/compute.ts
+++ b/packages/core/src/plan/compute.ts
@@ -150,18 +150,18 @@ export function uniqueFactIds(facts: readonly PlanFact[]): PlanFact[] {
   });
 }
 
 /** Pure: the same input gives the same output. No clock, no network, no AI. */
 export function computePlan(i: PlanInput): PlanResult {
   const month = computeMonth(i);
   const buffer = computeBuffer(i, month);
   const debts = computeDebts(i);
-  const spending = computeSpending(i);
   const subscriptions = computeSubscriptions(i);
+  const spending = computeSpending(i, subscriptions);
   const cards = computeCards(i);
   const goals = computeGoals(i, month, buffer, debts);
   const sections: PlanSections = {
     month,
     buffer,
     debts,
     spending,
     subscriptions,
diff --git a/packages/core/src/plan/index.ts b/packages/core/src/plan/index.ts
index 8e499bea..f44b1b20 100644
--- a/packages/core/src/plan/index.ts
+++ b/packages/core/src/plan/index.ts
@@ -3,14 +3,16 @@ export * from "./thresholds.js";
 export * from "./profileView.js";
 export * from "./preferences.js";
 export * from "./factsheet.js";
 export * from "./scenarios.js";
 export * from "./month.js";
 export * from "./buffer.js";
 export * from "./debts.js";
 export * from "./spending.js";
+export * from "./spendingAdvice.js";
+export * from "./spendingReferences.js";
 export * from "./subs.js";
 export * from "./cards.js";
 export * from "./goals.js";
 export * from "./publicFacts.js";
 export * from "./compute.js";
 export * from "./changes.js";
diff --git a/packages/core/src/plan/profileView.ts b/packages/core/src/plan/profileView.ts
index 49c7642e..58af739f 100644
--- a/packages/core/src/plan/profileView.ts
+++ b/packages/core/src/plan/profileView.ts
@@ -33,16 +33,18 @@ export type PlanProfile = {
   }[];
   housingMonthlyCents: number | null;
   /** Housing plus the confirmed fixed costs; null when neither exists. */
   fixedCostsMonthlyCents: number | null;
   debts: Debt[];
   bufferTargetMonths: number | null;
   goals: PlanGoal[];
   children: { id: string; birthYear: number }[];
+  /** Alone or together, from the household answer; null when not answered. */
+  householdKind: "alone" | "together" | null;
   tolerance: 1 | 2 | 3 | 4 | 5 | null;
   experience: "beginner" | "some" | "experienced" | null;
   savingsStatedCents: number | null;
   incomeStatedRange: CentsRange | null;
   spendStatedRange: CentsRange | null;
   intakeBlocksDone: number;
   profileHash: string;
   /** When the profile was last written (store.updatedAt); null for no store or
@@ -73,16 +75,17 @@ export function planProfileOf(
     debts: [...(p?.debts ?? [])],
     bufferTargetMonths: p?.buffer?.value.months ?? null,
     goals: (p?.goals ?? []).map((f) => {
       const a = anchors[f.value.id];
       return a === undefined
         ? { goal: f.value, since: f.at }
         : { goal: f.value, since: a.at, startCents: a.startCents };
     }),
+    householdKind: p?.household?.value.kind ?? null,
     children: (p?.children?.value ?? []).map((c) => ({
       id: c.id,
       birthYear: c.birthYear,
     })),
     tolerance: (p?.risk?.score ?? null) as PlanProfile["tolerance"],
     experience: p?.experience?.value ?? null,
     savingsStatedCents: p?.savings?.value.totalCents ?? null,
     incomeStatedRange: p?.statedRanges?.value.income ?? null,
diff --git a/packages/core/src/plan/spending.test.ts b/packages/core/src/plan/spending.test.ts
index 4fde1403..76b0c8bc 100644
--- a/packages/core/src/plan/spending.test.ts
+++ b/packages/core/src/plan/spending.test.ts
@@ -1,14 +1,15 @@
 import { describe, expect, test } from "vitest";
 import { mkAccount, mkTx } from "../advisor/testkit.js";
 import { MIN_HISTORY_PERIODS } from "../spendPercentile.js";
 import { buildFactSheet } from "./factsheet.js";
 import { emptyPlanPreferences } from "./preferences.js";
 import { SPENDING_CALC_IDS, computeSpending, spendHistory } from "./spending.js";
+import { planProfileOf } from "./profileView.js";
 import { AS_OF, planInput } from "./testkit.js";
 import type { PlanInput } from "./types.js";
 import { ownAccounts } from "../views.js";
 import type { Tx } from "../model.js";
 
 const ALL = ["2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
 const ACC = (o = {}) => mkAccount("A1", { balance: 0, balanceDate: "2026-10-20", ...o });
 
@@ -35,17 +36,20 @@ const hist = (txs: Tx[], over = {}) => {
     fxHistory: {},
     movedCategories: new Set(),
     ...over,
   });
 };
 
 describe("spendHistory", () => {
   test("full months only, newest unbroken run, asOf's own month dropped", () => {
-    const txs = [...history([100, 100, 100]), mkTx("Shop", "2026-10-03", -50, { category: "Boodschappen" })];
+    const txs = [
+      ...history([100, 100, 100]),
+      mkTx("Shop", "2026-10-03", -50, { category: "Boodschappen" }),
+    ];
     const h = hist(txs);
     expect(h.months).toEqual(["2026-07", "2026-08", "2026-09"]);
     expect(h.byCategory.get("Boodschappen")!.get("2026-09")).toBe(10_000);
     expect(h.byCategory.get("Boodschappen")!.has("2026-10")).toBe(false);
   });
 
   test("personal scope only, moved categories dropped, incoming ignored", () => {
     const biz = mkAccount("B1", { entity: "BV1", balance: 0, balanceDate: "2026-10-20" });
@@ -85,17 +89,20 @@ describe("spendHistory", () => {
     });
     expect(rated.excludedForeignCount).toBe(0);
     expect(rated.byCategory.get("Reizen")!.get("2026-09")).toBe(10_000);
   });
 
   test("accountKeys filters to those accounts; windowMonths keeps the newest", () => {
     const a1 = ACC();
     const a2 = mkAccount("C2", { balance: 0, balanceDate: "2026-10-20" });
-    const txs = [...history([100, 100, 100, 100]), ...history([500, 500, 500, 500], "Reizen", "C2")];
+    const txs = [
+      ...history([100, 100, 100, 100]),
+      ...history([500, 500, 500, 500], "Reizen", "C2"),
+    ];
     const base = {
       txs,
       accounts: [a1, a2],
       entityProfiles: [],
       rules: [],
       own: ownAccounts([a1, a2]),
       asOf: AS_OF,
       mode: "separate" as const,
@@ -159,36 +166,37 @@ describe("coverage and staleness", () => {
     expect(r.calc.find((c) => c.id === "spend-months")!.inputs["foreign_excluded"]).toEqual({
       unit: "count",
       value: 1,
     });
   });
 });
 
 describe("computeSpending", () => {
-  test("5 months: not-enough-data, totals present, percentile null with te-weinig-geschiedenis", () => {
-    const r = run(history([100, 100, 100, 100, 100]));
-    expect(r.figures.months).toBe(5);
+  test("2 months: not-enough-data, totals present, percentile null with te-weinig-geschiedenis", () => {
+    const r = run(history([100, 100]));
+    expect(r.figures.months).toBe(2);
     expect(r.status).toBe("not-enough-data");
     expect(r.statusReason.key).toBe("history-short-6m");
     expect(r.missing).toEqual([{ kind: "history-6m", action: "connect-bank" }]);
     const row = r.figures.rows[0]!;
     expect(row.lastMonthCents).toBe(10_000);
     expect(row.percentile).toBeNull();
     expect(row.percentileReason).toBe("te-weinig-geschiedenis");
     expect(r.headline).toEqual({ unit: "cents", value: 10_000 });
   });
 
-  test(`${MIN_HISTORY_PERIODS} months is still not-enough-data: percentiles need ${MIN_HISTORY_PERIODS + 1}`, () => {
+  test(`${MIN_HISTORY_PERIODS} months is enough to judge (the synthetic statement): section is no longer not-enough-data, only the percentile waits for ${MIN_HISTORY_PERIODS + 1}`, () => {
     const r = run(history([100, 200, 300, 400, 500, 600]));
     expect(r.figures.months).toBe(6);
-    expect(r.status).toBe("not-enough-data");
-    expect(r.statusReason.key).toBe("history-short-6m");
+    expect(r.status).toBe("on-track");
+    expect(r.missing).toEqual([]);
     expect(r.figures.rows[0]!.percentile).toBeNull();
     expect(r.figures.rows[0]!.percentileReason).toBe("te-weinig-geschiedenis");
+    expect(r.figures.judgeable).toBe(true);
   });
 
   test("7 months: on-track and the percentile comes from categorySpendPercentiles (highest of 6 earlier -> 6/6)", () => {
     const r = run(history([100, 200, 300, 400, 500, 600, 700]));
     const row = r.figures.rows[0]!;
     expect(row.percentile).toBe(1);
     expect(r.status).toBe("on-track");
     expect(row.percentileReason).toBeNull();
@@ -226,19 +234,19 @@ describe("computeSpending", () => {
     expect(ok.figures.rows[0]!.overLimitMonths).toBe(0);
     expect(ok.status).toBe("on-track");
     expect(ok.statusReason.key).toBe("within-limits");
   });
 
   test("short history keeps not-enough-data even when a limit is exceeded", () => {
     const prefs = emptyPlanPreferences();
     (prefs.categoryLimits as Mut)["Boodschappen"] = { cents: 100, at: "2026-10-01" };
-    const r = run(history([500, 500, 500]), { preferences: prefs });
+    const r = run(history([500, 500]), { preferences: prefs });
     expect(r.status).toBe("not-enough-data");
-    expect(r.figures.rows[0]!.overLimitMonths).toBe(3);
+    expect(r.figures.rows[0]!.overLimitMonths).toBe(2);
   });
 
   test("no limits and 6+ months -> on-track no-limits; benchmark null; link constant", () => {
     const r = run(history([1, 2, 3, 4, 5, 6, 7].map((x) => x * 100)));
     expect(r.statusReason.key).toBe("no-limits");
     expect(r.figures.externalBenchmark).toBeNull();
     expect(r.figures.budgetAdviceLink).toBe("nibud-persoonlijk-budgetadvies");
   });
@@ -257,27 +265,77 @@ describe("computeSpending", () => {
         expect(Number.isInteger(v)).toBe(true);
     }
     for (const c of r.calc) expect(SPENDING_CALC_IDS).toContain(c.id);
   });
 
   test("fact ids: category names are hashed and the whole set passes buildFactSheet", () => {
     const prefs = emptyPlanPreferences();
     (prefs.categoryLimits as Mut)["Boodschappen & Zo"] = { cents: 20_000, at: "2026-10-01" };
-    const r = run(history([100, 200, 300, 400, 500, 600, 700].map((x) => x * 100), "Boodschappen & Zo"), {
-      preferences: prefs,
-    });
+    const r = run(
+      history(
+        [100, 200, 300, 400, 500, 600, 700].map((x) => x * 100),
+        "Boodschappen & Zo",
+      ),
+      {
+        preferences: prefs,
+      },
+    );
     expect(r.facts.length).toBeGreaterThanOrEqual(4);
     expect(r.facts.some((f) => /boodschappen|zo/i.test(f.factId))).toBe(false);
     expect(() => buildFactSheet(r.facts, { locale: "nl", asOf: AS_OF })).not.toThrow();
     const kinds = new Set(r.facts.map((f) => f.factId.split(":")[0]));
     expect(kinds).toEqual(
       new Set(["spend_last_month", "spend_median12", "spend_trend", "spend_over_limit"]),
     );
     const over = r.facts.find((f) => f.factId.startsWith("spend_over_limit"))!;
     expect(over.polarity).toBe("negative");
     expect(over.mustMention).toBe(false);
     const trend = r.facts.find((f) => f.factId.startsWith("spend_trend"))!;
     expect(trend.trend?.direction).toBe("up");
   });
 });
 
 type Mut = Record<string, { cents: number; at: string }>;
+
+describe("computeSpending advice", () => {
+  const family = {
+    ...planProfileOf(null),
+    householdKind: "together" as const,
+    children: [{ id: "c", birthYear: 2021 }],
+  };
+  const six = (amount: number, cat = "Boodschappen") =>
+    history([amount, amount, amount, amount, amount, amount], cat);
+
+  test("six months, couple + child: groceries 1000 a month is high against 708 and recommends the gap", () => {
+    const r = run(six(1000), { profile: family });
+    expect(r.status).toBe("attention");
+    expect(r.statusReason.key).toBe("above-reference");
+    const j = r.figures.advice.judgements.find((x) => x.category === "Boodschappen")!;
+    expect(j.level).toBe("high");
+    expect(r.figures.advice.recommendations[0]).toMatchObject({
+      kind: "reference-gap",
+      category: "Boodschappen",
+      savingMonthlyCents: 100_000 - 70_800,
+    });
+  });
+
+  test("without the household answer nothing is judged and the status stays on-track", () => {
+    const r = run(six(1000));
+    expect(r.figures.advice.judgements[0]!.why).toBe("no-household");
+    expect(r.figures.advice.recommendations).toEqual([]);
+    expect(r.status).toBe("on-track");
+  });
+
+  test("takeaway orders are counted from the transactions and ride on the eating-out advice", () => {
+    const txs = ALL.slice(1).flatMap((m) => [
+      mkTx("Salary", `${m}-02`, 3000, { category: "Salaris" }),
+      mkTx("Thuisbezorgd.nl", `${m}-10`, -300, { category: "Eten & drinken" }),
+      mkTx("Thuisbezorgd.nl", `${m}-20`, -300, { category: "Eten & drinken" }),
+    ]);
+    const r = run(txs, { profile: family });
+    const rec = r.figures.advice.recommendations.find((x) => x.kind === "reference-gap")!;
+    expect(rec).toMatchObject({
+      category: "Eten & drinken",
+      takeaway: { ordersPerMonth: 2, monthlyCents: 60_000 },
+    });
+  });
+});
diff --git a/packages/core/src/plan/spending.ts b/packages/core/src/plan/spending.ts
index dea84790..52646921 100644
--- a/packages/core/src/plan/spending.ts
+++ b/packages/core/src/plan/spending.ts
@@ -8,17 +8,21 @@ import type { EntityProfile } from "../entities.js";
 import { toEur, type ConversionMode } from "../fx.js";
 import {
   categorySpendPercentiles,
   MAX_HISTORY_PERIODS,
   MIN_HISTORY_PERIODS,
   type PercentileReason,
   type SpendRow,
 } from "../spendPercentile.js";
+import { matchNorm } from "../categories.js";
 import { categorize, type OwnAccounts } from "../views.js";
+import { adviseSpending, householdRefOf, type SpendingAdvice } from "./spendingAdvice.js";
+import type { HouseholdRef } from "./spendingReferences.js";
+import type { SubsFigures } from "./subs.js";
 import { fig } from "./internal.js";
 import { PLAN_THRESHOLDS } from "./thresholds.js";
 import type {
   CalcStep,
   FigureValue,
   Missing,
   PlanFact,
   PlanInput,
@@ -29,24 +33,29 @@ import type {
 /** Every key this section puts in `flat` (the change log labels each one). */
 export const SPENDING_FLAT_IDS = [
   "spend_months",
   "spend_first_month",
   "spend_last_month",
   "spend_foreign_excluded",
   "spend_last_month_total",
   "spend_categories_over_limit",
+  "spend_saving_month",
 ] as const;
 export type SpendingFlatId = (typeof SPENDING_FLAT_IDS)[number];
 
 export const SPENDING_CALC_IDS = [
   "spend-months",
   "spend-median",
   "spend-percentile",
   "over-limit",
+  "judge-reference",
+  "reduce-gap",
+  "reduce-overlap",
+  "reduce-takeaway",
 ] as const;
 export type SpendingCalcId = (typeof SPENDING_CALC_IDS)[number];
 
 export type ExternalBenchmark = {
   source: string;
   year: number;
   householdType: string;
   licenceId: string;
@@ -74,16 +83,22 @@ export type SpendingFigures = {
   /** Full calendar months of history that the spending figures rest on. */
   months: number;
   /** First and last full month the figures rest on (YYYY-MM); null without any. */
   firstMonth: string | null;
   lastMonth: string | null;
   /** Foreign-currency rows left out of every figure (no rate, or separate mode). */
   excludedForeignCount: number;
   rows: SpendHistoryRow[];
+  /** Enough full months to judge categories against a reference. */
+  judgeable: boolean;
+  /** The household the references were chosen for (null: the intake has no answer). */
+  household: HouseholdRef | null | "unsupported";
+  /** High/normal/low per category, reduction advice, and where spending is low. */
+  advice: SpendingAdvice;
   externalBenchmark: ExternalBenchmark | null;
   budgetAdviceLink: "nibud-persoonlijk-budgetadvies";
 };
 
 export type SpendHistoryInput = {
   txs: readonly Tx[];
   accounts: readonly Account[];
   entityProfiles: readonly EntityProfile[];
@@ -109,18 +124,38 @@ export type SpendHistory = {
   /** category -> month -> positive cents. A month without spending is absent. */
   byCategory: Map<string, Map<string, number>>;
   excludedForeignCount: number;
   /** Cents of the rows `skip` dropped, inside the window (0 without `skip`). */
   skippedCents: number;
   /** Keys of in-scope non-savings accounts whose data ends before the last day
    *  of the month before asOf. */
   staleAccounts: string[];
+  /** Takeaway orders per month (counterparty or description names a delivery
+   *  service), inside the window, among eating-out rows. */
+  takeaway: Map<string, { cents: number; count: number }>;
 };
 
+/** Delivery services, as matchNorm fragments. */
+const TAKEAWAY_FRAGMENTS: readonly string[] = [
+  "thuisbezorgd",
+  "uber eats",
+  "ubereats",
+  "deliveroo",
+  "just eat",
+  "justeat",
+  "takeaway",
+  "dominos",
+  "domino s",
+  "pizza hut",
+  "new york pizza",
+  "flink",
+  "gorillas",
+];
+
 /** Per-category outgoing spend for each full calendar month before asOf's month.
  *  A month is full when every in-scope account that has transactions covers it
  *  (first tx by day 3, data to the last day); the months used are the newest
  *  unbroken run of such months. Personal scope, moved categories dropped,
  *  foreign rows without a rate (or all of them in separate mode) excluded and
  *  counted. */
 export function spendHistory(i: SpendHistoryInput): SpendHistory {
   const view = personalView(i.accounts, i.txs, i.entityProfiles);
@@ -172,16 +207,17 @@ export function spendHistory(i: SpendHistoryInput): SpendHistory {
   }
   const months = picked.reverse();
   const inWindow = new Set(months);
 
   const own = scopedOwn(view.accounts, i.own);
   const byCategory = new Map<string, Map<string, number>>();
   let excludedForeignCount = 0;
   let skippedCents = 0;
+  const takeaway = new Map<string, { cents: number; count: number }>();
   for (const t of dated) {
     const m = t.date.slice(0, 7);
     if (!inWindow.has(m) || t.amount >= 0) continue;
     let eur: number | null;
     if (isEurCurrency(t.currency)) eur = t.amount;
     else if (i.mode === "separate") eur = null;
     else eur = toEur(t.amount, t.currency, t.date, i.fxHistory);
     const cat = categorize(t, i.rules, own);
@@ -193,33 +229,43 @@ export function spendHistory(i: SpendHistoryInput): SpendHistory {
     const cents = Math.round(Math.abs(eur) * 100);
     if (i.skip?.(t, cat)) {
       skippedCents += cents;
       continue;
     }
     const per = byCategory.get(cat) ?? new Map<string, number>();
     per.set(m, (per.get(m) ?? 0) + cents);
     byCategory.set(cat, per);
+    if (cat === "Eten & drinken") {
+      const text = matchNorm(`${t.counterparty} ${t.description}`);
+      if (TAKEAWAY_FRAGMENTS.some((f) => text.includes(f))) {
+        const cur = takeaway.get(m) ?? { cents: 0, count: 0 };
+        takeaway.set(m, { cents: cur.cents + cents, count: cur.count + 1 });
+      }
+    }
   }
-  return { months, byCategory, excludedForeignCount, skippedCents, staleAccounts };
+  return { months, byCategory, excludedForeignCount, skippedCents, staleAccounts, takeaway };
 }
 
 const median = (xs: readonly number[]): number | null => {
   if (xs.length === 0) return null;
   const s = [...xs].sort((a, b) => a - b);
   const mid = s.length >> 1;
   return s.length % 2 === 1 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
 };
 
 const FACT_TOP_CATEGORIES = 8;
 const TREND_VS = "previous-3-months";
 
 const prevMonthOf = (asOf: string): string => previousMonths(asOf, 2)[1]!;
 
-export function computeSpending(i: PlanInput): SectionResult<SpendingFigures> {
+export function computeSpending(
+  i: PlanInput,
+  subs: SectionResult<SubsFigures> | null = null,
+): SectionResult<SpendingFigures> {
   const hist = spendHistory({
     txs: i.txs,
     accounts: i.accounts,
     entityProfiles: i.entityProfiles,
     rules: i.rules,
     own: i.own,
     asOf: i.asOf,
     mode: i.mode,
@@ -233,16 +279,38 @@ export function computeSpending(i: PlanInput): SectionResult<SpendingFigures> {
   const win12 = months.slice(-12);
   const win3 = months.slice(-3);
   const win6 = months.slice(-6);
   const limits = i.preferences.categoryLimits;
   // Percentiles need MIN_HISTORY_PERIODS earlier months plus the month being ranked,
   // so status and percentile agree: no number, no on-track.
   const stale = hist.staleAccounts.length > 0 || (last !== null && last !== prevMonthOf(i.asOf));
   const enough = !stale && n >= MIN_HISTORY_PERIODS + 1;
+  const judgeable = !stale && n >= PLAN_THRESHOLDS.spending.judgeMinMonths;
+  const household = householdRefOf(
+    i.profile.householdKind,
+    i.profile.children,
+    Number(i.asOf.slice(0, 4)),
+  );
+  const advice = adviseSpending({
+    months: judgeable ? win6 : [],
+    byCategory: hist.byCategory,
+    household,
+    takeaway: hist.takeaway,
+    subs:
+      subs === null || subs.status === "not-enough-data"
+        ? null
+        : subs.figures.rows.map((r) => ({
+            key: r.key,
+            name: r.name,
+            monthlyCents: r.monthlyCents,
+            overlapGroup: r.overlapGroup,
+          })),
+  });
+  const highCount = advice.judgements.filter((j) => j.level === "high").length;
 
   // Percentiles: the last full month is "now", the months before it the history.
   const pct = new Map<string, { value: number | null; reason: PercentileReason | null }>();
   if (enough && last !== null) {
     const rows: SpendRow[] = [];
     for (const [category, per] of hist.byCategory)
       for (const [m, cents] of per) rows.push({ date: `${m}-01`, category, cents });
     const res = categorySpendPercentiles(rows, {
@@ -324,40 +392,83 @@ export function computeSpending(i: PlanInput): SectionResult<SpendingFigures> {
   let statusReason: StatusReason;
   if (stale) {
     status = "not-enough-data";
     statusReason = { key: "data-stale" };
     for (const key of hist.staleAccounts)
       missing.push({ kind: "account-stale", action: "connect-bank", ref: key });
     if (hist.staleAccounts.length === 0)
       missing.push({ kind: "history-6m", action: "connect-bank" });
-  } else if (!enough) {
+  } else if (!judgeable) {
     status = "not-enough-data";
     statusReason = { key: "history-short-6m" };
     missing.push({ kind: "history-6m", action: "connect-bank" });
   } else if (overRows.length > 0) {
     status = "attention";
     // The same figure the rows show: the longest run among the categories over.
     statusReason = {
       key: "over-limit",
       params: { months: Math.max(...overRows.map((r) => r.overLimitMonths)) },
     };
+  } else if (highCount > 0) {
+    status = "attention";
+    statusReason = { key: "above-reference", params: { count: highCount } };
   } else {
     status = "on-track";
     statusReason = { key: Object.keys(limits).length > 0 ? "within-limits" : "no-limits" };
   }
 
+  if (judgeable)
+    calc.push({
+      id: "judge-reference",
+      inputs: {
+        months_used: fig("count", win6.length),
+        judged: fig("count", advice.judgements.filter((j) => j.level !== null).length),
+        high: fig("count", highCount),
+      },
+      output: fig("count", advice.judgements.filter((j) => j.level !== null).length),
+    });
+  const gaps = advice.recommendations.filter((r) => r.kind === "reference-gap");
+  const overlaps = advice.recommendations.filter((r) => r.kind === "overlap-subscription");
+  const sum = (xs: readonly { savingMonthlyCents: number }[]): number =>
+    xs.reduce((t, r) => t + r.savingMonthlyCents, 0);
+  if (gaps.length > 0)
+    calc.push({
+      id: "reduce-gap",
+      inputs: { categories: fig("count", gaps.length) },
+      output: fig("cents", sum(gaps)),
+    });
+  const takeaways = advice.recommendations.filter((r) => r.kind === "takeaway-frequency");
+  if (takeaways.length > 0)
+    calc.push({
+      id: "reduce-takeaway",
+      inputs: { cut_share: fig("ratio", PLAN_THRESHOLDS.spending.takeawayCutShare) },
+      output: fig("cents", sum(takeaways)),
+    });
+  if (overlaps.length > 0)
+    calc.push({
+      id: "reduce-overlap",
+      inputs: { groups: fig("count", overlaps.length) },
+      output: fig("cents", sum(overlaps)),
+    });
+
   const totalLast = rows.reduce((s, r) => s + r.lastMonthCents, 0);
   const flat: Record<SpendingFlatId, FigureValue> = {
     spend_months: fig("count", n),
     spend_first_month: fig("date", n === 0 ? null : `${months[0]!}-01`),
     spend_last_month: fig("date", last === null ? null : lastDayOfMonth(last)),
     spend_foreign_excluded: fig("count", hist.excludedForeignCount),
     spend_last_month_total: fig("cents", last === null ? null : totalLast),
     spend_categories_over_limit: fig("count", overRows.length),
+    spend_saving_month: fig(
+      "cents",
+      advice.recommendations.length === 0
+        ? null
+        : advice.recommendations.reduce((sum, r) => sum + r.savingMonthlyCents, 0),
+    ),
   };
 
   const facts: PlanFact[] = [];
   const keepFacts = stale
     ? []
     : rows.filter((r, idx) => idx < FACT_TOP_CATEGORIES || r.limitCents !== null);
   for (const r of keepFacts) {
     const h = hash(r.category);
@@ -400,16 +511,19 @@ export function computeSpending(i: PlanInput): SectionResult<SpendingFigures> {
   return {
     section: "spending",
     figures: {
       months: n,
       firstMonth: n === 0 ? null : months[0]!,
       lastMonth: last,
       excludedForeignCount: hist.excludedForeignCount,
       rows,
+      judgeable,
+      household,
+      advice,
       externalBenchmark: null,
       budgetAdviceLink: "nibud-persoonlijk-budgetadvies",
     },
     flat,
     headline: last === null || stale ? null : fig("cents", totalLast),
     status,
     statusReason,
     missing,
diff --git a/packages/core/src/plan/spendingAdvice.test.ts b/packages/core/src/plan/spendingAdvice.test.ts
new file mode 100644
index 00000000..e557263b
--- /dev/null
+++ b/packages/core/src/plan/spendingAdvice.test.ts
@@ -0,0 +1,197 @@
+import { describe, expect, test } from "vitest";
+import { adviseSpending, householdRefOf, type AdviceInput } from "./spendingAdvice.js";
+
+const months = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
+const per = (cents: number | number[]): Map<string, number> =>
+  new Map(months.map((m, k) => [m, Array.isArray(cents) ? cents[k]! : cents]));
+const base = (over: Partial<AdviceInput> = {}): AdviceInput => ({
+  months,
+  byCategory: new Map(),
+  household: { kind: "together", kids: 1 },
+  takeaway: new Map(),
+  subs: [],
+  ...over,
+});
+
+describe("householdRefOf", () => {
+  test("together + child born 2021 in 2026 -> 1 child under 18", () => {
+    expect(householdRefOf("together", [{ birthYear: 2021 }], 2026)).toEqual({
+      kind: "together",
+      kids: 1,
+    });
+  });
+  test("no household answer -> null; an adult child or 4+ children -> unsupported", () => {
+    expect(householdRefOf(null, [], 2026)).toBeNull();
+    expect(householdRefOf("alone", [{ birthYear: 2000 }], 2026)).toBe("unsupported");
+    const four = [1, 2, 3, 4].map((n) => ({ birthYear: 2015 + n }));
+    expect(householdRefOf("together", four, 2026)).toBe("unsupported");
+  });
+});
+
+describe("adviseSpending", () => {
+  test("judges against the CBS typical figure: high above 125%, normal inside, low below 75%", () => {
+    // couple + child: groceries typical 708 eur, eating out typical 291 eur
+    const r = adviseSpending(
+      base({
+        byCategory: new Map([
+          ["Boodschappen", per(100_000)], // 1000 > 1.25 x 708
+          ["Eten & drinken", per(30_000)], // 300 vs 291 -> normal
+          ["Kleding & winkelen", per(5_000)], // 50 vs 240 -> low
+        ]),
+      }),
+    );
+    const by = Object.fromEntries(r.judgements.map((j) => [j.category, j]));
+    expect(by["Boodschappen"]!.level).toBe("high");
+    expect(by["Eten & drinken"]!.level).toBe("normal");
+    expect(by["Kleding & winkelen"]!.level).toBe("low");
+    expect(by["Boodschappen"]!.monthlyCents).toBe(100_000);
+  });
+
+  test("a high category yields a recommendation worth the gap to the typical figure", () => {
+    const r = adviseSpending(base({ byCategory: new Map([["Boodschappen", per(100_000)]]) }));
+    const rec = r.recommendations[0]!;
+    expect(rec.kind).toBe("reference-gap");
+    expect(rec.category).toBe("Boodschappen");
+    expect(rec.savingMonthlyCents).toBe(100_000 - 70_800);
+  });
+
+  test("recommendations are ordered by euros saved per month, largest first", () => {
+    const r = adviseSpending(
+      base({
+        byCategory: new Map([
+          ["Boodschappen", per(100_000)], // gap 29_200
+          ["Eten & drinken", per(60_000)], // gap 60_000 - 29_100 = 30_900
+        ]),
+      }),
+    );
+    expect(r.recommendations.map((x) => x.category)).toEqual(["Eten & drinken", "Boodschappen"]);
+  });
+
+  test("a category with no reference is not judged and says so", () => {
+    const r = adviseSpending(base({ byCategory: new Map([["Transport", per(20_000)]]) }));
+    const j = r.judgements[0]!;
+    expect(j.level).toBeNull();
+    expect(j.why).toBe("no-reference");
+    expect(r.recommendations).toEqual([]);
+  });
+
+  test("no household answer: nothing is judged, every category says why", () => {
+    const r = adviseSpending(
+      base({ household: null, byCategory: new Map([["Boodschappen", per(100_000)]]) }),
+    );
+    expect(r.judgements[0]!.level).toBeNull();
+    expect(r.judgements[0]!.why).toBe("no-household");
+    expect(r.recommendations).toEqual([]);
+  });
+
+  test("an unsupported household says so instead of guessing", () => {
+    const r = adviseSpending(
+      base({ household: "unsupported", byCategory: new Map([["Boodschappen", per(100_000)]]) }),
+    );
+    expect(r.judgements[0]!.why).toBe("household-unsupported");
+  });
+
+  test("takeaway frequency from the user's own transactions rides on the eating-out advice", () => {
+    const tk = new Map(months.map((m) => [m, { cents: 9_000, count: 3 }]));
+    const r = adviseSpending(
+      base({ byCategory: new Map([["Eten & drinken", per(60_000)]]), takeaway: tk }),
+    );
+    const rec = r.recommendations[0]!;
+    if (rec.kind !== "reference-gap") throw new Error("kind");
+    expect(rec.takeaway).toEqual({ ordersPerMonth: 3, monthlyCents: 9_000 });
+  });
+
+  test("takeaway on its own: two or more orders a month, saving is half of what went to delivery (stated assumption)", () => {
+    const tk = new Map(months.map((m) => [m, { cents: 9_000, count: 3 }]));
+    // eating out normal (below 125% of 291), so no reference-gap recommendation exists
+    const r = adviseSpending(base({ byCategory: new Map([["Eten & drinken", per(18_700)]]), takeaway: tk }));
+    const rec = r.recommendations[0]!;
+    expect(rec.kind).toBe("takeaway-frequency");
+    if (rec.kind !== "takeaway-frequency") throw new Error("kind");
+    expect(rec).toMatchObject({ ordersPerMonth: 3, monthlyCents: 9_000, cutShare: 0.5, savingMonthlyCents: 4_500 });
+  });
+
+  test("one takeaway order a month is not worth a recommendation", () => {
+    const tk = new Map(months.map((m) => [m, { cents: 3_000, count: 1 }]));
+    const r = adviseSpending(base({ byCategory: new Map([["Eten & drinken", per(18_700)]]), takeaway: tk }));
+    expect(r.recommendations).toEqual([]);
+  });
+
+  test("when eating out is high the takeaway rides on that recommendation, not a second one", () => {
+    const tk = new Map(months.map((m) => [m, { cents: 9_000, count: 3 }]));
+    const r = adviseSpending(base({ byCategory: new Map([["Eten & drinken", per(60_000)]]), takeaway: tk }));
+    expect(r.recommendations.map((x) => x.kind)).toEqual(["reference-gap"]);
+  });
+
+  test("overlapping subscriptions: saving is the cheapest of the overlapping ones", () => {
+    const sub = (key: string, c: number) => ({
+      key,
+      name: key,
+      monthlyCents: c,
+      overlapGroup: "streaming",
+    });
+    const r = adviseSpending(base({ subs: [sub("a", 1399), sub("b", 1799)] }));
+    const rec = r.recommendations[0]!;
+    expect(rec.kind).toBe("overlap-subscription");
+    expect(rec.savingMonthlyCents).toBe(1399);
+    if (rec.kind !== "overlap-subscription") throw new Error("kind");
+    expect(rec.names).toEqual(["a", "b"]);
+  });
+
+  test("a category below 75% is listed as low, nothing is invented for a normal one", () => {
+    const r = adviseSpending(
+      base({
+        byCategory: new Map([
+          ["Kleding & winkelen", per(5_000)],
+          ["Boodschappen", per(70_000)],
+        ]),
+      }),
+    );
+    expect(r.low.map((j) => j.category)).toEqual(["Kleding & winkelen"]);
+  });
+
+  test("spending below the Nibud minimum is flagged on the judgement", () => {
+    // couple + child food floor 534; 400 is below it (and below 75% of 708 = 531)
+    const r = adviseSpending(base({ byCategory: new Map([["Boodschappen", per(40_000)]]) }));
+    expect(r.judgements[0]!.belowFloor).toBe(true);
+  });
+
+  test("trend: latest half against the earlier half, only with four or more months", () => {
+    const r = adviseSpending(
+      base({
+        byCategory: new Map([
+          ["Boodschappen", per([50_000, 50_000, 50_000, 60_000, 60_000, 60_000])],
+        ]),
+      }),
+    );
+    expect(r.judgements[0]!.trend).toEqual({
+      earlierCents: 50_000,
+      laterCents: 60_000,
+      direction: "up",
+    });
+    const short = adviseSpending(
+      base({ months: months.slice(0, 3), byCategory: new Map([["Boodschappen", per(50_000)]]) }),
+    );
+    expect(short.judgements[0]!.trend).toBeNull();
+  });
+
+  test("non-spending categories are left out", () => {
+    const r = adviseSpending(
+      base({
+        byCategory: new Map([
+          ["Sparen & beleggen", per(40_000)],
+          ["Overboekingen", per(1_000)],
+        ]),
+      }),
+    );
+    expect(r.judgements).toEqual([]);
+  });
+
+  test("fewer than three months: nothing is judged", () => {
+    const r = adviseSpending(
+      base({ months: months.slice(0, 2), byCategory: new Map([["Boodschappen", per(100_000)]]) }),
+    );
+    expect(r.judgements).toEqual([]);
+    expect(r.recommendations).toEqual([]);
+  });
+});
diff --git a/packages/core/src/plan/spendingAdvice.ts b/packages/core/src/plan/spendingAdvice.ts
new file mode 100644
index 00000000..7668890d
--- /dev/null
+++ b/packages/core/src/plan/spendingAdvice.ts
@@ -0,0 +1,252 @@
+import { PLAN_THRESHOLDS } from "./thresholds.js";
+import {
+  hasReference,
+  referenceFor,
+  type HouseholdRef,
+  type Reference,
+} from "./spendingReferences.js";
+
+/** Categories that are money moving, not spending: never judged. */
+const NOT_SPENDING: ReadonlySet<string> = new Set([
+  "Sparen & beleggen",
+  "Overboekingen",
+  "Eigen overboeking",
+  "Tussen personen",
+  "Creditcard afbetaald",
+  "Inkomen",
+]);
+
+export type Level = "high" | "normal" | "low";
+export type NoJudgement = "no-reference" | "no-household" | "household-unsupported";
+
+export type Trend = { earlierCents: number; laterCents: number; direction: "up" | "down" | "flat" };
+
+export type CategoryJudgement = {
+  category: string;
+  /** Mean per month over the full months used (a month without spend counts 0). */
+  monthlyCents: number;
+  months: number;
+  level: Level | null;
+  /** Why there is no level; null when there is one. */
+  why: NoJudgement | null;
+  reference: Reference | null;
+  /** monthlyCents / typical, when judged. */
+  ratio: number | null;
+  /** Spending is below the Nibud minimum for the household (only where Nibud has one). */
+  belowFloor: boolean;
+  trend: Trend | null;
+};
+
+export type Recommendation =
+  | {
+      kind: "reference-gap";
+      category: string;
+      savingMonthlyCents: number;
+      monthlyCents: number;
+      typicalCents: number;
+      reference: Reference;
+      /** The user's own takeaway orders, when the category is eating out. */
+      takeaway: { ordersPerMonth: number; monthlyCents: number } | null;
+    }
+  | {
+      kind: "takeaway-frequency";
+      category: "Eten & drinken";
+      savingMonthlyCents: number;
+      ordersPerMonth: number;
+      monthlyCents: number;
+      /** The assumed share of delivery spend that goes (a scenario). */
+      cutShare: number;
+    }
+  | {
+      kind: "overlap-subscription";
+      category: null;
+      savingMonthlyCents: number;
+      group: string;
+      names: string[];
+      monthlyCents: number[];
+    };
+
+export type SpendingAdvice = {
+  judgements: CategoryJudgement[];
+  recommendations: Recommendation[];
+  /** Judged low: where the household spends little. */
+  low: CategoryJudgement[];
+};
+
+export type AdviceSub = {
+  key: string;
+  name: string;
+  monthlyCents: number;
+  overlapGroup: string | null;
+};
+
+export type AdviceInput = {
+  /** Full months, oldest first. */
+  months: readonly string[];
+  byCategory: ReadonlyMap<string, ReadonlyMap<string, number>>;
+  /** null: the intake has no household answer. */
+  household: HouseholdRef | null | "unsupported";
+  /** Takeaway orders per month inside the window (from the user's transactions). */
+  takeaway: ReadonlyMap<string, { cents: number; count: number }>;
+  subs: readonly AdviceSub[] | null;
+};
+
+/** Children under 18 per the birth year; 0..3 only. An adult child or more than
+ *  three children is outside what Nibud publishes. */
+export function householdRefOf(
+  kind: "alone" | "together" | null,
+  children: readonly { birthYear: number }[],
+  year: number,
+): HouseholdRef | null | "unsupported" {
+  if (kind === null) return null;
+  if (children.some((c) => year - c.birthYear >= 18)) return "unsupported";
+  if (children.length > 3) return "unsupported";
+  return { kind, kids: children.length };
+}
+
+const mean = (xs: readonly number[]): number =>
+  xs.length === 0 ? 0 : Math.round(xs.reduce((s, v) => s + v, 0) / xs.length);
+
+function trendOf(values: readonly number[]): Trend | null {
+  if (values.length < 4) return null;
+  const half = Math.floor(values.length / 2);
+  const earlierCents = mean(values.slice(0, half));
+  const laterCents = mean(values.slice(values.length - half));
+  const d = laterCents - earlierCents;
+  return {
+    earlierCents,
+    laterCents,
+    direction: Math.abs(d) < PLAN_THRESHOLDS.noise.cents ? "flat" : d > 0 ? "up" : "down",
+  };
+}
+
+export function adviseSpending(i: AdviceInput): SpendingAdvice {
+  const T = PLAN_THRESHOLDS.spending;
+  const n = i.months.length;
+  const judgements: CategoryJudgement[] = [];
+  const recommendations: Recommendation[] = [];
+
+  if (n >= T.judgeMinMonths) {
+    for (const [category, per] of i.byCategory) {
+      if (NOT_SPENDING.has(category)) continue;
+      const values = i.months.map((m) => per.get(m) ?? 0);
+      const monthlyCents = mean(values);
+      if (monthlyCents <= 0) continue;
+      const trend = trendOf(values);
+      const none = (why: NoJudgement): CategoryJudgement => ({
+        category,
+        monthlyCents,
+        months: n,
+        level: null,
+        why,
+        reference: null,
+        ratio: null,
+        belowFloor: false,
+        trend,
+      });
+      if (i.household === null) {
+        judgements.push(none("no-household"));
+        continue;
+      }
+      if (i.household === "unsupported") {
+        judgements.push(none("household-unsupported"));
+        continue;
+      }
+      const ref = hasReference(category) ? referenceFor(category, i.household) : null;
+      if (ref === null) {
+        judgements.push(none("no-reference"));
+        continue;
+      }
+      const ratio = monthlyCents / ref.typicalCents;
+      const level: Level = ratio > T.highAbove ? "high" : ratio < T.lowBelow ? "low" : "normal";
+      judgements.push({
+        category,
+        monthlyCents,
+        months: n,
+        level,
+        why: null,
+        reference: ref,
+        ratio,
+        belowFloor: ref.floorCents !== null && monthlyCents < ref.floorCents,
+        trend,
+      });
+      if (level === "high") {
+        const tk = category === "Eten & drinken" ? takeawayOf(i.months, i.takeaway) : null;
+        recommendations.push({
+          kind: "reference-gap",
+          category,
+          savingMonthlyCents: monthlyCents - ref.typicalCents,
+          monthlyCents,
+          typicalCents: ref.typicalCents,
+          reference: ref,
+          takeaway: tk,
+        });
+      }
+    }
+  }
+
+  if (
+    n >= T.judgeMinMonths &&
+    !recommendations.some((r) => r.kind === "reference-gap" && r.category === "Eten & drinken")
+  ) {
+    const tk = takeawayOf(i.months, i.takeaway);
+    if (tk !== null && tk.ordersPerMonth >= T.takeawayMinOrders)
+      recommendations.push({
+        kind: "takeaway-frequency",
+        category: "Eten & drinken",
+        savingMonthlyCents: Math.round(tk.monthlyCents * T.takeawayCutShare),
+        ordersPerMonth: tk.ordersPerMonth,
+        monthlyCents: tk.monthlyCents,
+        cutShare: T.takeawayCutShare,
+      });
+  }
+
+  if (i.subs !== null && n >= T.judgeMinMonths) {
+    const groups = new Map<string, AdviceSub[]>();
+    for (const s of i.subs)
+      if (s.overlapGroup !== null)
+        groups.set(s.overlapGroup, [...(groups.get(s.overlapGroup) ?? []), s]);
+    for (const [group, subs] of groups) {
+      if (subs.length < 2) continue;
+      const sorted = [...subs].sort((a, b) => a.monthlyCents - b.monthlyCents);
+      recommendations.push({
+        kind: "overlap-subscription",
+        category: null,
+        savingMonthlyCents: sorted[0]!.monthlyCents,
+        group,
+        names: subs.map((s) => s.name),
+        monthlyCents: subs.map((s) => s.monthlyCents),
+      });
+    }
+  }
+
+  recommendations.sort(
+    (a, b) =>
+      b.savingMonthlyCents - a.savingMonthlyCents ||
+      (a.category ?? a.kind).localeCompare(b.category ?? b.kind),
+  );
+  judgements.sort(
+    (a, b) => b.monthlyCents - a.monthlyCents || a.category.localeCompare(b.category),
+  );
+  return { judgements, recommendations, low: judgements.filter((j) => j.level === "low") };
+}
+
+function takeawayOf(
+  months: readonly string[],
+  takeaway: ReadonlyMap<string, { cents: number; count: number }>,
+): { ordersPerMonth: number; monthlyCents: number } | null {
+  let cents = 0;
+  let count = 0;
+  for (const m of months) {
+    const t = takeaway.get(m);
+    if (t) {
+      cents += t.cents;
+      count += t.count;
+    }
+  }
+  if (count === 0) return null;
+  return {
+    ordersPerMonth: Math.round((count / months.length) * 10) / 10,
+    monthlyCents: Math.round(cents / months.length),
+  };
+}
diff --git a/packages/core/src/plan/spendingReferences.test.ts b/packages/core/src/plan/spendingReferences.test.ts
new file mode 100644
index 00000000..0ddc2c35
--- /dev/null
+++ b/packages/core/src/plan/spendingReferences.test.ts
@@ -0,0 +1,38 @@
+import { describe, expect, test } from "vitest";
+import { isShowable } from "../advisor/publicFact.js";
+import { referenceFor, spendingReferenceFacts } from "./spendingReferences.js";
+
+describe("spending references", () => {
+  test("Nibud floor is the published row: couple + 1 child, food 534, clothing 162", () => {
+    expect(referenceFor("Boodschappen", { kind: "together", kids: 1 })?.floorCents).toBe(53_400);
+    expect(referenceFor("Kleding & winkelen", { kind: "together", kids: 1 })?.floorCents).toBe(
+      16_200,
+    );
+    expect(referenceFor("Boodschappen", { kind: "alone", kids: 0 })?.floorCents).toBe(27_200);
+  });
+  test("CBS typical is the 2020 yearly average moved to 2025 prices (oracle by hand)", () => {
+    // couple with children, food: 6.5k a year = 541.67 a month, x 144.81/110.74
+    const r = referenceFor("Boodschappen", { kind: "together", kids: 1 })!;
+    expect(r.typicalCents).toBe(Math.round(((6500 / 12) * 144.81) / 110.74) * 100);
+    expect(r.typicalCents).toBe(70_800);
+    expect(r.typical.type).toBe("couple-kids");
+  });
+  test("a category without a published reference has none", () => {
+    expect(referenceFor("Transport", { kind: "together", kids: 1 })).toBeNull();
+    expect(referenceFor("Entertainment", { kind: "alone", kids: 0 })).toBeNull();
+  });
+  test("a household outside the published rows has none (4 children)", () => {
+    expect(referenceFor("Boodschappen", { kind: "together", kids: 4 })).toBeNull();
+  });
+  test("eating out has a typical figure but no Nibud floor", () => {
+    const r = referenceFor("Eten & drinken", { kind: "together", kids: 1 })!;
+    expect(r.floorCents).toBeNull();
+    expect(r.typicalCents).toBe(Math.round(((2600 / 12) * 155.31) / 115.8) * 100);
+  });
+  test("every figure is a showable public fact", () => {
+    const facts = spendingReferenceFacts();
+    expect(facts.length).toBeGreaterThan(30);
+    expect(facts.every(isShowable)).toBe(true);
+    expect(new Set(facts.map((f) => f.id)).size).toBe(facts.length);
+  });
+});
diff --git a/packages/core/src/plan/spendingReferences.ts b/packages/core/src/plan/spendingReferences.ts
new file mode 100644
index 00000000..1b588df9
--- /dev/null
+++ b/packages/core/src/plan/spendingReferences.ts
@@ -0,0 +1,184 @@
+import type { PublicFact } from "../advisor/publicFact.js";
+
+/* Outside reference figures for "Uitgaven per categorie". Every number below
+ * was read from its source on CHECKED_ON; the source URL is on the entry. They
+ * are public facts, not LaVega's opinion. Two layers:
+ *   - floor: Nibud minimum example budget (the social minimum, July 2025). A
+ *     floor, not a norm: it says what a household needs at least.
+ *   - typical: the CBS household budget survey (2020, the latest published),
+ *     average spend of a household of that type, moved to 2025 prices with the
+ *     CBS consumer price index of the same category. */
+
+export const CHECKED_ON = "2026-10-27";
+export const CHECKED_BY = "claude-agent (extracted from the source; owner check pending)";
+
+export const NIBUD_SOURCE = {
+  id: "nibud-minimum-2025",
+  name: "Nibud minimumvoorbeeldbegrotingen, juli 2025",
+  url: "https://www.nvvk.nl/l/library/download/urn:uuid:a0154979-3659-4407-8462-4009aab6144c/nibud+minimumvoorbeeldbegrotingen+juli+2025%5B13%5D.pdf",
+} as const;
+export const CBS_SPEND_SOURCE = {
+  id: "cbs-85419",
+  name: "CBS StatLine 85419NED, Bestedingen huishoudens (budgetonderzoek 2020)",
+  url: "https://opendata.cbs.nl/#/CBS/nl/dataset/85419NED/table",
+} as const;
+export const CBS_CPI_SOURCE = {
+  id: "cbs-83131",
+  name: "CBS StatLine 83131NED, Consumentenprijzen (2015=100), jaargemiddelde 2020 en 2025",
+  url: "https://opendata.cbs.nl/#/CBS/nl/dataset/83131NED/table",
+} as const;
+export type ReferenceSource = typeof NIBUD_SOURCE | typeof CBS_SPEND_SOURCE | typeof CBS_CPI_SOURCE;
+
+/** The household types the references exist for. `kids` counts children under
+ *  18 and is 0..3 (Nibud publishes no row for more). */
+export type HouseholdRef = { kind: "alone" | "together"; kids: number };
+
+/** Nibud: whole euros per month. Rows are 0, 1, 2, 3 children; the children in
+ *  the Nibud example are 8; 8 and 13; 11, 13 and 15 years old. */
+const NIBUD_MIN = {
+  alone: {
+    voeding: [272, 381, 508, 696],
+    kleding: [62, 101, 162, 209],
+  },
+  together: {
+    voeding: [495, 534, 634, 822],
+    kleding: [123, 162, 224, 271],
+  },
+} as const;
+
+/** The ages the Nibud example assumes, per number of children. */
+export const NIBUD_EXAMPLE_AGES: readonly (readonly number[])[] = [[], [8], [8, 13], [11, 13, 15]];
+
+type CbsType = "alone" | "couple" | "couple-kids" | "single-parent";
+/** CBS 2020, thousand euros per year (the table has one decimal). */
+const CBS_2020_KEUR = {
+  food: { alone: 2.7, couple: 4.8, "couple-kids": 6.5, "single-parent": 4.1 },
+  clothing: { alone: 0.7, couple: 1.4, "couple-kids": 2.5, "single-parent": 1.5 },
+  restaurants: { alone: 0.9, couple: 1.9, "couple-kids": 2.6, "single-parent": 1.4 },
+} as const;
+/** CBS consumer price index 2015=100, year averages: [2020, 2025]. */
+const CPI = {
+  food: [110.74, 144.81],
+  clothing: [100.29, 115.36],
+  restaurants: [115.8, 155.31],
+} as const;
+type CbsGroup = keyof typeof CBS_2020_KEUR;
+
+export const cbsTypeOf = (h: HouseholdRef): CbsType =>
+  h.kind === "alone"
+    ? h.kids > 0
+      ? "single-parent"
+      : "alone"
+    : h.kids > 0
+      ? "couple-kids"
+      : "couple";
+
+/** A category LaVega has a reference for, and what the reference is made of. */
+export type ReferenceKey = "Boodschappen" | "Kleding & winkelen" | "Eten & drinken";
+const MAP: Record<
+  ReferenceKey,
+  {
+    nibud: "voeding" | "kleding" | null;
+    cbs: CbsGroup;
+    nibudLabel: string | null;
+    cbsLabel: string;
+  }
+> = {
+  Boodschappen: {
+    nibud: "voeding",
+    cbs: "food",
+    nibudLabel: "voeding",
+    cbsLabel: "voedingsmiddelen en alcoholvrije dranken",
+  },
+  "Kleding & winkelen": {
+    nibud: "kleding",
+    cbs: "clothing",
+    nibudLabel: "kleding",
+    cbsLabel: "kleding en schoenen",
+  },
+  "Eten & drinken": {
+    nibud: null,
+    cbs: "restaurants",
+    nibudLabel: null,
+    cbsLabel: "restaurants en hotels",
+  },
+};
+
+export const hasReference = (category: string): category is ReferenceKey => category in MAP;
+
+export type Reference = {
+  /** Typical monthly spend for this household type, 2025 prices, cents. */
+  typicalCents: number;
+  /** Nibud minimum, cents per month; null when Nibud has none for the category. */
+  floorCents: number | null;
+  /** The numbers behind `typicalCents`, so the page can show the sum. */
+  typical: { cbsYearlyCents2020: number; cpi2020: number; cpi2025: number; type: CbsType };
+  nibudAges: readonly number[] | null;
+  sources: ReferenceSource[];
+  cbsLabel: string;
+  nibudLabel: string | null;
+};
+
+/** The reference for a category and household, or null when there is none
+ *  (the category is not covered, or the household is outside what is published). */
+export function referenceFor(category: string, h: HouseholdRef): Reference | null {
+  if (!hasReference(category)) return null;
+  if (!Number.isInteger(h.kids) || h.kids < 0 || h.kids > 3) return null;
+  const m = MAP[category];
+  const type = cbsTypeOf(h);
+  const yearly2020 = Math.round(CBS_2020_KEUR[m.cbs][type] * 1000 * 100);
+  const [a, b] = CPI[m.cbs];
+  const typicalCents = Math.round((yearly2020 / 12 / 100) * (b / a)) * 100;
+  const floor = m.nibud === null ? null : NIBUD_MIN[h.kind][m.nibud][h.kids]! * 100;
+  return {
+    typicalCents,
+    floorCents: floor,
+    typical: { cbsYearlyCents2020: yearly2020, cpi2020: a, cpi2025: b, type },
+    nibudAges: floor === null ? null : (NIBUD_EXAMPLE_AGES[h.kids] ?? null),
+    sources:
+      floor === null
+        ? [CBS_SPEND_SOURCE, CBS_CPI_SOURCE]
+        : [NIBUD_SOURCE, CBS_SPEND_SOURCE, CBS_CPI_SOURCE],
+    cbsLabel: m.cbsLabel,
+    nibudLabel: m.nibudLabel,
+  };
+}
+
+/** Every figure above as a PublicFact (value + source + date), for the
+ *  build check that each one is showable. */
+export function spendingReferenceFacts(): PublicFact[] {
+  const out: PublicFact[] = [];
+  const base = { verifiedOn: CHECKED_ON, verifiedBy: CHECKED_BY };
+  for (const kind of ["alone", "together"] as const)
+    for (const cat of ["voeding", "kleding"] as const)
+      NIBUD_MIN[kind][cat].forEach((v, kids) =>
+        out.push({
+          id: `spendref:nibud:${kind}:${kids}:${cat}`,
+          textKey: `spendref.nibud.${cat}`,
+          value: v,
+          source: NIBUD_SOURCE.name,
+          sourceUrl: NIBUD_SOURCE.url,
+          ...base,
+        }),
+      );
+  for (const g of Object.keys(CBS_2020_KEUR) as CbsGroup[]) {
+    for (const [t, v] of Object.entries(CBS_2020_KEUR[g]))
+      out.push({
+        id: `spendref:cbs:${g}:${t}`,
+        textKey: `spendref.cbs.${g}`,
+        value: v,
+        source: CBS_SPEND_SOURCE.name,
+        sourceUrl: CBS_SPEND_SOURCE.url,
+        ...base,
+      });
+    out.push({
+      id: `spendref:cpi:${g}`,
+      textKey: `spendref.cpi.${g}`,
+      value: `${CPI[g][0]} -> ${CPI[g][1]}`,
+      source: CBS_CPI_SOURCE.name,
+      sourceUrl: CBS_CPI_SOURCE.url,
+      ...base,
+    });
+  }
+  return out;
+}
diff --git a/packages/core/src/plan/thresholds.test.ts b/packages/core/src/plan/thresholds.test.ts
index f5c1d933..5c35738b 100644
--- a/packages/core/src/plan/thresholds.test.ts
+++ b/packages/core/src/plan/thresholds.test.ts
@@ -28,16 +28,21 @@ test("the table holds the specified values", () => {
   expect(PLAN_THRESHOLDS.version).toBe("plan-thresholds-1");
   expect(PLAN_THRESHOLDS.month).toEqual({
     roomShareOnTrack: 0.1,
     history: { minDays: 60 },
   });
   expect(PLAN_THRESHOLDS.spending).toEqual({
     minMonths: 6,
     overLimitMonths: 2,
+    judgeMinMonths: 3,
+    highAbove: 1.25,
+    lowBelow: 0.75,
+    takeawayMinOrders: 2,
+    takeawayCutShare: 0.5,
   });
   expect(PLAN_THRESHOLDS.cards).toEqual({
     betterCardMargin: 0.1,
     horizonMonths: 12,
   });
   expect(PLAN_THRESHOLDS.goals.within12Months).toBe(12);
   expect(PLAN_THRESHOLDS.scenarioRates).toEqual([0, 0.02, 0.04, 0.06]);
 });
diff --git a/packages/core/src/plan/thresholds.ts b/packages/core/src/plan/thresholds.ts
index b028edac..7fe1b3fb 100644
--- a/packages/core/src/plan/thresholds.ts
+++ b/packages/core/src/plan/thresholds.ts
@@ -6,17 +6,32 @@ import {
 /* The ONE table for every plan cut-off. Placeholders chosen by the builder for
  * the first launch; they are NOT research-backed. Change a number here and
  * nowhere else. */
 export const PLAN_THRESHOLDS = {
   version: "plan-thresholds-1",
   month: { roomShareOnTrack: 0.1, history: { minDays: 60 } },
   /** Longer than this to close a buffer gap reads as not reachable. */
   buffer: { maxCloseMonths: 120 },
-  spending: { minMonths: 6, overLimitMonths: 2 },
+  spending: {
+    minMonths: 6,
+    overLimitMonths: 2,
+    /** Full months needed before a category is judged against a reference. */
+    judgeMinMonths: 3,
+    /** Above this share of the typical figure a category is called high. LaVega's
+     *  own margin (the sources give averages, not limits). */
+    highAbove: 1.25,
+    /** Below this share of the typical figure a category is called low. */
+    lowBelow: 0.75,
+    /** Delivery orders a month from which a takeaway tip is shown. */
+    takeawayMinOrders: 2,
+    /** The share of delivery spend the takeaway tip assumes can go (a stated
+     *  scenario, not a measured figure). */
+    takeawayCutShare: 0.5,
+  },
   subscriptions: {
     minDays: 90,
     /** Shared with `subscriptionPriceIncreases`, not mirrored. */
     increasePctMin: PRICE_INCREASE_MIN_PCT,
     increaseCentsMin: PRICE_INCREASE_MIN_CENTS,
   },
   cards: { betterCardMargin: 0.1, horizonMonths: 12 },
   goals: { within12Months: 12 },
diff --git a/packages/core/src/plan/types.ts b/packages/core/src/plan/types.ts
index 3d9b1ccc..40f7d448 100644
--- a/packages/core/src/plan/types.ts
+++ b/packages/core/src/plan/types.ts
@@ -53,16 +53,17 @@ export const STATUS_REASON_KEYS = [
   "debt-payments",
   "debt-payment-below-interest",
   "debt-rate-missing",
   "debts-not-asked",
   // spending
   "within-limits",
   "no-limits",
   "over-limit",
+  "above-reference",
   "history-short-6m",
   "data-stale",
   // subscriptions
   "clean",
   "price-increase",
   "overlap",
   "none-short-history",
   // cards
```
