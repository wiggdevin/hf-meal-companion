// Dev-only opt-in gate for /design fixture galleries (read by middleware.ts and AuthGate.tsx).
export function isDesignGallery(pathname: string): boolean {
  return pathname === "/design" || pathname.startsWith("/design/");
}
export function designGalleryOpen(pathname: string | null): boolean {
  if (!pathname || !isDesignGallery(pathname)) return false;
  return process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_DESIGN_GALLERY_OPEN === "1";
}
