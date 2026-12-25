export const normalizedNameKey = (name: string) =>
  name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
export const NAME_KEY_MAX = 200;
/** Starts the `variantKey` of a line that the app offered with no record of the food: the food rules read its name. Any other name-only
 * record says that the phone could not check the food. */
export const OFFERED_NAME = "offered:";
