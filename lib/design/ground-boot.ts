import { GROUNDS, LEGACY_GROUNDS } from "./grounds";
export const GROUND_DEVICE_KEY = "smc:device:ground";
export const GROUND_BOOT_SCRIPT = `(function(){try{var c=${JSON.stringify(
  Object.fromEntries(GROUNDS.map((g) => [g.id, g.base])),
)};var a=${JSON.stringify(LEGACY_GROUNDS)};var g=localStorage.getItem(${JSON.stringify(GROUND_DEVICE_KEY)});g=a[g]||g;if(g&&c[g]){document.documentElement.dataset.ground=g;var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",c[g]);}}catch(e){}})();`;
