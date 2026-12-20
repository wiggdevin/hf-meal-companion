// Approximate token budget estimator (4 chars/token slightly over-counts compact JSON).
export const CHARS_PER_TOKEN = 4;
export const estimateTokens = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN);
