import { splitWish } from "@/lib/coach/wish-negation";

const STOP_WORDS = new Set([
  "a", "an", "and", "the", "with", "for", "of", "some", "my", "me", "give", "make", "build",
  "please", "that", "fits", "fit", "daily", "macros", "macro", "target", "targets", "recipe",
  "meal", "lunch", "dinner", "breakfast", "snack", "something", "want", "would", "like", "to",
  "in", "on", "it", "is", "can", "you", "i", "have", "has", "plus", "or", "into", "up",
  "high", "low", "protein", "carb", "carbs", "fat", "fats", "healthy", "quick", "easy", "light",
  "filling", "big", "small", "kcal", "calories", "calorie", "idea", "ideas", "option",
  "options", "today", "tonight", "now", "morning", "evening", "afternoon", "night",
]);

export const MAX_TERMS = 4;

const allWishTerms = (wish: string) => [...new Set(
  splitWish(wish).positive.replace(/[^a-z0-9\s-]/g, " ").split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word)),
)];

export const wishTerms = (wish: string) => allWishTerms(wish).slice(0, MAX_TERMS);
export const wishTermsOverCap = (wish: string) => allWishTerms(wish).slice(MAX_TERMS);
