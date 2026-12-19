// Distinguishes explicit health feature-off (503 { error: "unavailable" }) from transient 503s.
export async function readErrorBody(res: Response): Promise<{ code: string | null; message: string | null }> {
  try {
    const body: unknown = await res.clone().json();
    if (typeof body !== "object" || body === null) return { code: null, message: null };
    const { error, message } = body as { error?: unknown; message?: unknown };
    return { code: typeof error === "string" ? error : null, message: typeof message === "string" && message ? message : null };
  } catch { return { code: null, message: null }; }
}

export async function isHealthFeatureOff(res: Response): Promise<boolean> {
  return res.status === 503 && (await readErrorBody(res)).code === "unavailable";
}
