"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Camera, Square, Trash2, Upload } from "lucide-react";
import { useIsPresent } from "motion/react";
import Sheet from "@/components/Sheet";
import { TribeChips } from "@/components/social/CommunityOptInCard";
import { uploadMediaToSignedUrl } from "@/components/social/media-upload";
import { createSocialPost, editSocialPost, extractVideoFrames, qualityOrErrMsg, requestUploadUrl, SocialApiError,
  type PostText } from "@/components/social/social-client";
import { forgetSent, keepUnfinished, POST_KINDS, readUnfinished, sendUnfinished } from "@/components/social/unfinished-post";
import WorkoutPicker from "@/components/social/WorkoutPicker";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { currentAccountOrNull } from "@/lib/device/account";
import { creditLink, MAX_SERVINGS, MAX_STEP_CHARS, MAX_STEPS, stepsFromText } from "@/lib/social/recipe";
import type { PostKind, SocialPostView, Tribe } from "@/lib/social/types";
import type { SharedWorkout } from "@/lib/social/workout";

const MAX_VIDEO_SEC = 60;
const MAX_GRAMS = 5000;
/** The server refuses Matroska, which some browsers record by default. Best first: H.264 plays on every phone. */
const RECORD_TYPES = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
const MACROS = [
  ["kcal", "post-kcal", "Calories (kcal)"], ["proteinG", "post-protein", "Protein (g)"],
  ["carbsG", "post-carbs", "Carbs (g)"], ["fatG", "post-fat", "Fat (g)"],
] as const;

type FormVals = {
  city: string; tags: string; cost: string; caption: string;
  recipeTitle: string; kcal: string; proteinG: string; carbsG: string; fatG: string;
  servings: string; steps: string; creditName: string; creditUrl: string;
};
const baseMime = (raw: string | null | undefined, fb = "") => (raw ?? "").split(";")[0].trim().toLowerCase() || fb;
const numOrNull = (s: string) => (s ? Number(s) : null);
const numText = (n: number | null | undefined) => (n == null ? "" : String(n));
const BLANK: FormVals = {
  city: "", tags: "", cost: "", caption: "", recipeTitle: "", kcal: "", proteinG: "", carbsG: "", fatG: "",
  servings: "", steps: "", creditName: "", creditUrl: "",
};
/** `was` is the amount of a published ingredient. It can be missing or have more digits than the form takes, and stays until someone types another. */
type IngRow = { id: number; name: string; grams: string; was?: { grams: number | null } };
const BLANK_INGS: readonly Omit<IngRow, "id">[] = [{ name: "", grams: "" }];
const withIds = (rows: readonly Omit<IngRow, "id">[]): IngRow[] => (rows.length ? rows : BLANK_INGS).map((r, i) => ({ ...r, id: i + 1 }));
const titleFrom = (caption: string) => caption.slice(0, 120).trim();
/** A published post as the form shows it. */
function valsOf({ recipePayload: r, ...p }: SocialPostView): FormVals {
  return {
    city: p.city ?? "", tags: p.tags.join(", "), cost: p.mealCostCents === null ? "" : (p.mealCostCents / 100).toFixed(2), caption: p.caption,
    // A title that came from the caption keeps coming from it.
    recipeTitle: r && r.title !== titleFrom(p.caption) ? r.title : "",
    kcal: numText(r?.kcal), proteinG: numText(r?.proteinG), carbsG: numText(r?.carbsG), fatG: numText(r?.fatG),
    servings: numText(r?.servings), steps: (r?.steps ?? []).map((s) => s.replace(/\s+/g, " ")).join("\n"),
    creditName: r?.credit?.name ?? "", creditUrl: r?.credit?.url ?? "",
  };
}
const parseIngs = (rows: readonly IngRow[]) => rows.map(({ name: typed, grams: text, was }) => {
  const name = typed.trim(), asItWas = was !== undefined && text.trim() === numText(was.grams);
  const grams = asItWas ? was.grams : text.trim() ? Number.parseFloat(text) : NaN;
  const valid = name.length > 0 && (asItWas || (grams !== null && Number.isFinite(grams) && grams > 0 && grams <= MAX_GRAMS));
  return { name, grams, valid, hasInput: name.length > 0 || text.trim().length > 0 };
});
/** What the form holds, as the server takes it, or what is wrong with it. */
function readForm(kind: PostKind, tribe: Tribe, vals: FormVals, ings: readonly IngRow[]): { text: Required<PostText> } | { problem: string } {
  const caption = vals.caption.trim(), rows = parseIngs(ings);
  const ingredients = rows.filter((r) => r.valid).map(({ name, grams }) => ({ name, grams }));
  if (!caption) return { problem: "Write a short caption before posting." };
  if (rows.some((r) => r.hasInput && !r.valid) || (kind === "recipe" && !ingredients.length)) {
    return { problem: "In the recipe, every ingredient needs a name and grams (up to 5000g). Finish or clear the row." };
  }
  if (MACROS.some(([k]) => Number(vals[k]) < 0 || Number(vals[k]) > (k === "kcal" ? 10000 : 1000))) {
    return { problem: "In the recipe, calories go from 0 to 10000, and protein, carbs and fat from 0 to 1000 g." };
  }
  const servings = vals.servings.trim() ? Number(vals.servings) : 1, steps = stepsFromText(vals.steps);
  if (!Number.isInteger(servings) || servings < 1 || servings > MAX_SERVINGS) {
    return { problem: `In the recipe, the servings are a whole number from 1 to ${MAX_SERVINGS}.` };
  }
  if (steps.length > MAX_STEPS || steps.some((s) => s.length > MAX_STEP_CHARS)) {
    return { problem: `In the recipe, there is room for ${MAX_STEPS} steps of ${MAX_STEP_CHARS} characters each.` };
  }
  const typedLink = vals.creditUrl.trim(), link = creditLink(/^[a-z][a-z0-9+.-]*:/i.test(typedLink) ? typedLink : `https://${typedLink}`);
  if (typedLink && !link) return { problem: "In the recipe, the link has to be a web page that starts with https://, of 1000 characters at most." };
  const creditName = vals.creditName.trim() || link?.site.slice(0, 80), cost = vals.cost.trim() ? Number.parseFloat(vals.cost) : NaN;
  const hasRecipe = kind === "recipe" || vals.recipeTitle.trim().length > 0 || ingredients.length > 0
    || steps.length > 0 || servings > 1 || Boolean(creditName) || MACROS.some(([k]) => vals[k]);
  return { text: {
    caption, tribe, city: vals.city.trim() || null, tags: vals.tags.split(",").map((p) => p.trim().replace(/^#/, "")).filter(Boolean),
    mealCostCents: Number.isFinite(cost) && cost >= 0 ? Math.round(cost * 100) : null,
    recipePayload: hasRecipe ? {
      title: vals.recipeTitle.trim() || titleFrom(caption),
      kcal: numOrNull(vals.kcal), proteinG: numOrNull(vals.proteinG), carbsG: numOrNull(vals.carbsG), fatG: numOrNull(vals.fatG),
      ...(ingredients.length > 0 ? { ingredients } : {}),
      ...(servings > 1 ? { servings } : {}), ...(steps.length > 0 ? { steps } : {}),
      ...(creditName ? { credit: { name: creditName, url: link?.href ?? null } } : {}),
    } : null,
  } };
}
const ingsOf = (post: SocialPostView): IngRow[] => withIds((post.recipePayload?.ingredients ?? []).map((i) => (
  { name: i.name, grams: numText(i.grams), was: { grams: i.grams ?? null } })));
/** Only what the author changed. The rest stays on the server as it is, also when the form cannot show all of it. */
function changesOf(post: SocialPostView, text: PostText): Partial<PostText> {
  const before = readForm(post.kind, post.tribe, valsOf(post), ingsOf(post));
  if (!("text" in before)) return text;
  return Object.fromEntries(Object.entries(text).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before.text[k as keyof PostText])));
}

function useCameraRecorder(onDone: (file: File, sec: number) => void, onErr: (msg: string) => void) {
  const [recording, setRecording] = useState(false);
  const [sec, setSec] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval>>(undefined);
  // Moves on whenever a recording is abandoned, so a camera or clip that arrives late is dropped.
  const runRef = useRef(0);

  const stopStream = useCallback(() => {
    runRef.current += 1;
    clearInterval(timerRef.current);
    for (const t of streamRef.current?.getTracks() ?? []) t.stop();
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setRecording(false);
  }, []);
  // A second tap, or a timer tick, before onstop must not abandon the finished clip.
  const stop = () => { if (recRef.current?.state === "recording") recRef.current.stop(); };

  async function start() {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      onErr("Camera recording is not supported in this browser. Upload a video file instead."); return;
    }
    const run = ++runRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: true });
      if (run !== runRef.current) { for (const t of stream.getTracks()) t.stop(); return; }
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      const chunks: BlobPart[] = [];
      const mimeType = RECORD_TYPES.find((type) => MediaRecorder.isTypeSupported?.(type));
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recRef.current = rec;
      const startedAt = Date.now();
      rec.ondataavailable = (ev) => { if (ev.data.size > 0) chunks.push(ev.data); };
      rec.onstop = () => {
        if (run !== runRef.current) return;
        const mime = baseMime(rec.mimeType, "video/webm");
        stopStream();
        onDone(new File([new Blob(chunks, { type: mime })], "jadas-selfie.webm", { type: mime }),
          Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
      };
      setSec(0); setRecording(true); rec.start();
      timerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        setSec(elapsed);
        if (elapsed >= MAX_VIDEO_SEC) stop();
      }, 500);
    } catch {
      if (run !== runRef.current) return;
      stopStream();
      onErr("Could not open camera and microphone. Check permissions or upload a video file.");
    }
  }

  return { videoRef, recording, sec, start, stop, stopStream };
}

export default function PostComposerSheet({
  editing, defaultTribe = "sweet", defaultCity = "", onClose, onPublished, onFailed,
}: {
  /** The member's own post, to change its text. Without it, the sheet is for a new post. */
  editing?: SocialPostView;
  defaultTribe?: Tribe; defaultCity?: string; onClose: () => void; onPublished: (post: SocialPostView) => void;
  /** The post failed after the person had closed the sheet, so the sheet can no longer say it. */
  onFailed?: (message: string) => void;
}) {
  const [account] = useState(currentAccountOrNull);
  const [kept, setKept] = useState(() => (editing ? null : readUnfinished(account)));
  const [draftId] = useState(() => kept?.id ?? crypto.randomUUID());
  const [kind, setKind] = useState<PostKind>(editing?.kind ?? kept?.kind ?? "photo");
  const [tribe, setTribe] = useState<Tribe>(editing?.tribe ?? kept?.tribe ?? defaultTribe);
  const [vals, setVals] = useState<FormVals>(() => (editing ? valsOf(editing) : { ...BLANK, city: defaultCity, ...kept?.vals }));
  const [ings, setIngs] = useState(() => (editing ? ingsOf(editing) : withIds(kept?.ings ?? [])));
  const [picked, setPicked] = useState<SharedWorkout | null>(kept?.workout ?? null);
  // Only a routine post holds one. It stays chosen while another type is looked at.
  const workout = kind === "routine" ? picked : null;
  const [mediaMode, setMediaMode] = useState<"upload" | "camera">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nextIdRef = useRef(ings.length + 1);
  const captionRef = useRef<HTMLTextAreaElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  // The button that was pressed is disabled while it works, and loses the focus. The sheet hands on only a focus that it has.
  const holdFocus = () => { if (document.activeElement === document.body) formRef.current?.focus({ preventScroll: true }); };
  const present = useIsPresent();
  const openRef = useRef(true);
  useEffect(() => { openRef.current = present; return () => { openRef.current = false; }; }, [present]);
  const setV = (k: keyof FormVals, v: string) => setVals((p) => ({ ...p, [k]: v }));

  const replacePreview = (next: File | null, sec?: number) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(next); setDurationSec(sec ?? null);
    if (!next) { setPreviewUrl(null); return; }
    setPreviewUrl(URL.createObjectURL(next));
    if (baseMime(next.type).startsWith("video/")) setKind("video");
    else if (kind === "video") setKind("photo");
  };
  const {
    videoRef, recording, sec: recordSec, start: startRec, stop: stopRec, stopStream,
  } = useCameraRecorder(replacePreview, setError);
  useEffect(() => stopStream, [stopStream]);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  // What is typed stays on the phone until it is published. A photo or video is too large to keep.
  const keptRef = useRef(kept !== null);
  const media = file !== null || kept?.media === true;
  useEffect(() => {
    if (editing) return;
    const typed = Object.entries(vals).some(([k, v]) => v.trim() && !(k === "city" && v === defaultCity))
      || ings.some((r) => r.name.trim() || r.grams.trim()) || picked !== null;
    if (typed) keepUnfinished(account, draftId, { kind, tribe, vals, ings: ings.map(({ name, grams }) => ({ name, grams })), media, ...(picked && { workout: picked }) });
    else if (keptRef.current) keepUnfinished(account, draftId, null);
    keptRef.current = typed;
  }, [editing, account, draftId, defaultCity, kind, tribe, vals, ings, media, picked]);
  const startOver = () => {
    setKept(null); setError(null); replacePreview(null);
    setKind("photo"); setTribe(defaultTribe); setVals({ ...BLANK, city: defaultCity }); setIngs(withIds([])); setPicked(null);
    captionRef.current?.focus();
  };

  const parsed = parseIngs(ings);
  const recipeOk = kind !== "recipe" || (parsed.some((r) => r.valid) && !parsed.some((r) => r.hasInput && !r.valid));

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const form = readForm(kind, tribe, vals, ings);
    if ("problem" in form) { setError(form.problem); return; }
    const { text } = form, changes = editing ? changesOf(editing, text) : null;
    if (changes && !Object.keys(changes).length) { onClose(); return; }
    setSubmitting(true); setError(null);
    // The same text with another photo is another post. A photo that is chosen again after a restart has the same name and size.
    const sent = editing ? null : sendUnfinished(account, draftId, JSON.stringify([kind, text, file && [file.name, file.size], ...(workout ? [workout] : [])]));
    try {
      if (editing && changes) {
        onPublished((await editSocialPost(editing.id, changes)).post);
        if (openRef.current) { holdFocus(); onClose(); }
        return;
      }
      let mediaPath: string | null = null;
      let mimeType: string | null = null;
      let frames: string[] | undefined;
      if (file) {
        mimeType = baseMime(file.type, file.type.trim().toLowerCase().startsWith("video/") ? "video/webm" : "image/jpeg");
        if (mimeType.startsWith("video/")) frames = await extractVideoFrames(file, 3);
        const up = await requestUploadUrl({
          mimeType, byteLength: file.size, ...(durationSec !== null ? { durationSec } : {}),
        });
        await uploadMediaToSignedUrl(up.signedUrl, file, mimeType);
        mediaPath = up.path;
      }
      const { post } = await createSocialPost({ ...text, kind, ...(workout && { workout }), mediaPath, mimeType, file, durationSec, previewFramesBase64: frames, requestId: sent?.requestId });
      sent?.answered(true);
      onPublished(post);
      // onClose closes whatever sheet is open, which is another one when the person closed this one before.
      if (openRef.current) { holdFocus(); onClose(); }
    } catch (c) {
      sent?.answered(false);
      if (c instanceof SocialApiError && c.code === "post_removed") forgetSent(account, draftId);
      const message = qualityOrErrMsg(c, editing ? "Could not save the changes." : "Could not publish post.");
      if (openRef.current) { holdFocus(); setError(message); } else onFailed?.(`${editing ? "Changed post" : "New post"}: ${message}`);
    } finally { setSubmitting(false); }
  }

  const patchRow = (id: number, p: { name?: string; grams?: string }) =>
    setIngs((prev) => prev.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const recipeFields = (
    <div className="flex flex-col gap-3 pt-2">
      <Field id="post-recipe-title" label="Recipe title" value={vals.recipeTitle}
        onChange={(e) => setV("recipeTitle", e.target.value)} placeholder="Crispy chicken & rice bowl" />
      <Field id="post-servings" label="Servings" inputMode="numeric" maxLength={3} value={vals.servings}
        onChange={(e) => setV("servings", e.target.value)} placeholder="1" />
      <div className="flex flex-col gap-2" role="group" aria-label="Ingredients" aria-describedby="post-ingredients-hint">
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-muted">Ingredients</span>
          <Button variant="secondary" size="sm" onClick={() => setIngs((p) => [...p, { id: nextIdRef.current++, name: "", grams: "" }])}>
            + Add ingredient
          </Button>
        </div>
        <span id="post-ingredients-hint" className="text-tiny text-muted">The exact name of a verified food, and the grams for all servings together.</span>
        {ings.map((r, i) => (
          <div key={r.id} className="grid grid-cols-[1fr_6.5rem_auto] items-end gap-2">
            <Field id={`post-ingredient-name-${r.id}`} label={`Ingredient ${i + 1}`} value={r.name}
              onChange={(e) => patchRow(r.id, { name: e.target.value })} placeholder="Chicken, breast, raw" />
            <Field id={`post-ingredient-grams-${r.id}`} label="Grams" type="number" min="0.1" max={MAX_GRAMS}
              step="any" value={r.grams} onChange={(e) => patchRow(r.id, { grams: e.target.value })} placeholder="170" />
            <Button variant="ghost" size="sm" aria-label={`Remove ingredient ${i + 1}`} disabled={ings.length <= 1}
              onClick={() => setIngs((p) => (p.length <= 1 ? p : p.filter((x) => x.id !== r.id)))}>
              <Trash2 size={14} aria-hidden="true" />
            </Button>
          </div>
        ))}
        {kind === "recipe" && !recipeOk && (
          <p className="m-0 text-tiny text-muted">Add at least 1 ingredient with a positive gram weight (up to 5000g) to publish.</p>
        )}
      </div>
      <label htmlFor="post-steps" className="text-caption text-muted">Steps, one per line (optional)</label>
      <textarea id="post-steps" rows={4} value={vals.steps} onChange={(e) => setV("steps", e.target.value)}
        placeholder={"Cook the rice.\nFry the chicken for 6 minutes."}
        className="well min-h-11 w-full bg-transparent p-3 text-body-md text-charcoal outline-none placeholder:text-muted" />
      <span id="post-macros-hint" className="text-tiny text-muted">The numbers for one serving</span>
      <div className="grid grid-cols-2 gap-2" role="group" aria-labelledby="post-macros-hint">
        {MACROS.map(([k, id, label]) => (
          <Field key={k} id={id} label={label} type="number" value={vals[k]} onChange={(e) => setV(k, e.target.value)} />
        ))}
      </div>
      <span id="post-credit-hint" className="text-tiny text-muted">Not your own recipe? Say whose it is: a person, a book or a site.</span>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Credit" aria-describedby="post-credit-hint">
        <Field id="post-credit-name" label="Recipe from" maxLength={80} value={vals.creditName}
          onChange={(e) => setV("creditName", e.target.value)} placeholder="Grandma" />
        <Field id="post-credit-url" label="Link" inputMode="url" autoCapitalize="none" value={vals.creditUrl}
          onChange={(e) => setV("creditUrl", e.target.value)} placeholder="https://…" />
      </div>
    </div>
  );

  const [hadRecipe] = useState(() => Boolean(editing?.recipePayload) || Boolean(kept
    && (MACROS.some(([k]) => vals[k]) || ings.some((r) => r.name || r.grams) || vals.recipeTitle || vals.servings || vals.steps || vals.creditName || vals.creditUrl)));
  const formId = "jadas-post-composer-form";
  return (
    <Sheet
      title={editing ? "Edit post" : "New JADOS post"}
      subtitle={editing ? `The new text is checked before it shows.${editing.mediaUrl ? " The photo or video stays." : ""}${editing.workout ? " The workout stays." : ""}`
        : "Food, fitness & health · Swimwear OK · 4.5+ JADOS standard"}
      onClose={() => { stopStream(); onClose(); }}
      footer={(
        <>
          {error && <Notice tone="error" title={error} className="mb-2" />}
          <Button type="submit" form={formId} variant="primary" block
            disabled={submitting || recording || !recipeOk} status={submitting ? "pending" : "idle"}>
            {editing ? "Save changes" : "Publish post"}
          </Button>
        </>
      )}
    >
      <form ref={formRef} tabIndex={-1} id={formId} onSubmit={(e) => { void handleSubmit(e); }} className="flex flex-col gap-3 outline-none">
        {kept && <Notice title="Your unfinished post is back" action={{ label: "Start over", onClick: startOver }}>
          {kept.media ? "Choose the photo or video again. Only the text was kept." : null}
        </Notice>}
        <TribeChips value={tribe} onChange={setTribe} label="Tribe" ariaLabel="Post tribe"
          sweetLabel="Sugar · Sweet" saltyLabel="Salt · Salty" />
        {!editing && <>
        <span className="text-caption text-muted">Post type</span>
        <div role="group" aria-label="Post type" className="pill-in flex flex-wrap gap-1 rounded-full p-1">
          {POST_KINDS.map((o) => <Chip key={o} selected={kind === o} onClick={() => setKind(o)}
            disabled={file !== null && (o === "video") !== baseMime(file.type).startsWith("video/")}>{o[0].toUpperCase() + o.slice(1)}</Chip>)}
        </div>
        <span className="text-caption text-muted">Photo or selfie video (max 60s)</span>
        <div role="group" aria-label="Media source" className="pill-in flex gap-1.5 rounded-full p-1">
          <Chip selected={mediaMode === "upload"} onClick={() => { stopStream(); setMediaMode("upload"); }}>Upload file</Chip>
          <Chip selected={mediaMode === "camera"} onClick={() => setMediaMode("camera")}>Record selfie video</Chip>
        </div>
        {mediaMode === "upload" ? (
          <div className="flex flex-col gap-1">
            <label htmlFor="post-media-file" className="text-caption text-muted">Choose image or video</label>
            <div className="flex items-center gap-2">
              <Upload size={16} aria-hidden="true" className="text-muted" />
              <input
                id="post-media-file" type="file" accept="image/*,video/*"
                className="min-h-11 w-full text-caption text-charcoal"
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  const f = e.target.files?.[0];
                  if (f) { setError(null); replacePreview(f); }
                }}
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-[16px] bg-fog p-3">
            <video ref={videoRef} autoPlay muted playsInline className="aspect-[3/4] w-full rounded-[12px] bg-well-dark object-cover" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-tiny text-graphite">
                {recording ? `Recording ${recordSec}s / ${MAX_VIDEO_SEC}s` : "Ready for selfie video"}
              </span>
              {recording ? (
                <Button variant="danger" size="sm" leading={<Square size={14} aria-hidden="true" />} onClick={stopRec}>Stop</Button>
              ) : (
                <Button variant="secondary" size="sm" leading={<Camera size={14} aria-hidden="true" />}
                  onClick={() => { setError(null); void startRec(); }}>Start recording</Button>
              )}
            </div>
          </div>
        )}
        {previewUrl && file && (
          <div className="flex flex-col gap-1 rounded-[16px] bg-fog p-2">
            {baseMime(file.type).startsWith("video/")
              ? <video src={previewUrl} controls playsInline className="aspect-[4/3] w-full rounded-[12px] bg-well-dark" />
              // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
              : <img src={previewUrl} alt="Selected media preview" className="aspect-[4/3] w-full rounded-[12px] object-cover" />}
            <Button variant="ghost" size="sm" className="self-start" onClick={() => replacePreview(null)}>Remove media</Button>
          </div>
        )}
        </>}
        {kind === "routine" && !editing && account && <WorkoutPicker h={account} value={picked} onChange={setPicked} />}
        <label htmlFor="post-caption" className="text-caption text-muted">Caption</label>
        <textarea ref={captionRef} id="post-caption" rows={3} value={vals.caption} onChange={(e) => setV("caption", e.target.value)}
          placeholder="Share your meal, recipe swap, budget find, or workout routine…"
          className="well min-h-11 w-full bg-transparent p-3 text-body-md text-charcoal outline-none placeholder:text-muted" />
        <div className="grid grid-cols-2 gap-3">
          <Field
            id="post-city" label="City (optional)" value={vals.city}
            onChange={(e) => setV("city", e.target.value)} placeholder="Los Angeles"
          />
          <Field id="post-cost" label="Cost per person ($)" type="number" min="0" step="0.01"
            value={vals.cost} onChange={(e) => setV("cost", e.target.value)} placeholder="7.42" />
        </div>
        <Field id="post-tags" label="Tags (comma separated)" value={vals.tags}
          onChange={(e) => setV("tags", e.target.value)} placeholder="high-protein, under-8, lunch" />
        {kind === "recipe" ? (
          <div className="flex flex-col gap-1 rounded-[16px] border border-hairline bg-fog p-3">
            <span className="text-caption font-semibold text-charcoal">Recipe &amp; ingredients</span>
            {recipeFields}
          </div>
        ) : (
          <Disclosure title="Add recipe & macros (optional)" variant="row" divider defaultOpen={hadRecipe}>{recipeFields}</Disclosure>
        )}
      </form>
    </Sheet>
  );
}
