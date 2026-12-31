# Shared store prices

Date: 2026-12-31. Status: **built, switched off** (`SHARED_PRICES_ENABLED`).

On 2026-12-27 the owner chose to compare stores with the app's own prices: what its users paid, and nothing
that is bought. This is how prices of one person may help another.

## Rules

1. **A choice, off by itself.** A person shares when they say so, for one receipt or for all of them. Leaving
   it out means no. A no always counts, and a late repeat of an old yes never undoes a later no. Without
   sharing a person still sees the shared prices. On the screen the switch stands above the foods. It starts
   on only when all earlier receipts of the person are shared, the button then says "Save and share", and it
   never moves by itself.
2. **It can be taken back at any time.** The server allows it also without Shopping access and while the
   feature is off; the screen for it, "Your receipts", is there while receipts are on. Nothing is copied:
   when a person stops sharing, removes a receipt or deletes the account, the next answer is worked out
   without them.
3. **At least three different people** stand behind every number, for a chain and for a food. Below that there
   is no number at all.
4. **What others see:** a known chain, about how far it is from the published US average (in steps of 5%), "at
   least 3, 5, 10 or 25 people", and the newest month. Never a person, a receipt, a day, an exact price, or a
   shop that is no known chain. With three people the middle one is a real person, which is why the number is
   rounded: it says about what somebody paid, and not who or when.
5. **One person, one voice.** Each person counts once, however much they bought, and the middle person decides.
   Prices more than four times off the average are left out before. So one person cannot move a number far.
   An account counts from its 15th day on, so false accounts cannot be made and used on the spot. They are
   not ruled out: whoever keeps several old accounts can move a number that few people stand behind.
6. **No price from a store's own service.** Kroger's terms forbid comparing its prices with other stores.
   Only `source = 'receipt'` counts, and nothing writes a price of the Kroger API into that table.
7. **A store without enough receipts shows no price.** The app says how many foods of the list have a real
   price from that store. The rest follow the store's level, so the total always says "about".
   It also says for how many foods it is when some have no published average, and with most of them there is none.

## What is worked out

For each food, what was paid next to the published US average (`average_ratio`, stored with the receipt). A
person's level for a chain is the geometric mean over the foods they bought there, from three foods on. The
chain's level is the median over people, from the last 180 days. The person's own receipts come first, then
prices from their state, then from the whole country. For the country each price is first brought to the US
level with the price level of its own state, and then to the level of the state of the person who asks. A
receipt that does not say its state counts for its own person only. When the shared prices cannot be read, the
answer is made from the person's own.
