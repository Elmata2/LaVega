import { useId } from "react";
import useBrandRamps from "../../useBrandRamps.js";
import { cardLogo } from "./bankLogo.js";
import CardFace, { BankLogoChip } from "./CardFace.js";

/* The small card in the comparison columns: the same face as the Home cards
 * (CardFace), plus a chip, a contactless mark and a plain-text network word. It
 * is decoration only (aria-hidden); the real name stays text in the tile. The
 * bank logo is the bundled one in its legibility chip, never fetched. No network
 * logos: the network is a typographic word. */

export type CardNetwork = "visa" | "mastercard" | "amex";

const NETWORK_WORD: Record<CardNetwork, string> = {
  visa: "VISA",
  mastercard: "Mastercard",
  amex: "AMEX",
};

export default function CardArt({
  bank,
  product,
  network,
  className,
}: {
  bank?: string;
  product: string;
  network?: CardNetwork;
  className?: string;
}) {
  const ramps = useBrandRamps();
  const logo = cardLogo(bank, product);
  /* One gradient id per card: a shared id breaks when one card unmounts. */
  const gradId = `card-art-gold-${useId().replace(/:/g, "")}`;
  return (
    <CardFace
      size="sm"
      bank={bank}
      product={product}
      ramps={ramps}
      testId="card-art"
      aria-hidden="true"
      {...(className === undefined ? {} : { className })}
    >
      <span className="card-art-name">
        {logo ? <BankLogoChip logo={logo} size={14} /> : null}
        {product}
      </span>
      <svg className="card-art-chip" viewBox="0 0 26 20" width="26" height="20">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f2dc9b" />
            <stop offset="1" stopColor="#c49a3c" />
          </linearGradient>
        </defs>
        <rect
          x="0.5"
          y="0.5"
          width="25"
          height="19"
          rx="4"
          fill={`url(#${gradId})`}
          stroke="rgba(0,0,0,0.3)"
        />
        <path
          d="M0.5 7h25M0.5 13h25M9 0.5v19M17 0.5v19"
          stroke="rgba(0,0,0,0.28)"
          strokeWidth="0.8"
          fill="none"
        />
      </svg>
      <svg
        className="card-art-nfc"
        viewBox="0 0 16 16"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      >
        <path d="M3 5a4 4 0 0 1 0 6M6.5 3.5a6.5 6.5 0 0 1 0 9M10 2a9 9 0 0 1 0 12" />
      </svg>
      {network !== undefined && <span className="card-art-network">{NETWORK_WORD[network]}</span>}
    </CardFace>
  );
}
