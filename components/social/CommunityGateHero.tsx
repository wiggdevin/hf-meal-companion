"use client";

import { Kit, Runner } from "@/components/jados/Kit";
import { OPT_IN_RULES_LINE } from "@/components/social/CommunityOptInCard";

type SamplePreview = {
  id: string;
  title: string;
  meta: string;
  image?: string;
  runner?: boolean;
};

/** Illustrated sample cards — zero real user data, non-interactive and aria-hidden. */
const SAMPLE_PREVIEWS: readonly SamplePreview[] = [
  {
    id: "sample-bowl",
    title: "Salmon rice bowl",
    meta: "$7.40 · 42 g protein",
    image: "/meal-art/salmon.webp",
  },
  {
    id: "sample-run",
    title: "Hill intervals · 30 min",
    meta: "Eastside Run Club",
    runner: true,
  },
  {
    id: "sample-oats",
    title: "Overnight berry oats",
    meta: "$3.20 · Sugar tribe",
    image: "/meal-art/oats-porridge.webp",
  },
];

export default function CommunityGateHero({
  onJoinClick,
}: {
  onJoinClick: () => void;
}) {
  return (
    <section
      className="community-gate"
      aria-labelledby="community-gate-heading"
      data-testid="community-gate-hero"
    >
      <h2 id="community-gate-heading" className="sr-only">
        Join JADOS Community
      </h2>

      <Kit screen="community">
        <div className="media-card community-gate-hero">
          <div className="media-card-bg" aria-hidden="true">
            <Runner />
          </div>

          <span className="media-card-layer community-gate-overline">
            JADOS / COMMUNITY · 18+
          </span>

          <div className="media-card-layer community-gate-copy">
            <h3 className="community-gate-title">
              Cook, train and share with your circle.
            </h3>
            <p className="community-gate-note">
              Opt in to post and follow. Private planning stays private.
            </p>
            <button
              type="button"
              className="community-gate-cta min-h-11"
              onClick={onJoinClick}
            >
              Join the community
            </button>
          </div>
        </div>
      </Kit>

      <p className="community-gate-rules">{OPT_IN_RULES_LINE}</p>

      <div
        className="community-sample-rail"
        aria-hidden="true"
        data-testid="community-sample-rail"
      >
        {SAMPLE_PREVIEWS.map((item) => (
          <div key={item.id} className="community-sample-card">
            {item.runner ? (
              <div className="community-sample-card-bg">
                <Kit screen="community">
                  <Runner />
                </Kit>
              </div>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- local static sample art
              <img
                src={item.image}
                alt=""
                className="community-sample-card-bg"
              />
            )}
            <span className="community-sample-badge">Sample</span>
            <div className="community-sample-meta">
              <strong>{item.title}</strong>
              <span>{item.meta}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
