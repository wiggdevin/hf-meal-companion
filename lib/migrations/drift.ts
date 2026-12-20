export function versionFromFilename(filename: string): string | null {
  const match = /^(\d{14})_.+\.sql$/.exec(filename);
  return match === null ? null : match[1];
}
export type MigrationDrift = {
  missing: string[];
  unknown: string[];
  clean: boolean;
};
export function diffMigrations(repo: string[], applied: string[]): MigrationDrift {
  const appliedSet = new Set(applied);
  const repoSet = new Set(repo);
  const missing = [...repoSet].filter((v) => !appliedSet.has(v)).sort();
  const unknown = [...appliedSet].filter((v) => !repoSet.has(v)).sort();
  return { missing, unknown, clean: missing.length === 0 && unknown.length === 0 };
}
