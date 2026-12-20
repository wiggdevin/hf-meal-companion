// Trusts only x-real-ip (Vercel overwrites it); separate module so tests mocking ratelimit keep it real.
export function requestIp(req: Request): string {
  const real = req.headers.get("x-real-ip")?.trim();
  return real && real.length > 0 ? real : "unknown";
}
