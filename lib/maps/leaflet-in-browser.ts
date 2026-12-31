/**
 * Takes the place of leaflet in the browser build (next.config.ts): the parts of the same version that the store map
 * draws with, and nothing for popups, tooltips, lines or shapes. To use one of those, add it here from leaflet/src.
 */
import "leaflet/src/map/index.js"; // Adds the ways to move the map: drag, pinch, keys, double tap.
import "leaflet/src/control/Control.Zoom.js"; // Adds the zoom buttons.
import { toLatLngBounds } from "leaflet/src/geo/LatLngBounds.js";
import { divIcon } from "leaflet/src/layer/marker/DivIcon.js";
import { marker } from "leaflet/src/layer/marker/Marker.js";
import { tileLayer } from "leaflet/src/layer/tile/TileLayer.js";
import { createMap } from "leaflet/src/map/Map.js";

const parts = { map: createMap, tileLayer, marker, divIcon, latLngBounds: toLatLngBounds };
export default parts;
