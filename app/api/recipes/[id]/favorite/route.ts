import { z } from "zod";
import { getCatalogRecipe } from "@/lib/recipe-catalog/repository";
import { HttpError, readJson, enforceRateLimit, requireRecipeUser, parseUuid, noStoreRoute, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Body = z.object({ favorite: z.boolean(), expectedRevision: z.number().int().positive().nullable(), requestId: z.uuid() });
type Context = { params: Promise<{ id: string }> };
const stale = () => new HttpError(409, "stale_revision", "Favorite changed. Refresh and retry.");
export const GET = (req: Request, context: Context) => noStoreRoute(async () => {
  const { client, userId } = await requireRecipeUser(req);
  const id = parseUuid((await context.params).id, "recipe ID");
  const { data, error } = await client.from("favorites_catalog_recipes")
    .select("rev,deleted_at").eq("user_id", userId).eq("recipe_id", id).maybeSingle();
  if (error) throw error;
  return { favorite: Boolean(data && !data.deleted_at), revision: data?.rev ?? 0 };
});
export const PUT = (req: Request, context: Context) => route(async () => {
  const { client, userId } = await requireRecipeUser(req);
  await enforceRateLimit(`recipe-favorite:${userId}`, 60, 60);
  const id = parseUuid((await context.params).id, "recipe ID");
  const body = await readJson(req, Body, 1024);
  if (body.favorite && !(await getCatalogRecipe(client, id))) throw new HttpError(404, "not_found", "Recipe not found.");
  const old = await client.from("favorites_catalog_recipes")
    .select("rev,deleted_at,last_request_id").eq("user_id", userId).eq("recipe_id", id).maybeSingle();
  if (old.error) throw old.error;
  if (old.data?.last_request_id === body.requestId) return { favorite: !old.data.deleted_at, revision: old.data.rev };
  if (!old.data) {
    if (body.expectedRevision !== null) throw stale();
    if (!body.favorite) return { favorite: false, revision: 0 };
    const created = await client.from("favorites_catalog_recipes")
      .insert({ user_id: userId, recipe_id: id, rev: 1, last_request_id: body.requestId })
      .select("rev,deleted_at").single();
    if (created.error) throw created.error.code === "23505" ? stale() : created.error;
    return { favorite: true, revision: created.data.rev };
  }
  if (body.expectedRevision !== old.data.rev) throw stale();
  const now = new Date().toISOString();
  const updated = await client.from("favorites_catalog_recipes").update({
    deleted_at: body.favorite ? null : now, rev: old.data.rev + 1, last_request_id: body.requestId, updated_at: now,
  }).eq("user_id", userId).eq("recipe_id", id).eq("rev", old.data.rev).select("rev,deleted_at").maybeSingle();
  if (updated.error) throw updated.error;
  if (!updated.data) throw stale();
  return { favorite: !updated.data.deleted_at, revision: updated.data.rev };
});
