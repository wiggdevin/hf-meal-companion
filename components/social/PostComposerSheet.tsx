"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Camera, Square, Trash2, Upload } from "lucide-react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { uploadMediaToSignedUrl } from "@/components/social/media-upload";
import {
  createSocialPost,
  extractVideoFrames,
  isQualityGateError,
  requestUploadUrl,
} from "@/components/social/social-client";
import {
  JADAS_QUALITY_GATE_MESSAGE,
  type PostKind,
  type SocialPostView,
  type Tribe,
} from "@/lib/social/types";

const MAX_VIDEO_SECONDS = 60;
const MAX_INGREDIENT_GRAMS = 5000;

type IngredientDraft = {
  id: number;
  name: string;
  grams: string;
};

function normalizeMediaMime(rawMime: string | null | undefined, fallback: string): string {
  const baseMime = (rawMime ?? "").split(";")[0].trim().toLowerCase();
  return baseMime || fallback;
}

export default function PostComposerSheet({
  defaultTribe = "sweet",
  defaultCity = "",
  onClose,
  onPublished,
}: {
  defaultTribe?: Tribe;
  defaultCity?: string;
  onClose: () => void;
  onPublished: (post: SocialPostView) => void;
}) {
  const [kind, setKind] = useState<PostKind>("photo");
  const [tribe, setTribe] = useState<Tribe>(defaultTribe);
  const [city, setCity] = useState(defaultCity);
  const [tagsText, setTagsText] = useState("");
  const [costDollars, setCostDollars] = useState("");
  const [caption, setCaption] = useState("");
  const [recipeTitle, setRecipeTitle] = useState("");
  const [recipeKcal, setRecipeKcal] = useState("");
  const [recipeProtein, setRecipeProtein] = useState("");
  const [recipeCarbs, setRecipeCarbs] = useState("");
  const [recipeFat, setRecipeFat] = useState("");
  const [ingredients, setIngredients] = useState<IngredientDraft[]>([
    { id: 1, name: "", grams: "" },
  ]);

  const [mediaMode, setMediaMode] = useState<"upload" | "camera">("upload");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [durationSec, setDurationSec] = useState<number | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const nextIngredientIdRef = useRef(2);

  function stopCameraStream() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    startedAtRef.current = null;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (liveVideoRef.current) {
      liveVideoRef.current.srcObject = null;
    }
  }

  useEffect(() => {
    return () => {
      stopCameraStream();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function replacePreview(file: File | null, recordedSec?: number) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setDurationSec(recordedSec ?? null);
    if (file) {
      setPreviewUrl(URL.createObjectURL(file));
      const baseMime = normalizeMediaMime(file.type, "");
      if (baseMime.startsWith("video/")) setKind("video");
      else if (kind === "video") setKind("photo");
    } else {
      setPreviewUrl(null);
    }
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    if (!file) return;
    setError(null);
    replacePreview(file);
  }

  async function startRecording() {
    setError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Camera recording is not supported in this browser. Upload a video file instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: true,
      });
      streamRef.current = stream;
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
      }
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const baseMime = normalizeMediaMime(recorder.mimeType, "video/webm");
        const elapsedSec = startedAtRef.current !== null
          ? Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000))
          : 1;
        startedAtRef.current = null;
        const blob = new Blob(chunksRef.current, { type: baseMime });
        const file = new File([blob], "jadas-selfie.webm", { type: baseMime });
        stopCameraStream();
        setRecording(false);
        replacePreview(file, elapsedSec);
      };
      setRecordSeconds(0);
      setRecording(true);
      startedAtRef.current = Date.now();
      recorder.start();
      timerRef.current = setInterval(() => {
        if (startedAtRef.current === null) return;
        const elapsed = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setRecordSeconds(elapsed);
        if (elapsed >= MAX_VIDEO_SECONDS) {
          stopRecording();
        }
      }, 500);
    } catch {
      stopCameraStream();
      setRecording(false);
      setError("Could not open camera and microphone. Check permissions or upload a video file.");
    }
  }

  function stopRecording() {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    } else {
      stopCameraStream();
      setRecording(false);
    }
  }

  function addIngredientRow() {
    const id = nextIngredientIdRef.current;
    nextIngredientIdRef.current += 1;
    setIngredients((prev) => [...prev, { id, name: "", grams: "" }]);
  }

  function updateIngredientRow(id: number, patch: Partial<Pick<IngredientDraft, "name" | "grams">>) {
    setIngredients((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  function removeIngredientRow(id: number) {
    setIngredients((prev) => (prev.length <= 1 ? prev : prev.filter((row) => row.id !== id)));
  }

  const parsedIngredients = ingredients.map((row) => {
    const name = row.name.trim();
    const grams = row.grams.trim() ? Number.parseFloat(row.grams) : NaN;
    const valid =
      name.length > 0 && Number.isFinite(grams) && grams > 0 && grams <= MAX_INGREDIENT_GRAMS;
    const hasAnyInput = name.length > 0 || row.grams.trim().length > 0;
    return { name, grams, valid, hasAnyInput };
  });
  const filledIngredients = parsedIngredients.filter((row) => row.hasAnyInput);
  const validIngredients = parsedIngredients
    .filter((row) => row.valid)
    .map(({ name, grams }) => ({ name, grams }));
  const hasInvalidIngredient = filledIngredients.some((row) => !row.valid);
  const recipeRequirementsMet =
    kind !== "recipe" || (validIngredients.length >= 1 && !hasInvalidIngredient);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmedCaption = caption.trim();
    if (!trimmedCaption || submitting) {
      if (!trimmedCaption) setError("Write a short caption before posting.");
      return;
    }
    if (kind === "recipe" && !recipeRequirementsMet) {
      setError("Add at least one recipe ingredient with an explicit positive gram weight (up to 5000g).");
      return;
    }
    setSubmitting(true);
    setError(null);

    try {
      let mediaPath: string | null = null;
      let mimeType: string | null = null;
      let previewFramesBase64: string[] | undefined;

      if (selectedFile) {
        const isVideoHint = selectedFile.type.trim().toLowerCase().startsWith("video/");
        mimeType = normalizeMediaMime(
          selectedFile.type,
          isVideoHint ? "video/webm" : "image/jpeg",
        );
        const isVideo = mimeType.startsWith("video/");
        if (isVideo) {
          previewFramesBase64 = await extractVideoFrames(selectedFile, 3);
        }
        const upload = await requestUploadUrl({
          mimeType,
          byteLength: selectedFile.size,
          ...(durationSec !== null ? { durationSec } : {}),
        });
        await uploadMediaToSignedUrl(upload.signedUrl, selectedFile, mimeType);
        mediaPath = upload.path;
      }

      const tags = tagsText
        .split(",")
        .map((part) => part.trim().replace(/^#/, ""))
        .filter(Boolean);

      const parsedCost = costDollars.trim() ? Number.parseFloat(costDollars) : NaN;
      const mealCostCents = Number.isFinite(parsedCost) && parsedCost >= 0
        ? Math.round(parsedCost * 100)
        : null;

      const hasRecipe =
        kind === "recipe"
        || recipeTitle.trim().length > 0
        || validIngredients.length > 0;
      const resolvedTitle = recipeTitle.trim() || trimmedCaption.slice(0, 120);
      const recipePayload = hasRecipe
        ? {
            title: resolvedTitle,
            kcal: recipeKcal ? Number(recipeKcal) || null : null,
            proteinG: recipeProtein ? Number(recipeProtein) || null : null,
            carbsG: recipeCarbs ? Number(recipeCarbs) || null : null,
            fatG: recipeFat ? Number(recipeFat) || null : null,
            ...(validIngredients.length > 0 ? { ingredients: validIngredients } : {}),
          }
        : null;

      const { post } = await createSocialPost({
        kind,
        caption: trimmedCaption,
        tribe,
        city: city.trim() || null,
        tags,
        mediaPath,
        mimeType,
        durationSec,
        previewFramesBase64,
        mealCostCents,
        recipePayload,
      });
      onPublished(post);
      onClose();
    } catch (cause) {
      if (isQualityGateError(cause)) {
        setError(cause.message || JADAS_QUALITY_GATE_MESSAGE);
      } else {
        setError(cause instanceof Error ? cause.message : "Could not publish post.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const formId = "jadas-post-composer-form";

  const recipeFields = (
    <div className="flex flex-col gap-3 pt-2">
      <Field
        id="post-recipe-title"
        label="Recipe title"
        value={recipeTitle}
        onChange={(e) => setRecipeTitle(e.target.value)}
        placeholder="Crispy chicken & rice bowl"
      />

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-caption text-muted">
            Ingredients (exact verified food + grams)
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={addIngredientRow}
          >
            + Add ingredient
          </Button>
        </div>

        {ingredients.map((row, idx) => (
          <div key={row.id} className="grid grid-cols-[1fr_6.5rem_auto] items-end gap-2">
            <Field
              id={`post-ingredient-name-${row.id}`}
              label={`Ingredient ${idx + 1}`}
              value={row.name}
              onChange={(e) => updateIngredientRow(row.id, { name: e.target.value })}
              placeholder="Chicken, breast, raw"
            />
            <Field
              id={`post-ingredient-grams-${row.id}`}
              label="Grams"
              type="number"
              min="0.1"
              max={MAX_INGREDIENT_GRAMS}
              step="0.1"
              value={row.grams}
              onChange={(e) => updateIngredientRow(row.id, { grams: e.target.value })}
              placeholder="170"
            />
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Remove ingredient ${idx + 1}`}
              disabled={ingredients.length <= 1}
              onClick={() => removeIngredientRow(row.id)}
            >
              <Trash2 size={14} aria-hidden="true" />
            </Button>
          </div>
        ))}

        {kind === "recipe" && !recipeRequirementsMet && (
          <p className="m-0 text-tiny text-muted">
            Add at least 1 ingredient with a positive gram weight (up to 5000g) to publish.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Field id="post-kcal" label="Calories (kcal)" type="number" value={recipeKcal} onChange={(e) => setRecipeKcal(e.target.value)} />
        <Field id="post-protein" label="Protein (g)" type="number" value={recipeProtein} onChange={(e) => setRecipeProtein(e.target.value)} />
        <Field id="post-carbs" label="Carbs (g)" type="number" value={recipeCarbs} onChange={(e) => setRecipeCarbs(e.target.value)} />
        <Field id="post-fat" label="Fat (g)" type="number" value={recipeFat} onChange={(e) => setRecipeFat(e.target.value)} />
      </div>
    </div>
  );

  return (
    <Sheet
      title="New JADOS post"
      subtitle="Food, fitness & health · Swimwear OK · 4.5+ JADOS standard"
      onClose={() => {
        stopCameraStream();
        onClose();
      }}
      footer={
        <Button
          type="submit"
          form={formId}
          variant="primary"
          block
          disabled={submitting || recording || !recipeRequirementsMet}
          status={submitting ? "pending" : "idle"}
        >
          Publish post
        </Button>
      }
    >
      <form id={formId} onSubmit={(e) => { void handleSubmit(e); }} className="flex flex-col gap-3">
        {error && <Notice tone="error" title={error} />}

        <div className="flex flex-col gap-1">
          <span className="text-caption text-muted">Tribe</span>
          <div role="group" aria-label="Post tribe" className="pill-in flex gap-1.5 rounded-full p-1">
            <Chip selected={tribe === "sweet"} onClick={() => setTribe("sweet")}>
              Sugar · Sweet
            </Chip>
            <Chip selected={tribe === "salty"} onClick={() => setTribe("salty")}>
              Salt · Salty
            </Chip>
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-caption text-muted">Post type</span>
          <div role="group" aria-label="Post type" className="pill-in flex flex-wrap gap-1 rounded-full p-1">
            {(["photo", "video", "recipe", "routine", "tip"] as const).map((option) => (
              <Chip key={option} selected={kind === option} onClick={() => setKind(option)}>
                {option[0].toUpperCase() + option.slice(1)}
              </Chip>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-caption text-muted">Photo or selfie video (max 60s)</span>
          <div role="group" aria-label="Media source" className="pill-in flex gap-1.5 rounded-full p-1">
            <Chip
              selected={mediaMode === "upload"}
              onClick={() => {
                stopCameraStream();
                setRecording(false);
                setMediaMode("upload");
              }}
            >
              Upload file
            </Chip>
            <Chip selected={mediaMode === "camera"} onClick={() => setMediaMode("camera")}>
              Record selfie video
            </Chip>
          </div>

          {mediaMode === "upload" ? (
            <div className="flex flex-col gap-1">
              <label htmlFor="post-media-file" className="text-caption text-muted">
                Choose image or video
              </label>
              <div className="flex items-center gap-2">
                <Upload size={16} aria-hidden="true" className="text-muted" />
                <input
                  id="post-media-file"
                  type="file"
                  accept="image/*,video/*"
                  onChange={onFileChange}
                  className="min-h-11 w-full text-caption text-charcoal"
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2 rounded-[16px] bg-fog p-3">
              <video
                ref={liveVideoRef}
                autoPlay
                muted
                playsInline
                className="aspect-[3/4] w-full rounded-[12px] bg-well-dark object-cover"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-tiny text-graphite">
                  {recording ? `Recording ${recordSeconds}s / ${MAX_VIDEO_SECONDS}s` : "Ready for selfie video"}
                </span>
                {recording ? (
                  <Button
                    variant="danger"
                    size="sm"
                    leading={<Square size={14} aria-hidden="true" />}
                    onClick={stopRecording}
                  >
                    Stop
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    leading={<Camera size={14} aria-hidden="true" />}
                    onClick={() => { void startRecording(); }}
                  >
                    Start recording
                  </Button>
                )}
              </div>
            </div>
          )}

          {previewUrl && selectedFile && (
            <div className="flex flex-col gap-1 rounded-[16px] bg-fog p-2">
              {normalizeMediaMime(selectedFile.type, "").startsWith("video/") ? (
                <video src={previewUrl} controls playsInline className="aspect-[4/3] w-full rounded-[12px] bg-well-dark" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
                <img src={previewUrl} alt="Selected media preview" className="aspect-[4/3] w-full rounded-[12px] object-cover" />
              )}
              <Button variant="ghost" size="sm" className="self-start" onClick={() => replacePreview(null)}>
                Remove media
              </Button>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="post-caption" className="text-caption text-muted">
            Caption
          </label>
          <textarea
            id="post-caption"
            rows={3}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Share your meal, recipe swap, budget find, or workout routine…"
            className="well min-h-11 w-full bg-transparent p-3 text-body-md text-charcoal outline-none placeholder:text-muted"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field
            id="post-city"
            label="City (optional)"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="Los Angeles"
          />
          <Field
            id="post-cost"
            label="Meal cost $ (optional)"
            type="number"
            min="0"
            step="0.01"
            value={costDollars}
            onChange={(e) => setCostDollars(e.target.value)}
            placeholder="7.42"
          />
        </div>

        <Field
          id="post-tags"
          label="Tags (comma separated)"
          value={tagsText}
          onChange={(e) => setTagsText(e.target.value)}
          placeholder="high-protein, under-8, lunch"
        />

        {kind === "recipe" ? (
          <div className="flex flex-col gap-1 rounded-[16px] border border-hairline bg-fog p-3">
            <span className="text-caption font-semibold text-charcoal">Recipe &amp; ingredients</span>
            {recipeFields}
          </div>
        ) : (
          <Disclosure title="Add recipe & macros (optional)" variant="row" divider>
            {recipeFields}
          </Disclosure>
        )}
      </form>
    </Sheet>
  );
}
