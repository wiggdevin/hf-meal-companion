/** Who handles a person’s data. The privacy page shows this list. */
export const PROCESSORS: readonly { name: string; what: string }[] = [
  { name: "Supabase", what: "Stores your account, logs, plans and settings." },
  { name: "Vercel", what: "Runs the app's servers." },
  { name: "Google Gemini", what: "Reads coach messages and what the coach looks up for them (such as sleep, weight, workouts, your shopping list or your pantry), meals you describe, voice notes, photos and plan documents, and writes the weekly review." },
  { name: "OpenRouter", what: "Reads meals you describe, meal and label photos and plan documents, and can answer the coach. It passes each request to the model it names." },
  { name: "TypeSafe (Jev)", what: "Sorts short text: what a coach message asks for, your likes and dislikes, food facts, the order of suggestions, and whether a coach reply matches what it did." },
  { name: "USDA FoodData Central and Open Food Facts", what: "Receive the barcode number when you scan a product." },
  { name: "OpenStreetMap", what: "The area and country you type, and rounded coordinates, go through our server. Map tiles load straight from OpenStreetMap, which sees your IP address and the part of the map you are looking at." },
  { name: "Shopify", what: "Only when you look for a product: receives the words of the search, the most you want to pay and your country, through our server. The search does not say who asks. Pictures of products load from it directly, so it sees your IP address then. A product opens at the shop itself, under the shop's own terms." },
  { name: "Apple, Google, Mozilla or Microsoft", what: "Only if you turn on reminders: the service of your browser passes them to your phone. It sees when one is sent, and it cannot read it." },
  { name: "Kroger", what: "Only when you pick one of its stores: our server asks what the foods on your list cost there, without your name or account. If you add them to your cart, you sign in at Kroger yourself." },
  { name: "Oura", what: "Only if you connect it: the app reads your sleep and activity from your Oura account." },
  { name: "Google Calendar", what: "Only if you connect it: the coach asks Google when you are busy, to plan around it. It never sees what, where or with whom." },
];
