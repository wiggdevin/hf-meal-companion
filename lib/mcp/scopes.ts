/** Shared by the minting CLI, Settings, and both server boundaries. */
export const TOKEN_SCOPES = [
  "read", "log:write", "constraints:write", "foods:write",
  "shopping:read", "shopping:write", "health:read", "health:write",
] as const;
export type TokenScope = typeof TOKEN_SCOPES[number];
