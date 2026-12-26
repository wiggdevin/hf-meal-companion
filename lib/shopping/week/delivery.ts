import { krogerBanner } from "@/lib/shopping/kroger/banners";

/** Services that bring groceries. A link only opens the service: nothing is ordered here, and no cart is filled. */
export type DeliveryService = { id: string; name: string; url: string };
type Row = DeliveryService & { countries: readonly string[]; store?: RegExp };

const ROWS: readonly Row[] = [
  // A store's own delivery comes first when that store is the one picked.
  { id: "costco", name: "Costco Same-Day", url: "https://sameday.costco.com/", countries: ["US"], store: /^costco/i },
  { id: "walmart", name: "Walmart", url: "https://www.walmart.com/", countries: ["US"], store: /^walmart/i },
  { id: "target", name: "Target", url: "https://www.target.com/", countries: ["US"], store: /^(?:super ?)?target/i },
  { id: "amazon", name: "Amazon", url: "https://www.amazon.com/", countries: ["US"], store: /^(?:whole foods|amazon)/i },
  { id: "instacart", name: "Instacart", url: "https://www.instacart.com/", countries: ["US", "CA"] },
  { id: "ubereats", name: "Uber Eats", url: "https://www.ubereats.com/", countries: ["US", "CA", "GB", "IE", "AU", "NZ"] },
  { id: "doordash", name: "DoorDash", url: "https://www.doordash.com/", countries: ["US", "CA", "AU", "NZ"] },
];
export const DELIVERY_MAX = 4;

export function deliveryServices(country: string | null, storeName: string | null): DeliveryService[] {
  const here = ROWS.filter((r) => country !== null && r.countries.includes(country));
  // Kroger's stores have many names, and each has its own site.
  const kroger = country === "US" ? krogerBanner(storeName) : null;
  return [...(kroger ? [{ id: "kroger", name: kroger.name, url: `https://www.${kroger.site}/` }] : []),
    ...here.filter((r) => storeName !== null && r.store?.test(storeName.trim())), ...here.filter((r) => !r.store)]
    .slice(0, DELIVERY_MAX).map(({ id, name, url }) => ({ id, name, url }));
}
/** A route from where the phone is. Only the store's own place is in the link. */
export const directionsUrl = (store: { lat: number; lon: number }) =>
  `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${store.lat},${store.lon}`)}`;
