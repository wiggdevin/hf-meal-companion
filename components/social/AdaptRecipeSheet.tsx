"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import KcalText from "@/components/ui/KcalText";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import {
  getAdaptPreview,
  isSocialRevocationError,
  saveAdaptedMeal,
  SocialApiError,
} from "@/components/social/social-client";
import {
  canOmitIngredient,
  computeAfterMacros,
  isAdaptSaveReady,
  type AdaptChoiceInput,
  type AdaptIngredientPreview,
  type AdaptMacros,
  type AdaptPreviewResponse,
  type AdaptSaveResponse,
} from "@/lib/social/adapt-types";
import type { SocialPostView } from "@/lib/social/types";
import { avoidMark } from "@/lib/foods/rule-marks";
import { avoidedLine, type LocalAvoids } from "@/lib/recipes/local-avoid";
import { phoneAvoids, usePhoneRuleInputs } from "@/lib/recipes/recipe-freshness";

function formatGrams(grams: number | null): string {
  if (grams === null) return "amount unknown";
  return `${Math.round(grams * 10) / 10} g`;
}

function MacroCell({ label, macros }: { label: string; macros: AdaptMacros }) {
  const kcalKnown = typeof macros.kcal === "number" && Number.isFinite(macros.kcal);
  const allUnknown = !kcalKnown && macros.proteinG === null && macros.carbsG === null && macros.fatG === null;
  const parts = [
    typeof macros.proteinG === "number" ? `${Math.round(macros.proteinG)} g P` : "P unknown",
    typeof macros.carbsG === "number" ? `${Math.round(macros.carbsG)} g C` : "C unknown",
    typeof macros.fatG === "number" ? `${Math.round(macros.fatG)} g F` : "F unknown",
  ];
  return (
    <div className="flex flex-1 flex-col gap-1 rounded-[16px] bg-fog p-3">
      <span className="text-tiny font-semibold text-muted">{label}</span>
      {allUnknown ? (
        <span className="text-caption font-semibold text-charcoal">Unknown</span>
      ) : (
        <>
          <span className="text-caption font-semibold text-charcoal">
            {kcalKnown ? <KcalText text={`${Math.round(macros.kcal as number)} kcal`} /> : "Unknown"}
          </span>
          <span className="text-tiny text-graphite">{parts.join(" · ")}</span>
        </>
      )}
    </div>
  );
}

/** The server's answer under this phone's Avoid marks too: one may not have reached the server yet.
 *  It only adds holds. */
function holdLocalAvoids(
  ingredients: readonly AdaptIngredientPreview[],
  avoids: LocalAvoids,
): AdaptIngredientPreview[] {
  return ingredients.map((ing) => {
    const replacements = ing.replacements.filter((rep) => avoidedLine([rep], avoids) === undefined);
    if (avoidedLine([ing], avoids) === undefined) return { ...ing, replacements };
    return { ...ing, replacements, status: "blocked", reasonCode: "avoid", reason: avoidMark(ing.name).reason };
  });
}

function changeSummaryLines(
  ingredients: readonly AdaptIngredientPreview[],
  choices: ReadonlyMap<number, AdaptChoiceInput>,
): string[] {
  const lines: string[] = [];
  for (const ing of ingredients) {
    const choice = choices.get(ing.seq);
    if (choice?.action === "replace") {
      const rep = ing.replacements.find((r) => r.foodRefId === choice.foodRefId);
      if (rep) lines.push(`Replace ${ing.name} with ${rep.name} (${formatGrams(rep.grams)})`);
    } else if (choice?.action === "omit") {
      lines.push(`Leave out ${ing.name}`);
    }
  }
  return lines;
}

export default function AdaptRecipeSheet({
  post,
  onClose,
  onSaved,
}: {
  post: SocialPostView;
  onClose: () => void;
  onSaved?: (postId: string, result: AdaptSaveResponse) => void;
}) {
  const [preview, setPreview] = useState<AdaptPreviewResponse | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [choices, setChoices] = useState<Map<number, AdaptChoiceInput>>(() => new Map());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [staleRules, setStaleRules] = useState(false);
  const [saved, setSaved] = useState<AdaptSaveResponse | null>(null);

  const requestIdRef = useRef<{ signature: string; id: string } | null>(null);
  const currentKey = `${post.id}:${reloadCount}`;
  const loading = loadedKey !== currentKey;

  const triggerReload = useCallback(() => {
    setLoadError(null);
    setSaveError(null);
    setStaleRules(false);
    setSaved(null);
    setChoices(new Map());
    requestIdRef.current = null;
    setReloadCount((prev) => prev + 1);
  }, []);

  useEffect(() => {
    let live = true;
    void getAdaptPreview(post.id)
      .then((data) => {
        if (!live) return;
        setPreview(data);
        setLoadError(null);
      })
      .catch((cause) => {
        if (!live || isSocialRevocationError(cause)) return;
        setPreview(null);
        setLoadError(cause instanceof Error ? cause.message : "Could not check this meal right now.");
      })
      .finally(() => {
        if (live) setLoadedKey(currentKey);
      });
    return () => {
      live = false;
    };
  }, [post.id, currentKey]);

  usePhoneRuleInputs(); // re-renders when an Avoid mark moves on this phone
  const avoids = phoneAvoids();
  const ingredients = useMemo(() => holdLocalAvoids(preview?.ingredients ?? [], avoids), [preview, avoids]);
  const afterMacros = useMemo(() => computeAfterMacros(ingredients, choices), [ingredients, choices]);
  const changes = useMemo(() => changeSummaryLines(ingredients, choices), [ingredients, choices]);
  const saveReady = useMemo(
    () => preview !== null && isAdaptSaveReady(ingredients, choices, preview.minIngredientsToOmit),
    [preview, ingredients, choices],
  );

  function selectReplacement(seq: number, foodRefId: string) {
    setSaveError(null);
    setStaleRules(false);
    setChoices((prev) => {
      const next = new Map(prev);
      const current = next.get(seq);
      if (current?.action === "replace" && current.foodRefId === foodRefId) next.delete(seq);
      else next.set(seq, { seq, action: "replace", foodRefId });
      return next;
    });
  }

  function toggleOmit(seq: number) {
    if (!preview) return;
    setSaveError(null);
    setStaleRules(false);
    setChoices((prev) => {
      const next = new Map(prev);
      if (next.get(seq)?.action === "omit") next.delete(seq);
      else if (canOmitIngredient(ingredients, prev, seq, preview.minIngredientsToOmit)) {
        next.set(seq, { seq, action: "omit" });
      }
      return next;
    });
  }

  async function handleSave() {
    if (!preview || !saveReady || saving || saved) return;
    // A mark set since the last render (another tab) counts too: nothing is sent past it.
    if (!isAdaptSaveReady(holdLocalAvoids(preview.ingredients, phoneAvoids()), choices, preview.minIngredientsToOmit)) {
      setSaveError("Your Avoid list changed. Check the ingredients again before saving.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    setStaleRules(false);

    const payloadChoices: AdaptChoiceInput[] = preview.ingredients.map(
      (ing) => choices.get(ing.seq) ?? { seq: ing.seq, action: "keep" },
    );
    const signature = JSON.stringify({ postId: post.id, token: preview.rulesToken, choices: payloadChoices });
    if (requestIdRef.current?.signature !== signature) {
      const freshId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `adapt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      requestIdRef.current = { signature, id: freshId };
    }

    try {
      const result = await saveAdaptedMeal(post.id, {
        requestId: requestIdRef.current.id,
        rulesToken: preview.rulesToken,
        choices: payloadChoices,
      });
      setSaved(result);
      onSaved?.(post.id, result);
    } catch (cause) {
      if (isSocialRevocationError(cause)) return;
      setStaleRules(
        cause instanceof SocialApiError
        && (cause.code === "rules_changed" || cause.code === "rule_review_required"),
      );
      setSaveError(cause instanceof Error ? cause.message : "Could not save this adapted meal.");
    } finally {
      setSaving(false);
    }
  }

  const title = preview?.title ?? post.recipePayload?.title ?? "Meal";
  const creatorHandle = preview?.creator.handle ?? post.author.handle;

  return (
    <Sheet
      title="Adapt for me"
      subtitle={`${title} · from @${creatorHandle}`}
      onClose={onClose}
      footer={
        saved ? (
          <Button variant="primary" size="md" block onClick={onClose}>Done</Button>
        ) : (
          <Button
            variant="primary"
            size="md"
            block
            disabled={!saveReady || loading || saving}
            status={saving ? "pending" : "idle"}
            onClick={() => { void handleSave(); }}
          >
            Save adapted recipe
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {loading && (
          <p role="status" className="m-0 text-caption text-muted">
            Checking ingredients against your food rules…
          </p>
        )}

        {!loading && loadError && (
          <Notice tone="error" title={loadError} action={{ label: "Try again", onClick: triggerReload }} />
        )}

        {!loading && preview && (
          <>
            {saved && <Notice tone="success" title={`Saved “${saved.recipe.name}” to your recipes.`} />}

            {saveError && (
              <Notice
                tone="error"
                title={saveError}
                action={staleRules ? { label: "Re-check rules", onClick: triggerReload } : undefined}
              />
            )}

            <section className="flex flex-col gap-2" aria-label="Per serving">
              <div className="flex items-center justify-between gap-2">
                <h3 className="m-0 text-caption font-semibold text-charcoal">Per serving</h3>
                <span className="text-tiny text-muted">1 serving · from @{preview.creator.handle}</span>
              </div>
              <div className="flex gap-2">
                <MacroCell label="Before" macros={preview.before} />
                <MacroCell label="After" macros={afterMacros} />
              </div>
            </section>

            <section className="flex flex-col gap-2" aria-label="Ingredients">
              <h3 className="m-0 text-caption font-semibold text-charcoal">Ingredients</h3>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {ingredients.map((ing) => {
                  const choice = choices.get(ing.seq);
                  const isReplaced = choice?.action === "replace"
                    && ing.replacements.some((rep) => rep.foodRefId === choice.foodRefId);
                  const isOmitted = choice?.action === "omit";
                  const omitAllowed = canOmitIngredient(
                    ingredients, choices, ing.seq, preview.minIngredientsToOmit,
                  );

                  return (
                    <li key={ing.seq} className="flex flex-col gap-2 rounded-[16px] bg-fog p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-caption font-semibold text-charcoal">
                          {ing.name}{" "}
                          <span className="font-normal text-muted">({formatGrams(ing.grams)})</span>
                        </span>
                        {isReplaced ? (
                          <Tag tone="sage">Replaced</Tag>
                        ) : isOmitted ? (
                          <Tag tone="neutral">Left out</Tag>
                        ) : ing.status === "pass" ? (
                          <Tag tone="sage">Fits</Tag>
                        ) : (
                          <Tag tone="red">Needs change</Tag>
                        )}
                      </div>

                      {(ing.status === "blocked" || isOmitted || isReplaced) && (
                        <>
                          {ing.reason && <p className="m-0 text-tiny text-graphite">{ing.reason}</p>}

                          {ing.replacements.length > 0 ? (
                            <div className="flex flex-col gap-1.5">
                              <span className="text-tiny text-muted">Safe replacements</span>
                              <div className="flex flex-wrap gap-2" role="group" aria-label={`Replacements for ${ing.name}`}>
                                {ing.replacements.map((rep) => {
                                  const selected = choice?.action === "replace" && choice.foodRefId === rep.foodRefId;
                                  return (
                                    <Chip
                                      key={rep.foodRefId}
                                      selected={selected}
                                      className={`flex-none ${selected ? "" : "chip-idle"}`}
                                      disabled={Boolean(saved) || saving}
                                      onClick={() => selectReplacement(ing.seq, rep.foodRefId)}
                                    >
                                      {rep.name}
                                    </Chip>
                                  );
                                })}
                              </div>
                            </div>
                          ) : (
                            <p className="m-0 text-tiny text-graphite">
                              No safe replacement found under your food rules.
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              size="md"
                              variant="secondary"
                              aria-pressed={isOmitted}
                              disabled={Boolean(saved) || saving || (!isOmitted && !omitAllowed)}
                              onClick={() => toggleOmit(ing.seq)}
                            >
                              {isOmitted ? `Keep ${ing.name}` : `Leave out ${ing.name}`}
                            </Button>
                            {!isOmitted && !omitAllowed && (
                              <span className="text-tiny text-muted">
                                Keep at least {preview.minIngredientsToOmit} ingredients.
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="flex flex-col gap-1.5" aria-label="Changes">
              <h3 className="m-0 text-caption font-semibold text-charcoal">Changes</h3>
              {changes.length === 0 ? (
                <p className="m-0 text-tiny text-muted">
                  {saveReady
                    ? "No changes needed — every ingredient fits your food rules."
                    : "Pick a replacement or leave out each blocked ingredient to save."}
                </p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {changes.map((line) => (
                    <li key={line} className="text-tiny text-graphite">{line}</li>
                  ))}
                </ul>
              )}
            </section>

            {preview.steps.length > 0 && (
              <section className="flex flex-col gap-1.5" aria-label="Instructions">
                <h3 className="m-0 text-caption font-semibold text-charcoal">Original instructions</h3>
                <p className="m-0 text-tiny text-muted">
                  Written for the original ingredients. Your saved copy keeps the ingredients only.
                </p>
                <ol className="m-0 flex flex-col gap-1 pl-4 text-tiny text-graphite">
                  {preview.steps.map((step, index) => (
                    <li key={`${index}-${step}`}>{step}</li>
                  ))}
                </ol>
              </section>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
