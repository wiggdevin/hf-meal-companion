import { z } from "zod";
import { MEDIA_BUCKET, ownedObjectKey } from "@/lib/server/media";
import { HttpError, requireUser, enforceRateLimit, privateRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const THUMBNAIL_URL_SECONDS = 3600;
const entryId = z.string().uuid();
/** GET /api/media/thumbnail?entry=<uuid> — RLS-scoped signed read URL for the caller's plate photo.
 *  The photo of a deleted entry stays in storage until the daily sweep takes it (Undo needs it), but it gets no URL. */
export const GET = (req: Request) => privateRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`media:thumbnail:user:${userId}`, 120, 60);
  const parsed = entryId.safeParse(new URL(req.url).searchParams.get("entry"));
  if (!parsed.success) throw new HttpError(400, "invalid", "entry must be a uuid");
  const row = await client.from("media_objects").select("path, log_entries!inner(deleted_at)")
    .eq("entry_id", parsed.data).eq("user_id", userId).eq("kind", "image").is("deleted_at", null)
    .is("log_entries.deleted_at", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (row.error) throw new HttpError(503, "unavailable", "Could not read the photo.");
  const key = row.data ? ownedObjectKey((row.data as { path: string }).path, userId) : null;
  if (key === null) return { url: null };
  const signed = await client.storage.from(MEDIA_BUCKET).createSignedUrl(key, THUMBNAIL_URL_SECONDS);
  if (signed.error || !signed.data) return { url: null };
  return { url: signed.data.signedUrl, expiresInSeconds: THUMBNAIL_URL_SECONDS };
});
