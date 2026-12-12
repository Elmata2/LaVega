import { expect, test } from "vitest";
import { productFeesById } from "@lavega/core";
import { CATALOGUE_ENTRIES } from "./catalogue-rates";

test("Trade Republic's interest on the cash balance has a stated zero fee, so Optimise can price it", () => {
  const fee = productFeesById(CATALOGUE_ENTRIES).get(
    "trade-republic-spaarrekening-rente-op-kassaldo",
  );
  expect(fee?.amount.perYearCents).toBe(0);
});
