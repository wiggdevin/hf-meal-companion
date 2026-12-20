const REQUEST_WORDS = new Set(["a", "an", "some", "the", "find", "show", "me", "recipe",
  "recipes", "for", "please", "can", "you", "could", "would", "i", "eat", "want",
  "like", "search", "look", "suggest", "give", "amazing", "good", "great", "tasty",
  "idea", "ideas", "that", "to"]);

export const searchWords = (value: string): string[] => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
export const dishSearchTerms = (query: string): string[] => searchWords(query).filter((w) => !REQUEST_WORDS.has(w));
export const namesTerm = (term: string, word: string): boolean =>
  term === word || (word.length >= 3 && term.startsWith(word))
  || (word.endsWith("es") && term === word.slice(0, -2))
  || (word.endsWith("s") && term === word.slice(0, -1));
