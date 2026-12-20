/** Server-side open-world release switches; closed by default. */
export type OpenWorldEnv = { OPEN_WORLD_ENABLED?: string; OPEN_WORLD_HOLD_USER_IDS?: string; OPEN_WORLD_USER_IDS?: string };

const ids = (value: string | undefined) => (value ?? "").split(",").map((id) => id.trim()).filter(Boolean);

export const openWorldReleased = (env: OpenWorldEnv = process.env as OpenWorldEnv) => env.OPEN_WORLD_ENABLED === "1";
export const openWorldListed = (userId: string, env: OpenWorldEnv = process.env as OpenWorldEnv) => {
  const listed = ids(env.OPEN_WORLD_USER_IDS);
  return listed.includes("*") || listed.includes(userId);
};
export const openWorldHeld = (userId: string, env: OpenWorldEnv = process.env as OpenWorldEnv) =>
  ids(env.OPEN_WORLD_HOLD_USER_IDS).includes(userId);
export const openWorldOpenableFor = (userId: string, env: OpenWorldEnv = process.env as OpenWorldEnv) =>
  openWorldReleased(env) && openWorldListed(userId, env) && !openWorldHeld(userId, env);
export const effectiveFoodWorld = (
  stored: unknown, userId: string, env: OpenWorldEnv = process.env as OpenWorldEnv,
): "open" | "closed" => (stored === "open" && openWorldOpenableFor(userId, env) ? "open" : "closed");
