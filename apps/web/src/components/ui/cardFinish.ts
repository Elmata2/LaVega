/* Finish picker for CardArt. Pure and deterministic: the same bank + product
 * always gets the same finish. Premium-sounding product names get metal/black. */

export type CardFinish = {
  id: string;
  /** CSS background (gradient or solid). */
  background: string;
  /** Text colour on the face; every finish holds it at 4.5:1 or better. */
  ink: string;
};

export const FINISHES: readonly CardFinish[] = [
  { id: "black", background: "linear-gradient(135deg, #2b2b2e 0%, #0b0b0c 100%)", ink: "#f5f5f7" },
  {
    id: "graphite",
    background: "linear-gradient(135deg, #5b6068 0%, #34373d 100%)",
    ink: "#f5f5f7",
  },
  { id: "silver", background: "linear-gradient(135deg, #e6e8ec 0%, #aeb3bb 100%)", ink: "#1d1d1f" },
  { id: "rose", background: "linear-gradient(135deg, #f3b9c4 0%, #d9798f 100%)", ink: "#2a0f17" },
  {
    id: "blue-violet",
    background: "linear-gradient(135deg, #4a6be0 0%, #7a4de0 100%)",
    ink: "#ffffff",
  },
  {
    id: "green-grey",
    background: "linear-gradient(135deg, #5f7a6e 0%, #3d5047 100%)",
    ink: "#ffffff",
  },
  { id: "sand", background: "linear-gradient(135deg, #e9dfcf 0%, #c4b59b 100%)", ink: "#2b2418" },
];

const byId = (id: string): CardFinish => FINISHES.find((f) => f.id === id)!;

const PREMIUM = /\b(metal|ultra|platinum|black|infinite|reserve|signature|world elite)\b/i;
const SILVER = /\b(silver|zilver|titanium)\b/i;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pickFinish(bank: string | undefined, product: string): CardFinish {
  if (PREMIUM.test(product)) return byId(/black/i.test(product) ? "black" : "graphite");
  if (SILVER.test(product)) return byId("silver");
  const key = `${(bank ?? "").trim().toLowerCase()}|${product.trim().toLowerCase()}`;
  return FINISHES[hash(key) % FINISHES.length]!;
}
