import { APP_NAME } from "@/lib/brand";

export type HfLogoVariant = "horizontal" | "monogram";
export type HfLogoTone = "light" | "dark" | "auto";
const RATIO: Record<HfLogoVariant, number> = { horizontal: 426 / 90, monogram: 94 / 75 };

export const hfLogoSrc = (variant: HfLogoVariant, tone: Exclude<HfLogoTone, "auto">): string =>
  `/brand/hf-${variant}-on-${tone}.svg`;

export default function HfLogo({ variant = "horizontal", tone = "light", height = 28, decorative = false, className }: {
  variant?: HfLogoVariant; tone?: HfLogoTone; height?: number; decorative?: boolean; className?: string;
}) {
  const width = Math.round(height * RATIO[variant]);
  const one = (t: Exclude<HfLogoTone, "auto">, extra?: string) => (
    // eslint-disable-next-line @next/next/no-img-element -- static SVG in public/
    <img key={t} src={hfLogoSrc(variant, t)} alt={decorative || extra ? "" : APP_NAME}
      aria-hidden={decorative || extra ? true : undefined} width={width} height={height}
      className={[className, extra].filter(Boolean).join(" ") || undefined}
      data-hf-logo={variant} data-tone={t} draggable={false} />
  );
  if (tone !== "auto") return one(tone);
  return <span className="hf-logo-auto" role={decorative ? undefined : "img"}
    aria-label={decorative ? undefined : APP_NAME} aria-hidden={decorative ? true : undefined}>
    {one("light", "hf-logo-on-light")}{one("dark", "hf-logo-on-dark")}
  </span>;
}
