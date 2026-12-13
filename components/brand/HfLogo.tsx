import { APP_NAME } from "@/lib/brand";

/** Round 3 launch art. The existing public URLs still serve installed clients.
 * The ink version sits on light cards. On a dark surface dash.css picks the active look.
 * Auto draws the pair and exposes just one accessible name. */
export type HfLogoVariant = "horizontal" | "monogram";
export type HfLogoTone = "light" | "dark" | "auto";

/** viewBox width / height of each artwork (public/brand/*.svg). */
const RATIO: Record<HfLogoVariant, number> = { horizontal: 426 / 90, monogram: 94 / 75 };

export function hfLogoSrc(variant: HfLogoVariant, tone: Exclude<HfLogoTone, "auto">): string {
  return `/brand/hf-${variant}-on-${tone}.svg`;
}

export default function HfLogo({
  variant = "horizontal",
  tone = "light",
  height = 28,
  decorative = false,
  className,
}: {
  variant?: HfLogoVariant;
  tone?: HfLogoTone;
  height?: number;
  decorative?: boolean;
  className?: string;
}) {
  const width = Math.round(height * RATIO[variant]);
  const one = (t: Exclude<HfLogoTone, "auto">, extra?: string) => (
    // eslint-disable-next-line @next/next/no-img-element -- a static SVG in public/; the optimiser adds nothing
    <img
      key={t}
      src={hfLogoSrc(variant, t)}
      alt={decorative || extra ? "" : APP_NAME}
      aria-hidden={decorative || extra ? true : undefined}
      width={width}
      height={height}
      className={[className, extra].filter(Boolean).join(" ") || undefined}
      data-hf-logo={variant}
      data-tone={t}
      draggable={false}
    />
  );
  if (tone !== "auto") return one(tone);
  // Both files, one visible: the ground picks. The first carries the name, the twin is hidden.
  return (
    <span className="hf-logo-auto" role={decorative ? undefined : "img"} aria-label={decorative ? undefined : APP_NAME}
      aria-hidden={decorative ? true : undefined}>
      {one("light", "hf-logo-on-light")}
      {one("dark", "hf-logo-on-dark")}
    </span>
  );
}
