// Dev-only opt-in gate for /design fixture galleries (read by middleware.ts and AuthGate.tsx).
export const isDesignGallery = (p: string) => p === "/design" || p.startsWith("/design/");
export const designGalleryOpen = (p: string | null) =>
  Boolean(p && isDesignGallery(p)) && process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_DESIGN_GALLERY_OPEN === "1";
