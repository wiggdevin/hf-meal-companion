/** What the shelf asks today: the lower price while one runs. */
export const priceOf = (p: { regular: number; sale: number | null }): number => p.sale ?? p.regular;
