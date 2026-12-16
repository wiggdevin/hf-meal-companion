"use client";

import { useState } from "react";
import Link from "next/link";
import { AnimatePresence } from "motion/react";
import { Kit, Runner } from "@/components/jados/Kit";
import Sheet from "@/components/Sheet";
import Button, { buttonClasses } from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Tag from "@/components/ui/Tag";
import { LEARNING_GUIDE_ART } from "@/lib/social/post-art";

type LearningTopic = "all" | "nutrition" | "training" | "recovery" | "adaptation";

type LearningGuide = {
  id: string;
  topic: Exclude<LearningTopic, "all">;
  topicLabel: string;
  title: string;
  summary: string;
  takeaways: readonly string[];
};

const TOPIC_FILTERS: readonly { id: LearningTopic; label: string }[] = [
  { id: "all", label: "All guides" },
  { id: "nutrition", label: "Nutrition" },
  { id: "training", label: "Training" },
  { id: "recovery", label: "Recovery" },
  { id: "adaptation", label: "Safe adaptation" },
];

const LEARNING_GUIDES: readonly LearningGuide[] = [
  {
    id: "protein-satiety",
    topic: "nutrition",
    topicLabel: "Nutrition",
    title: "Building balanced, filling meals",
    summary:
      "Anchor each meal with a steady protein source, colorful produce, and complex carbs so energy stays even across the day.",
    takeaways: [
      "Aim to spread protein across breakfast, lunch, dinner, and snacks instead of cramming it into one sitting.",
      "Pair fiber-rich vegetables, fruit, or whole grains with healthy fats to stay satisfied longer.",
      "Focus on consistent, sustainable meals rather than extreme restriction.",
    ],
  },
  {
    id: "fuel-around-training",
    topic: "training",
    topicLabel: "Training",
    title: "Fueling before and after runs or lifts",
    summary:
      "Match quick-digesting carbs before hard sessions and steady protein plus fluids afterward to support adaptation.",
    takeaways: [
      "Eat a light carbohydrate snack 45–90 minutes before intense lifts or longer runs.",
      "Follow training with a balanced meal containing protein and carbs to replenish muscle glycogen.",
      "Treat planned rest days as part of training—not missed workouts.",
    ],
  },
  {
    id: "recovery-and-sleep",
    topic: "recovery",
    topicLabel: "Recovery",
    title: "Sleep, hydration, and fatigue signals",
    summary:
      "Sleep quality and subjective fatigue help guide training load and meal timing without triggering automatic food cuts.",
    takeaways: [
      "Keep water steady throughout the day and add electrolytes after hot or long sessions.",
      "When fatigue builds up over several days, scale back workout intensity before cutting nutrition.",
      "Log sleep and effort honestly so your private trends reflect real recovery.",
    ],
  },
  {
    id: "safe-recipe-adaptation",
    topic: "adaptation",
    topicLabel: "Safe adaptation",
    title: "Adapting recipes safely for your rules",
    summary:
      "Keep personal allergies, dietary rules, and portions separate when cooking for yourself or a household.",
    takeaways: [
      "Verify packaged ingredient labels before assuming a meal fits an allergen or dietary rule.",
      "Swap one component at a time (protein, grain, or sauce) to preserve texture and cook times.",
      "Keep your own portion separate from total servings when scaling dinner for more people.",
    ],
  },
  {
    id: "budget-protein-staples",
    topic: "nutrition",
    topicLabel: "Nutrition",
    title: "Everyday high-protein pantry staples",
    summary:
      "Practical, repeatable staples make weekly meal prep faster and easier on your grocery budget.",
    takeaways: [
      "Keep versatile anchors on hand: eggs, Greek yogurt, oats, canned beans, tofu, lentils, and frozen vegetables.",
      "Batch-cook one base grain and one versatile protein twice a week to speed up weekday lunches.",
      "Use pantry checks before shopping to cut down on duplicate purchases and food waste.",
    ],
  },
];

function GuideArt({ guideId }: { guideId: string }) {
  const art = LEARNING_GUIDE_ART[guideId];
  if (!art || art.kind === "runner") {
    return (
      <div className="learning-guide-art" aria-hidden="true">
        <Kit screen="community">
          <Runner />
        </Kit>
      </div>
    );
  }
  return (
    <div className="learning-guide-art" aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- local static guide art */}
      <img src={art.src} alt="" />
    </div>
  );
}

export default function PrivateLearningView({
  eyebrow = "Private learning hub",
}: {
  eyebrow?: string;
}) {
  const [topic, setTopic] = useState<LearningTopic>("all");
  const [openId, setOpenId] = useState<string | null>(null);

  const visibleGuides =
    topic === "all"
      ? LEARNING_GUIDES
      : LEARNING_GUIDES.filter((guide) => guide.topic === topic);

  const activeGuide = visibleGuides.find((guide) => guide.id === openId) ?? null;

  return (
    <section
      className="flex flex-col gap-3"
      aria-label="Private nutrition and training learning hub"
      data-testid="private-learning-view"
    >
      <CardFrame
        as="div"
        size="md"
        title="Learn at your own pace"
        meta={eyebrow}
      >
        <p className="m-0 mt-1 text-caption text-graphite">
          Explore private nutrition, training, recovery, and safe meal-adaptation guides. Everything
          here stays strictly on your account with zero public profile or social data.
        </p>

        <div
          role="group"
          aria-label="Learning topic filter"
          className="pill-in mt-3 flex flex-wrap gap-2 p-1"
        >
          {TOPIC_FILTERS.map((item) => (
            <Chip
              key={item.id}
              selected={topic === item.id}
              onClick={() => setTopic(item.id)}
            >
              {item.label}
            </Chip>
          ))}
        </div>

        <div className="learning-rail mt-3" data-testid="learning-guide-rail">
          {visibleGuides.map((guide) => {
            const expanded = openId === guide.id;
            const panelId = `learning-guide-${guide.id}`;
            return (
              <article key={guide.id} className="learning-guide-card">
                <div className="relative">
                  <GuideArt guideId={guide.id} />
                  <div className="learning-guide-topic">
                    <Tag tone="neutral">{guide.topicLabel}</Tag>
                  </div>
                </div>
                <div className="learning-guide-body">
                  <div className="flex flex-col gap-1">
                    <h3 className="m-0 text-body-md font-semibold text-charcoal">
                      {guide.title}
                    </h3>
                    <p className="m-0 text-caption text-graphite">{guide.summary}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="md"
                    className="self-start"
                    aria-expanded={expanded}
                    aria-controls={panelId}
                    onClick={() => setOpenId(expanded ? null : guide.id)}
                  >
                    {expanded ? "Hide" : "Read"}
                  </Button>
                </div>
              </article>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hairline pt-3">
          <Link
            href="/"
            className={buttonClasses({ variant: "secondary", size: "md" })}
          >
            Open Today &amp; meal plan
          </Link>
          <Link
            href="/train"
            className={buttonClasses({ variant: "secondary", size: "md" })}
          >
            Open Train &amp; recovery
          </Link>
        </div>
      </CardFrame>

      <AnimatePresence>
        {activeGuide && (
          <Sheet
            key={activeGuide.id}
            title={activeGuide.title}
            subtitle={activeGuide.topicLabel}
            onClose={() => setOpenId(null)}
          >
            <div id={`learning-guide-${activeGuide.id}`} className="flex flex-col gap-3">
              <div className="overflow-hidden rounded-[16px]">
                <GuideArt guideId={activeGuide.id} />
              </div>
              <p className="m-0 text-body-md text-graphite">{activeGuide.summary}</p>
              <ul className="m-0 flex list-disc flex-col gap-2 pl-4 text-caption text-graphite">
                {activeGuide.takeaways.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </section>
  );
}
