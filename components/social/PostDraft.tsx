"use client";
/** A post that the coach wrote. The person reads it, can change the words and the photo, and publishes it in Community or shares it in another app. */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ImageOff } from "lucide-react";
import { keepOutcome, pictureAt, publishDraft, readOutcome, type PickedPhoto, type PostOutcome } from "@/components/social/post-draft";
import PostShare from "@/components/social/PostShare";
import { getSocialMe, isSocialRevocationError, qualityOrErrMsg, SocialApiError, withdrawSocialPost, type SocialMeResponse }
  from "@/components/social/social-client";
import Button, { buttonClasses } from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { dayLabel } from "@/lib/coach/actions/copy";
import type { MealPhoto } from "@/lib/coach/blocks/photos";
import { MAX_CAPTION, type PostDraftBlockV1 } from "@/lib/coach/blocks/post-draft";
import { accountHandle } from "@/lib/device/account";
import { useEntryThumbnail } from "@/lib/media/thumbnail-client";

const profileOf = (me: SocialMeResponse | null) => (me?.adultVerified && me.socialOptedIn ? me.profile : null);
const nameOf = (p: MealPhoto) => `${p.title}, ${dayLabel(p.date)}, ${p.at}`;

function MealPicture({ photo, small = false }: { photo: MealPhoto; small?: boolean }) {
  const url = useEntryThumbnail(photo.entryId);
  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed Storage URL
  if (url) return <img src={url} alt={small ? "" : nameOf(photo)} className="h-full w-full object-cover" />;
  return <span className="flex h-full w-full items-center justify-center text-muted">
    <ImageOff size={18} aria-hidden="true" />{!small && <span className="sr-only">{nameOf(photo)}</span>}</span>;
}

function PhonePicture({ file }: { file: File }) {
  const show = useCallback((img: HTMLImageElement) => {
    const url = URL.createObjectURL(file);
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
  return <img ref={show} alt="The photo from your phone" className="h-full w-full object-cover" />;
}

export default function PostDraft({ block }: { block: PostDraftBlockV1 }) {
  const [account] = useState(accountHandle), [outcome, setOutcome] = useState<PostOutcome | null>(() => readOutcome(account, block.id));
  const [caption, setCaption] = useState(block.caption), [photo, setPhoto] = useState<PickedPhoto>(block.photos[0] ?? null), [me, setMe] = useState<SocialMeResponse | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null), [published, setPublished] = useState<Blob | null | "unknown">("unknown"), [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const claimed = useRef(false), input = useRef<HTMLInputElement>(null), open = outcome === null, profile = profileOf(me);
  const elsewhere = block.place === "other", [sharing, setSharing] = useState(false), locked = busy || sharing;
  useEffect(() => {
    if (!open || elsewhere) return;
    let live = true;
    void getSocialMe().then((found) => { if (live) setMe(found); }, () => undefined); // Publish asks again and says what is wrong.
    return () => { live = false; };
  }, [open, elsewhere]);

  const once = async (work: () => Promise<void>, fallback: string) => {
    if (claimed.current) return;
    claimed.current = true; setBusy(true); setError(null);
    try { await work(); } catch (cause) { setError(cause instanceof TypeError ? fallback : qualityOrErrMsg(cause, fallback)); } // A TypeError is a lost connection.
    finally { claimed.current = false; setBusy(false); }
  };
  const settle = (next: PostOutcome) => { keepOutcome(account, block.id, next); setOutcome(next); };
  const publish = () => void once(async () => {
    const words = caption.trim(), now = profile ? me! : await getSocialMe(), as = profileOf(now);
    setMe(now);
    if (!as) return;
    try {
      const post = await publishDraft({ account, draftId: block.id, caption: words, photo, tribe: as.tribe });
      // An answer that was lost can have published the first words and photo. The card shows what is public.
      const url = post.kind === "photo" ? post.mediaUrl : null;
      // Its address ends after five minutes, so the photo for another app is loaded now.
      if (post.kind === "photo") void pictureAt(url).then(setPublished, () => undefined); else setPublished(null);
      setMediaUrl(url); settle({ id: post.id, state: "published", caption: post.caption });
    } catch (cause) {
      // Published and taken down on another phone.
      if (cause instanceof SocialApiError && cause.code === "post_removed") return settle({ id: "", state: "removed", caption: words });
      if (isSocialRevocationError(cause)) setMe({ ...now, socialOptedIn: false });
      throw cause;
    }
  }, "Could not publish the post. Check your connection and try again.");
  const takeDown = (post: PostOutcome) => void once(async () => {
    await withdrawSocialPost(post.id);
    settle({ ...post, state: "removed" });
  }, "Could not take the post down. Check your connection and try again.");

  const card = (title: string, body: React.ReactNode) => <section aria-label={elsewhere ? "Post for another app" : "Post for Community"} className="shell">
    <div className="surface card-sm card-ivory flex flex-col gap-3">
      <p role="status" className="m-0 text-caption font-semibold text-charcoal">{title}</p>{body}
      {error && <Notice tone="error" title={error} />}
    </div></section>;
  if (outcome) return card(outcome.state === "published" ? "Published in Community" : "You took this post down", <>
    {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed Storage URL */}
    {mediaUrl && outcome.state === "published" && <img src={mediaUrl} alt="The published photo" className="aspect-[4/3] w-full rounded-[16px] bg-fog object-cover" />}
    <p className="m-0 whitespace-pre-line text-caption text-charcoal">{outcome.caption}</p>
    {asking && outcome.state === "published" ? <div role="group" aria-label="Take this post down?" className="flex flex-wrap items-center gap-2">
      <p className="m-0 w-full text-caption text-graphite">Take this post down? Everyone stops seeing it.</p>
      <Button variant="danger" size="sm" status={busy ? "pending" : "idle"} onClick={() => takeDown(outcome)}>Take it down</Button>
      <Button variant="tertiary" size="sm" disabled={busy} onClick={() => setAsking(false)}>Keep it</Button>
    </div> : outcome.state === "published" && <div className="flex flex-wrap gap-2">
      <Link href="/community" className={buttonClasses({ variant: "secondary", size: "sm" })}>Open Community</Link>
      <Button variant="tertiary" size="sm" onClick={() => setAsking(true)}>Take it down</Button>
    </div>}
    {outcome.state === "published" && published !== "unknown" && <PostShare account={account} caption={outcome.caption} photo={published} disabled={busy} />}
  </>);
  return card(elsewhere ? "Post for another app" : "Post for Community", <>
    {photo && <div className="aspect-[4/3] w-full overflow-hidden rounded-[16px] bg-fog">
      {photo instanceof File ? <PhonePicture file={photo} /> : <MealPicture photo={photo} />}</div>}
    {block.photos.length > 1 && <div role="group" aria-label="Your meal photos" className="flex flex-wrap gap-2">
      {block.photos.map((p) => <button key={p.entryId} type="button" aria-label={nameOf(p)} aria-pressed={p === photo} disabled={locked}
        onClick={() => setPhoto(p)} className={`tap size-14 overflow-hidden rounded-[12px] ${p === photo ? "chip-on" : "chip-off"} p-1`}>
        <MealPicture photo={p} small /></button>)}
    </div>}
    {block.noPhoto && !photo && <p className="m-0 text-caption text-graphite">No meal was logged with a photo on those days.</p>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={locked} onClick={() => input.current?.click()}>{photo ? "Use a photo from my phone" : "Add a photo from my phone"}</Button>
      {photo && <Button variant="tertiary" size="sm" disabled={locked} onClick={() => setPhoto(null)}>No photo</Button>}
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Photo from my phone"
        onChange={(e) => { const file = e.target.files?.[0]; if (file) { setError(null); setPhoto(file); } e.target.value = ""; }} />
    </div>
    <label htmlFor={`post-${block.id}`} className="text-caption text-muted">Caption</label>
    <textarea id={`post-${block.id}`} rows={3} maxLength={MAX_CAPTION} disabled={locked} value={caption}
      onChange={(e) => setCaption(e.target.value)} className="well w-full resize-none bg-transparent p-3 text-body-md text-charcoal outline-none" />
    {elsewhere ? <PostShare primary account={account} caption={caption} photo={photo} onBusy={setSharing} /> : <>{me && !profile ? <>
      <p className="m-0 text-caption text-graphite">Community is for adults who joined it. Join there, then come back to this post.</p>
      <Link href="/community" className={buttonClasses({ variant: "primary", block: true })}>Open Community</Link>
    </> : <>
      <p className="m-0 text-tiny text-muted">Everyone in Community sees it{profile ? `, from @${profile.handle}` : ""}. It is checked first, which can take a minute.</p>
      <Button variant="primary" block disabled={!caption.trim() || sharing} status={busy ? "pending" : "idle"} onClick={publish}>Publish</Button>
    </>}
    <PostShare account={account} caption={caption} photo={photo} disabled={busy} onBusy={setSharing} /></>}
  </>);
}
