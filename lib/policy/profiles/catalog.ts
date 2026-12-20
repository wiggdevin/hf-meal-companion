/** Single runtime loader and validator for docs/research/dietary-profiles.draft.json. */
import rawDietaryProfilesDoc from "@/docs/research/dietary-profiles.draft.json";
import { loadProfileCatalog, type ProfileDefinition } from "@/lib/policy/profiles/loader";
import { validateDietaryProfilesDocument } from "@/lib/policy/profiles/schema";

const validated = validateDietaryProfilesDocument(rawDietaryProfilesDoc);
if (!validated.valid) {
  const first = validated.issues.slice(0, 5).map((i) => `${i.path}: ${i.message}`).join("; ");
  throw new Error(`docs/research/dietary-profiles.draft.json failed schema validation (${validated.issues.length} issue(s)): ${first}`);
}
export const DIETARY_PROFILES_DOCUMENT = validated.data;
export const PROFILE_DEFINITIONS: ReadonlyMap<string, ProfileDefinition> = loadProfileCatalog(validated.data.profiles);
export const profileDefinition = (id: string): ProfileDefinition | undefined => PROFILE_DEFINITIONS.get(id);
