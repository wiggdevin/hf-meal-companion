export const normalizedNameKey = (name: string) =>
  name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
export const NAME_KEY_MAX = 200;
/** A corrected capital letter or space is still the same food, so its record and its food-rule mark stay. */
export const namesOtherFood = (held: string, next: string) => normalizedNameKey(held) !== normalizedNameKey(next);
/** Starts the `variantKey` of a line that the app offered with no record of the food: the food rules read its name. Any other name-only
 * record says that the phone could not check the food. */
export const OFFERED_NAME = "offered:";
