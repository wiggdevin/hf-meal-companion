# Receipt photo privacy boundary

Date: 2026-12-31. Status: **accepted by the owner on 2026-12-31** (see "Accepted risk"), built, switched off.

On 2026-12-27 the owner chose to build the store price comparison from prices the app's own users add, and
to pay nobody for prices. A photo of a receipt is how a person adds them.

## Boundary

1. The person starts every photo. Before the first one the app says what happens to it, and the server
   reads no photo without that yes (`agreed: true`).
2. The phone makes the photo smaller and drops its hidden data. The server strips what is left and refuses a
   file it cannot parse.
3. One call reads it: OpenRouter, `receiptToPrices`, with `data_collection: "deny"` and `zdr: true`. When that
   fails the person tries again later. No other provider is asked.
4. The prompt is fixed and nothing of the account goes with it. The prompt forbids names, card, loyalty,
   phone and receipt numbers and street addresses, and the answer has no field for them.
5. The server deletes the photo as soon as the call ends, also when it fails or was one too many. If the
   deletion fails, or the person never sends the photo they uploaded, or it arrives late, the daily sweep
   deletes it (up to about 48 hours).
6. The answer is a draft that only goes back to the person's phone. Nothing is saved until they confirm it.
7. Saved are the food names, prices, sizes, the store name, the chain, the US state and the day. The name of
   a food is made only of words from a fixed list (`lib/shopping/receipt/words.ts`): any other word is left
   out, and a line whose last word is not on the list is dropped. So a medicine, a brand, a card or a
   person's name has no way in, whatever the model or the person writes. Two words of food are never told
   from a name ("Basil Brown"). For a known chain only the chain's name is saved. For another shop its name as
   the person confirmed it, without a street that begins with a number of two digits or more.
8. The rows belong to the account: it alone can read them, they feed no budget and no badge, and they go with
   the account. The server lets a person list and remove receipts at any time, also while the feature is off
   or without Shopping access; the screen for it, "Your receipts", is there while receipts are on. Removing
   overwrites the foods, prices, store, state and day. An empty mark with the times and a fingerprint stays, so
   that a late repeat does not bring the receipt back. Backups keep their own time.

Showing prices to other people is not part of this. It has its own yes from the person, and its own rules:
`2026-12-31-shared-store-prices.md`.

## Accepted risk

As with pantry photos (`2026-10-05-pantry-photo-privacy-boundary.md`), what is visible on the paper reaches
the provider: it can be a name, the last digits of a card, a loyalty number, or a medicine. The routing above
asks the provider not to store it or train on it. **The owner accepted this on 2026-12-31**, for that one reading
of each photo. `RECEIPT_SCAN_ENABLED` is set after migrations `20270205090000` and `20270205090100` are in
production. Another provider, or anything else read from the photo, needs a new yes.
