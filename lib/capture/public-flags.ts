// Literal member accesses required so Next.js inlines NEXT_PUBLIC_* into browser bundles.
export const publicCaptureMethods = (): string | undefined => process.env.NEXT_PUBLIC_CAPTURE_METHODS;
export const publicFeatureScan = (): boolean => process.env.NEXT_PUBLIC_FEATURE_SCAN === "1";
