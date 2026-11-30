import type { ReactNode } from "react";
import { cn } from "@lavega/ui";
import type { BrandRamps } from "../../brandColors.js";
import type { BankLogo } from "../../assets/bank-logos.generated.js";
import { resolveFace } from "./resolveFace.js";

/* The one card face. Home cards (size "lg", real content as children) and the
 * comparison columns (size "sm", via CardArt) both render through this, so the
 * gradient, sheen, logo chip and hover are identical.
 *
 * Logos stay bundled: a logo request would tell a server which bank the user
 * banks with (see the note in KaartenBlock). */

/** The cursor-following sheen position; pure so it is testable without a mouse. */
export function sheenTransform(
  rect: { left: number; top: number },
  clientX: number,
  clientY: number,
): string {
  const x = Math.round(clientX - rect.left);
  const y = Math.round(clientY - rect.top);
  return `translate3d(${x}px, ${y}px, 0)`;
}

/** The bank's mark in its white legibility chip. Decorative: the name is text. */
export function BankLogoChip({ logo, size = 16 }: { logo: BankLogo; size?: number }) {
  return (
    <img
      src={logo.dataUri}
      alt=""
      className="bank-logo"
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        objectFit: "contain",
        background: "var(--card-text)",
        borderRadius: 3,
        padding: 1,
        marginRight: 6,
        verticalAlign: "-3px",
      }}
    />
  );
}

export default function CardFace({
  bank,
  product,
  ramps,
  fallback,
  size,
  className,
  children,
  testId,
  ...aria
}: {
  bank?: string | undefined;
  product: string;
  ramps: BrandRamps;
  fallback?: string;
  size: "sm" | "lg";
  className?: string;
  children?: ReactNode;
  testId?: string;
  "aria-label"?: string;
  "aria-hidden"?: "true";
}) {
  const f = resolveFace({ bank, product, ramps, ...(fallback === undefined ? {} : { fallback }) });
  const Tag = size === "lg" ? "article" : "div";
  return (
    <Tag
      {...aria}
      data-testid={testId}
      data-finish={f.id}
      data-face-source={f.source}
      data-metal={f.metal ? "true" : undefined}
      className={cn("bank-card", size === "sm" && "card-art", className)}
      style={{ background: f.background, color: f.ink }}
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse") return;
        const sheen = e.currentTarget.querySelector<HTMLElement>(".bank-card-sheen");
        if (!sheen) return;
        sheen.style.transform = sheenTransform(
          e.currentTarget.getBoundingClientRect(),
          e.clientX,
          e.clientY,
        );
      }}
    >
      <span className="bank-card-sheen" aria-hidden="true" />
      {children}
    </Tag>
  );
}
