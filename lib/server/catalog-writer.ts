/** Sole request-path writer for catalog_* via transactional RPC. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RevisionDraft } from "@/lib/catalog/off-map";
import { HttpError } from "@/lib/server/auth";

if (typeof window !== "undefined") {
  throw new Error("lib/server/catalog-writer.ts is server-only and must never reach the browser bundle.");
}

export async function writeProviderRevision(
  admin: SupabaseClient, source: "off" | "fdc_branded", gtin14: string, draft: RevisionDraft, userId: string,
): Promise<{ catalogFoodId: number; revisionId: number; versionLabel: string }> {
  const { data, error } = await admin.rpc("catalog_write_provider_revision", {
    p_user_id: userId, p_source: source, p_gtin14: gtin14, p_draft: draft,
  });
  if (error) {
    console.error("[catalog-writer] provider write failed", source, error);
    throw new HttpError(502, "catalog_write_failed", "That product could not be cached.");
  }
  const row = (Array.isArray(data) ? data[0] : data) as { catalog_food_id: number; revision_id: number; version_label: string } | null;
  if (!row) throw new HttpError(502, "catalog_write_failed", "That product could not be cached.");
  return { catalogFoodId: Number(row.catalog_food_id), revisionId: Number(row.revision_id), versionLabel: row.version_label };
}
