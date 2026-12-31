/** Which grocery chain a store name belongs to, from the map, a receipt or the person. Pure. Only a name on this list is ever kept as a chain. */
import { krogerBanner } from "@/lib/shopping/kroger/banners";

const ROWS: readonly (readonly [RegExp, string])[] = [
  [/^(?:wal[- *•]?mart|wm supercenter)\b/i, "Walmart"], [/^(?:super ?)?target\b/i, "Target"], [/^aldi\b/i, "Aldi"], [/^lidl\b/i, "Lidl"],
  [/^trader joe['’]?s?\b/i, "Trader Joe's"], [/^whole ?foods\b/i, "Whole Foods"], [/^sprouts\b/i, "Sprouts"], [/^natural grocers\b/i, "Natural Grocers"], [/^(?:the )?fresh market\b/i, "The Fresh Market"],
  [/^costco\b/i, "Costco"], [/^sam['’]?s ?club\b/i, "Sam's Club"], [/^bj['’]?s\b/i, "BJ's"],
  [/^safeway\b/i, "Safeway"], [/^albertsons?\b/i, "Albertsons"], [/^vons\b/i, "Vons"], [/^pavilions\b/i, "Pavilions"], [/^jewel\b/i, "Jewel-Osco"], [/^acme\b/i, "Acme"], [/^shaw['’]?s\b/i, "Shaw's"], [/^star market\b/i, "Star Market"], [/^tom thumb\b/i, "Tom Thumb"], [/^randalls\b/i, "Randalls"],
  [/^publix\b/i, "Publix"], [/^h[- .]?e[- .]?b\b/i, "H-E-B"], [/^wegmans\b/i, "Wegmans"], [/^meijer\b/i, "Meijer"], [/^hy[- ]?vee\b/i, "Hy-Vee"], [/^winco\b/i, "WinCo"], [/^shop ?rite\b/i, "ShopRite"], [/^market basket\b/i, "Market Basket"],
  [/^food lion\b/i, "Food Lion"], [/^stop ?(?:&|and|n) ?shop\b/i, "Stop & Shop"], [/^giant eagle\b/i, "Giant Eagle"], [/^(?:the )?giant(?: food| company)?(?: stores?)?$/i, "Giant"], [/^hannaford\b/i, "Hannaford"],
  [/^winn[- ]?dixie\b/i, "Winn-Dixie"], [/^harveys\b/i, "Harveys"], [/^ingles\b/i, "Ingles"], [/^lowes foods\b/i, "Lowes Foods"], [/^bi[- ]?lo\b/i, "BI-LO"], [/^piggly wiggly\b/i, "Piggly Wiggly"], [/^food city\b/i, "Food City"],
  [/^smart ?(?:&|and) ?final\b/i, "Smart & Final"], [/^stater bro(?:s|thers)\b/i, "Stater Bros."], [/^grocery outlet\b/i, "Grocery Outlet"], [/^raley['’]?s\b/i, "Raley's"], [/^save[- ]?a[- ]?lot\b/i, "Save A Lot"], [/^save ?mart\b/i, "Save Mart"], [/^el super\b/i, "El Super"],
  [/^price chopper\b/i, "Price Chopper"], [/^tops\b/i, "Tops"], [/^weis\b/i, "Weis"], [/^schnucks\b/i, "Schnucks"], [/^dierbergs\b/i, "Dierbergs"], [/^fareway\b/i, "Fareway"], [/^cub\b/i, "Cub"], [/^fiesta mart\b/i, "Fiesta Mart"], [/^brookshire['’]?s\b/i, "Brookshire's"], [/^united supermarkets?\b/i, "United Supermarkets"],
  [/^h ?mart\b/i, "H Mart"], [/^99 ranch\b/i, "99 Ranch"], [/^dollar general\b/i, "Dollar General"], [/^dollar tree\b/i, "Dollar Tree"], [/^family dollar\b/i, "Family Dollar"],
];
/** The chain, or null: a store of its own is no chain, and neither is a name that this list does not know. */
export function chainOf(storeName: string | null | undefined): string | null {
  const name = (storeName ?? "").trim().replace(/\s+/g, " ").replace(/^welcome to (?:the )?/i, "");
  return name ? krogerBanner(name)?.name ?? ROWS.find(([row]) => row.test(name))?.[1] ?? null : null;
}
