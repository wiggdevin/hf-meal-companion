"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Sheet from "@/components/Sheet";
import { getAdaptPreview, isSocialRevocationError, saveAdaptedMeal, socialErrMsg,
  SocialApiError } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import KcalText from "@/components/ui/KcalText";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { avoidMark } from "@/lib/foods/rule-marks";
import { avoidedLine, type LocalAvoids } from "@/lib/recipes/local-avoid";
import { phoneAvoids, usePhoneRuleInputs } from "@/lib/recipes/recipe-freshness";
import { canOmitIngredient, computeAfterMacros, isAdaptSaveReady, type AdaptChoiceInput, type AdaptIngredientPreview,
  type AdaptMacros, type AdaptPreviewResponse, type AdaptSaveResponse } from "@/lib/social/adapt-types";
import type { SocialPostView } from "@/lib/social/types";

const fmtGrams = (g: number | null) => (g === null ? "amount unknown" : `${Math.round(g * 10) / 10} g`);

function MacroCell({ label, macros }: { label: string; macros: AdaptMacros }) {
  const kcal = typeof macros.kcal === "number" && Number.isFinite(macros.kcal) ? Math.round(macros.kcal) : null;
  const allUnknown = kcal === null && macros.proteinG === null && macros.carbsG === null && macros.fatG === null;
  const g = (v: number | null, k: string) => (typeof v === "number" ? `${Math.round(v)} g ${k}` : `${k} unknown`);
  return (
    <div className="flex flex-1 flex-col gap-1 rounded-[16px] bg-fog p-3">
      <span className="text-tiny font-semibold text-muted">{label}</span>
      {allUnknown ? (
        <span className="text-caption font-semibold text-charcoal">Unknown</span>
      ) : (
        <>
          <span className="text-caption font-semibold text-charcoal">
            {kcal !== null ? <KcalText text={`${kcal} kcal`} /> : "Unknown"}
          </span>
          <span className="text-tiny text-graphite">
            {`${g(macros.proteinG, "P")} · ${g(macros.carbsG, "C")} · ${g(macros.fatG, "F")}`}
          </span>
        </>
      )}
    </div>
  );
}

/** Layer this phone's Avoid marks on top of the server preview (only adds holds). */
const holdLocalAvoids = (items: readonly AdaptIngredientPreview[], avoids: LocalAvoids) =>
  items.map((ing) => {
    const replacements = ing.replacements.filter((r) => avoidedLine([r], avoids) === undefined);
    return avoidedLine([ing], avoids) === undefined
      ? { ...ing, replacements }
      : { ...ing, replacements, status: "blocked" as const, reasonCode: "avoid" as const, reason: avoidMark(ing.name).reason };
  });

export default function AdaptRecipeSheet({
  post, onClose, onSaved,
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
  const reqIdRef = useRef<{ sig: string; id: string } | null>(null);
  const currentKey = `${post.id}:${reloadCount}`;
  const loading = loadedKey !== currentKey;

  const reload = useCallback(() => {
    setLoadError(null); setSaveError(null); setStaleRules(false); setSaved(null);
    setChoices(new Map()); reqIdRef.current = null;
    setReloadCount((n) => n + 1);
  }, []);

  useEffect(() => {
    let live = true;
    void getAdaptPreview(post.id)
      .then((d) => { if (live) { setPreview(d); setLoadError(null); } })
      .catch((c) => {
        if (live && !isSocialRevocationError(c)) {
          setPreview(null);
          setLoadError(socialErrMsg(c, "Could not check this meal right now."));
        }
      })
      .finally(() => { if (live) setLoadedKey(currentKey); });
    return () => { live = false; };
  }, [post.id, currentKey]);

  usePhoneRuleInputs();
  const avoids = phoneAvoids();
  const ingredients = useMemo(() => holdLocalAvoids(preview?.ingredients ?? [], avoids), [preview, avoids]);
  const afterMacros = useMemo(() => computeAfterMacros(ingredients, choices, preview?.servings), [ingredients, choices, preview]);
  const changes = useMemo(() => ingredients.flatMap((ing) => {
    const ch = choices.get(ing.seq);
    if (ch?.action === "omit") return [`Leave out ${ing.name}`];
    if (ch?.action === "replace") {
      const r = ing.replacements.find((x) => x.foodRefId === ch.foodRefId);
      if (r) return [`Replace ${ing.name} with ${r.name} (${fmtGrams(r.grams)})`];
    }
    return [];
  }), [ingredients, choices]);
  const saveReady = preview !== null && isAdaptSaveReady(ingredients, choices, preview.minIngredientsToOmit);

  const editChoice = (seq: number, update: (next: Map<number, AdaptChoiceInput>) => void) => {
    setSaveError(null); setStaleRules(false);
    setChoices((prev) => { const next = new Map(prev); update(next); return next; });
  };

  async function handleSave() {
    if (!preview || !saveReady || saving || saved) return;
    if (!isAdaptSaveReady(holdLocalAvoids(preview.ingredients, phoneAvoids()), choices, preview.minIngredientsToOmit)) {
      setSaveError("Your Avoid list changed. Check the ingredients again before saving.");
      return;
    }
    setSaving(true); setSaveError(null); setStaleRules(false);
    const list: AdaptChoiceInput[] = preview.ingredients.map((i) => choices.get(i.seq) ?? { seq: i.seq, action: "keep" });
    const sig = JSON.stringify({ postId: post.id, token: preview.rulesToken, list });
    if (reqIdRef.current?.sig !== sig) {
      const id = typeof crypto?.randomUUID === "function"
        ? crypto.randomUUID() : `adapt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      reqIdRef.current = { sig, id };
    }
    try {
      const res = await saveAdaptedMeal(post.id, { requestId: reqIdRef.current.id, rulesToken: preview.rulesToken, choices: list, recipeKey: preview.recipeKey });
      setSaved(res); onSaved?.(post.id, res);
    } catch (c) {
      if (isSocialRevocationError(c)) return;
      setStaleRules(c instanceof SocialApiError && ["rules_changed", "rule_review_required", "recipe_changed"].includes(c.code));
      setSaveError(socialErrMsg(c, "Could not save this adapted meal."));
    } finally { setSaving(false); }
  }

  const title = preview?.title ?? post.recipePayload?.title ?? "Meal";
  const creator = preview?.creator.handle ?? post.author.handle;
  const locked = Boolean(saved) || saving;

  return (
    <Sheet
      title="Adapt for me"
      subtitle={`${title} · from @${creator}`}
      onClose={onClose}
      footer={saved
        ? <Button variant="primary" size="md" block onClick={onClose}>Done</Button>
        : (
          <Button variant="primary" size="md" block disabled={!saveReady || loading || saving}
            status={saving ? "pending" : "idle"} onClick={() => { void handleSave(); }}>Save adapted recipe</Button>
        )}
    >
      <div className="flex flex-col gap-4">
        {loading && <p role="status" className="m-0 text-caption text-muted">Checking ingredients against your food rules…</p>}
        {!loading && loadError && <Notice tone="error" title={loadError} action={{ label: "Try again", onClick: reload }} />}
        {!loading && preview && (
          <>
            {saved && <Notice tone="success" title={`Saved “${saved.recipe.name}” to your recipes.`} />}
            {saveError && (
              <Notice tone="error" title={saveError} action={staleRules ? { label: "Check again", onClick: reload } : undefined} />
            )}
            <section className="flex flex-col gap-2" aria-label="Per serving">
              <div className="flex items-center justify-between gap-2">
                <h3 className="m-0 text-caption font-semibold text-charcoal">Per serving</h3>
                <span className="text-tiny text-muted">{preview.servings === 1 ? "1 serving" : `Makes ${preview.servings} servings`} · from @{preview.creator.handle}</span>
              </div>
              <div className="flex gap-2">
                <MacroCell label="Before" macros={preview.before} />
                <MacroCell label="After" macros={saved?.recipe.nutrition ?? afterMacros} />
              </div>
            </section>
            <section className="flex flex-col gap-2" aria-label="Ingredients">
              <h3 className="m-0 text-caption font-semibold text-charcoal">Ingredients</h3>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {ingredients.map((ing) => {
                  const ch = choices.get(ing.seq);
                  const replaced = ch?.action === "replace" && ing.replacements.some((r) => r.foodRefId === ch.foodRefId);
                  const omitted = ch?.action === "omit";
                  const canOmit = canOmitIngredient(ingredients, choices, ing.seq, preview.minIngredientsToOmit);
                  const [tone, tagLabel]: ["sage" | "neutral" | "red", string] = replaced ? ["sage", "Replaced"]
                    : omitted ? ["neutral", "Left out"]
                      : ing.status === "pass" ? ["sage", "Fits"] : ["red", "Needs change"];
                  return (
                    <li key={ing.seq} className="flex flex-col gap-2 rounded-[16px] bg-fog p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-caption font-semibold text-charcoal">
                          {ing.name} <span className="font-normal text-muted">({fmtGrams(ing.grams)})</span>
                        </span>
                        <Tag tone={tone}>{tagLabel}</Tag>
                      </div>
                      {(ing.status === "blocked" || omitted || replaced) && (
                        <>
                          {ing.reason && <p className="m-0 text-tiny text-graphite">{ing.reason}</p>}
                          {ing.replacements.length > 0 ? (
                            <>
                              <span className="text-tiny text-muted">Safe replacements</span>
                              <div className="flex flex-wrap gap-2" role="group" aria-label={`Replacements for ${ing.name}`}>
                                {ing.replacements.map((rep) => {
                                  const sel = ch?.action === "replace" && ch.foodRefId === rep.foodRefId;
                                  return (
                                    <Chip key={rep.foodRefId} selected={sel} disabled={locked}
                                      className={`flex-none ${sel ? "" : "chip-idle"}`}
                                      onClick={() => editChoice(ing.seq, (n) => {
                                        if (sel) n.delete(ing.seq);
                                        else n.set(ing.seq, { seq: ing.seq, action: "replace", foodRefId: rep.foodRefId });
                                      })}>{rep.name}</Chip>
                                  );
                                })}
                              </div>
                            </>
                          ) : <p className="m-0 text-tiny text-graphite">No safe replacement found under your food rules.</p>}
                          <div className="flex flex-wrap items-center gap-2">
                            <Button size="md" variant="secondary" aria-pressed={omitted} disabled={locked || (!omitted && !canOmit)}
                              onClick={() => editChoice(ing.seq, (n) => {
                                if (omitted) n.delete(ing.seq);
                                else if (canOmit) n.set(ing.seq, { seq: ing.seq, action: "omit" });
                              })}>{omitted ? `Keep ${ing.name}` : `Leave out ${ing.name}`}</Button>
                            {!omitted && !canOmit && (
                              <span className="text-tiny text-muted">Keep at least {preview.minIngredientsToOmit} ingredients.</span>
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
                  {changes.map((line) => <li key={line} className="text-tiny text-graphite">{line}</li>)}
                </ul>
              )}
            </section>
            {preview.steps.length > 0 && (
              <section className="flex flex-col gap-1.5" aria-label="Instructions">
                <h3 className="m-0 text-caption font-semibold text-charcoal">Original instructions</h3>
                <p className="m-0 text-tiny text-muted">
                  Written for the original ingredients. Your saved copy keeps the ingredients only.
                </p>
                <ol className="m-0 flex list-decimal flex-col gap-1 pl-5 text-tiny text-graphite">
                  {preview.steps.map((s, i) => <li key={`${i}-${s}`}>{s}</li>)}
                </ol>
              </section>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
