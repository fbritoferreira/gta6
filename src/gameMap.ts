// The Game base map: the in-game map art in its own colours, with names drawn on top so they stay sharp at every
// zoom. Offered only where its tiles are (url.ts, STYLES). Nothing in here knows about pins or filters.
import type { LayerSpecification, SourceSpecification } from "maplibre-gl";
import type * as GeoJSON from "geojson";
import { toMapZoom } from "./coords";
import { SHARP_GAME_TILES } from "./url";

type XY = [number, number];
type Names = { streets: GeoJSON.FeatureCollection; areas: GeoJSON.FeatureCollection };

/** The art's own open-sea colour, so the sea carries on past its last tile with no edge. */
const SEA = "#2f90b0";
/** The map units the art covers. */
const ART = { minX: 136, minY: 136, maxX: 672, maxY: 828 };
const TEXT = "#ffffff";
const OUTLINE = "#1b2733";
/** MapLibre reads the weight from the first name and falls back to the second for the family. */
const FONT = ["Archivo Bold", "Archivo"];
const CREDIT =
  'Map art © Rockstar Games | <a href="https://gtadb.org" target="_blank" rel="noopener">gtadb.org and all contributors</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, adapted';

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** Street and neighbourhood names, moved from map units to MapLibre's coordinates. */
export async function loadNames(lngLat: (x: number, y: number) => XY): Promise<Names> {
  const load = async <T>(file: string): Promise<T | undefined> => {
    try {
      const r = await fetch(file);
      return r.ok ? ((await r.json()) as T) : undefined;
    } catch {
      return undefined; // the map works without names
    }
  };
  const [streets, areas] = await Promise.all([
    load<GeoJSON.FeatureCollection<GeoJSON.MultiLineString>>("data/streets.json"),
    load<{ name: string; x: number; y: number; size: number }[]>("data/neighbourhoods.json"),
  ]);
  return {
    streets: streets
      ? {
          ...streets,
          features: streets.features.map((f) => ({
            ...f,
            geometry: {
              ...f.geometry,
              coordinates: f.geometry.coordinates.map((l) => l.map(([x, y]) => lngLat(x, y))),
            },
          })),
        }
      : EMPTY,
    areas: {
      type: "FeatureCollection",
      features: (areas ?? []).map(({ name, x, y, size }) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: lngLat(x, y) },
        properties: { name, size },
      })),
    },
  };
}

export const gameSources = (
  tiles: string,
  siteCredit: string,
  names: Names,
  lngLat: (x: number, y: number) => XY,
): Record<string, SourceSpecification> => ({
  game: {
    type: "raster",
    tiles: [tiles],
    // Drawn at half their pixel size: between whole zooms MapLibre stretches a tile up to 1.4 times, which would
    // blur it on any screen, and dense screens have pixels to spare.
    tileSize: SHARP_GAME_TILES ? 256 : 128,
    minzoom: 4, // folder level -1 (coords.ts)
    maxzoom: SHARP_GAME_TILES ? 12 : 11, // folder level 7 or 6; MapLibre stretches it past that
    bounds: [...lngLat(ART.minX, ART.maxY), ...lngLat(ART.maxX, ART.minY)],
    attribution: `${siteCredit} | ${CREDIT}`,
  },
  streets: { type: "geojson", data: names.streets },
  neighbourhoods: { type: "geojson", data: names.areas },
});

type GameLayer = Extract<LayerSpecification, { type: "background" | "raster" | "symbol" }>;
/** Bottom to top. Where names compete for room, MapLibre places the top layer's first. */
export const GAME_LAYERS: GameLayer[] = [
  { id: "game-sea", type: "background", paint: { "background-color": SEA } },
  { id: "game", type: "raster", source: "game" },
  {
    id: "street-names",
    type: "symbol",
    source: "streets",
    filter: ["has", "name"],
    minzoom: toMapZoom(4),
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 350,
      "text-field": ["get", "name"],
      "text-font": FONT,
      "text-size": ["interpolate", ["linear"], ["zoom"], toMapZoom(4), 11, toMapZoom(7), 15],
      "text-max-angle": 30,
      "text-padding": 6,
    },
    paint: { "text-color": TEXT, "text-halo-color": OUTLINE, "text-halo-width": 1.5 },
  },
  {
    id: "route-shields",
    type: "symbol",
    source: "streets",
    filter: ["has", "route"],
    minzoom: toMapZoom(1.5),
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 420,
      "icon-image": ["concat", "shield|", ["get", "route"]],
      "icon-rotation-alignment": "viewport",
      "icon-padding": 12,
    },
  },
  {
    id: "neighbourhood-names",
    type: "symbol",
    source: "neighbourhoods",
    // Large areas first, smaller ones as there is room for them.
    filter: [
      ">=",
      ["get", "size"],
      ["step", ["zoom"], 999, toMapZoom(1), 50, toMapZoom(2), 30, toMapZoom(3), 16, toMapZoom(4), 0],
    ],
    layout: {
      "text-field": ["get", "name"],
      "text-font": FONT,
      "text-size": ["interpolate", ["linear"], ["zoom"], toMapZoom(1), 11, toMapZoom(5), 15],
      "text-max-width": 7,
      "text-padding": 8,
      "symbol-sort-key": ["-", 0, ["get", "size"]],
    },
    paint: { "text-color": TEXT, "text-halo-color": OUTLINE, "text-halo-width": 1.75 },
  },
];

const SHIELD_H = 22;
/** Fill, border and text of each kind of route sign. */
const SHIELDS: Record<string, { fill: string; edge: string; text: string }> = {
  I: { fill: "#2f5fa8", edge: "#ffffff", text: "#ffffff" },
  US: { fill: "#ffffff", edge: "#1b1b1b", text: "#1b1b1b" },
  SR: { fill: "#ffffff", edge: "#1b1b1b", text: "#1b1b1b" },
  CR: { fill: "#2c4f8f", edge: "#f2c94c", text: "#f2c94c" },
};

/** CSS pixel size of a route's sign ("I-97"): wider for longer numbers. */
export const shieldSize = (route: string) => ({ w: 14 + 6 * (route.length - route.indexOf("-")), h: SHIELD_H });

/** A route sign: a shield for interstates and US routes, an oval for state routes, a box for county roads. */
export function drawShield(x: CanvasRenderingContext2D, route: string) {
  const { w, h } = shieldSize(route);
  const [kind, number] = route.split("-");
  const { fill, edge, text } = SHIELDS[kind] ?? SHIELDS.SR;
  x.beginPath();
  if (kind === "SR") x.ellipse(w / 2, h / 2, w / 2 - 1.5, h / 2 - 1.5, 0, 0, Math.PI * 2);
  else if (kind === "CR") x.roundRect(1.5, 1.5, w - 3, h - 3, 3);
  else {
    x.moveTo(3, 2);
    x.quadraticCurveTo(w / 2, 5, w - 3, 2);
    x.quadraticCurveTo(w, h * 0.62, w / 2, h - 1.5);
    x.quadraticCurveTo(0, h * 0.62, 3, 2);
  }
  x.closePath();
  x.fillStyle = fill;
  x.fill();
  x.lineWidth = 1.5;
  x.strokeStyle = edge;
  x.stroke();
  x.fillStyle = text;
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.font = "700 10px Archivo, system-ui, sans-serif";
  x.fillText(number, w / 2, h / 2);
}
