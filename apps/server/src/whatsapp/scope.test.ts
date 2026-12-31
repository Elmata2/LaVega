import { expect, test } from "vitest";
import { moneyFor } from "./scope.js";

const none = { accounts: [], txs: [] };

test.each([
  ["Wat gaf mijn bedrijf uit?", "zakelijk"],
  ["En mijn eigen bedrijf?", "zakelijk"],
  ["Wat gaven onze bedrijven uit?", "zakelijk"],
  ["Wat gaf ik zakelijk uit?", "zakelijk"],
  ["Wat waren de zakelijke uitgaven?", "zakelijk"],
  ["Wat gaf mijn BV uit?", "zakelijk"],
  ["Wat zijn mijn bedrijfsuitgaven?", "zakelijk"],
  ["Wat staat er op mijn bedrijfsrekening?", "zakelijk"],
  ["What did my business spend?", "zakelijk"],
  ["What did my company spend?", "zakelijk"],
  ["bij welk bedrijf gaf ik het meest uit", "persoonlijk"],
  ["welke bedrijven betaalde ik deze maand?", "persoonlijk"],
  ["Which company did I pay the most?", "persoonlijk"],
  ["Wat gaf ik uit, bv. gisteren?", "persoonlijk"],
])("the scope of %s is %s", (question, scope) => {
  expect(moneyFor(question, [], [], none).scope).toBe(scope);
});

test.each([
  "En privé?",
  "en prive?",
  "en privé?".normalize("NFD"),
  "wat staat er op mijn privérekening?",
  "wat staat er op mijn priverekening?",
  "en mijn privé-uitgaven?",
  "wat gaf ik persoonlijk uit?",
  "en mijn persoonlijke uitgaven?",
  "en van mijn eigen geld?",
  "and my personal spending?",
])("%s goes back to personal after a business question", (question) => {
  const history = [{ role: "user", content: "wat gaf mijn bedrijf uit?" }];
  expect(moneyFor(question, history, [], none).scope).toBe("persoonlijk");
});
