import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MR_NL_TRANSFER } from "@lavega/core";
import { comparePartners, describeDifference, parsePartnerPage } from "./transferPartnersCheck.js";

const PAGE = readFileSync(
  new URL("./__fixtures__/amex-nl-transfer-partners.html", import.meta.url),
  "utf8",
);

describe("transfer partner check", () => {
  it("reads every stored partner from the page", () => {
    expect(parsePartnerPage(PAGE)).toHaveLength(MR_NL_TRANSFER.partners.length);
  });

  it("finds no difference on the unchanged page", () => {
    expect(comparePartners(parsePartnerPage(PAGE))).toEqual([]);
  });

  it("names Flying Blue when its ratio changes to 3:1", () => {
    const edited = PAGE.replace(
      '2 Membership Rewards punten = <span class="">1 Miles',
      '3 Membership Rewards punten = <span class="">1 Miles',
    );
    expect(edited).not.toBe(PAGE);
    const diffs = comparePartners(parsePartnerPage(edited));
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({
      kind: "ratio",
      id: "flying-blue",
      stored: "2:1",
      found: "3:1",
    });
    expect(describeDifference(diffs[0]!)).toContain("Flying Blue");
  });

  it("reports an extra partner block as new", () => {
    const extra =
      '<li class="product-item"><div class="product-item-top"><a href="https://x/partner/Qantas/Qantas/QF-01?a=b"></a><h4 class="txtC">Qantas </h4><ul><li class="ratio"><div class="specs">2 Membership Rewards punten = <span>1 Qantas punt</span></div></li></ul></div></li>\n';
    const diffs = comparePartners(parsePartnerPage(PAGE.replace("</ul>\n", `${extra}</ul>\n`)));
    expect(diffs).toEqual([{ kind: "new-partner", name: "Qantas", found: "2:1" }]);
  });

  const blocks = PAGE.split(/(?=<li class="product-item)/);
  const withoutBlock = (needle: string) => blocks.filter((b) => !b.includes(needle)).join("");

  it("reports a partner that left the page", () => {
    const diffs = comparePartners(parsePartnerPage(withoutBlock("/partner/Cathay/")));
    expect(diffs).toEqual([{ kind: "missing-partner", id: "cathay", name: "Cathay" }]);
  });

  it("reports an unknown partner block without a ratio sentence as new", () => {
    const extra =
      '<li class="product-item"><div class="product-item-top"><a href="https://x/partner/Qantas/Qantas/QF-01?a=b"></a><h4 class="txtC">Qantas </h4></div></li>\n';
    const diffs = comparePartners(parsePartnerPage(PAGE.replace("</ul>\n", `${extra}</ul>\n`)));
    expect(diffs).toEqual([{ kind: "new-partner", name: "Qantas", found: "?" }]);
  });

  it("reports a known partner whose ratio sentence vanished as unreadable", () => {
    const edited = PAGE.replace("2 Membership Rewards punten =", "twee punten voor");
    expect(edited).not.toBe(PAGE);
    const diffs = comparePartners(parsePartnerPage(edited));
    expect(diffs).toEqual([{ kind: "unreadable", id: "flying-blue", name: "Flying Blue" }]);
    expect(describeDifference(diffs[0]!)).toContain("ratio not found");
  });

  it("reports a block without a partner link as new, named by its heading", () => {
    const edited = PAGE.replace(
      /<a class="participant-logo" href="[^"]*\/partner\/Cathay\/[^"]*"/,
      '<a class="participant-logo" href="https://x/elsewhere"',
    );
    expect(edited).not.toBe(PAGE);
    const diffs = comparePartners(parsePartnerPage(edited));
    expect(diffs).toContainEqual({ kind: "new-partner", name: "Cathay", found: "3:1" });
    expect(diffs).toContainEqual({ kind: "missing-partner", id: "cathay", name: "Cathay" });
  });

  it("reads a thousands separator and refuses a decimal ratio", () => {
    const thousand = PAGE.replace(
      '3 Membership Rewards punten = <span class="">1 Cathay',
      '1.000 Membership Rewards punten = <span class="">500 Cathay',
    );
    expect(parsePartnerPage(thousand).find((b) => b.slug === "Cathay")?.ratio).toEqual({
      fromPoints: 1000,
      toUnits: 500,
    });
    const decimal = PAGE.replace(
      '3 Membership Rewards punten = <span class="">1 Cathay',
      '2,5 Membership Rewards punten = <span class="">1 Cathay',
    );
    expect(comparePartners(parsePartnerPage(decimal))).toEqual([
      { kind: "unreadable", id: "cathay", name: "Cathay" },
    ]);
  });

  it("fails when the page has no partner blocks at all", () => {
    const diffs = comparePartners(parsePartnerPage("<html>layout changed</html>"));
    expect(diffs).toEqual([{ kind: "no-blocks" }]);
    expect(describeDifference(diffs[0]!)).toContain("layout changed");
  });
});
