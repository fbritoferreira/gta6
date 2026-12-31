/**
 * The names on the Game base map: public/data/streets.json (streets and route numbers) and
 * public/data/neighbourhoods.json (neighbourhoods, towns and islands).
 *
 *   node scripts/build-map-names.ts
 *
 * From gtadb's gtageolib (CC BY 4.0, credit "gtadb.org and all contributors"), whose roads come as thousands of
 * short pieces in game metres. A name needs room along its street, so pieces of one street are joined end to
 * end, and a divided road, which has a line each way, keeps one. Only the names are drawn: the roads themselves
 * are in the map art.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { intersection, union } from "polyclip-ts";

const SOURCE = "https://raw.githubusercontent.com/rolux/gtageolib/main/data";
const STREETS = "public/data/streets.json";
const AREAS = "public/data/neighbourhoods.json";
/** gtageolib's kinds of area worth a name on the map; the rest are the state, counties and postcodes. */
const AREA_KINDS = ["locality", "administrative_area_level_3", "sublocality_level_1", "neighborhood"];
/** Ways that carry a street's name without being the street: parking lanes, paths, service roads. */
const NOT_STREETS = new Set([
  "alleyway",
  "bike_lane",
  "car_park",
  "restricted",
  "service",
  "train_track",
  "unnamed_13",
]);
const ROUTE = /^(I|US|SR|CR)[- ](\d+\w*)$/;
const TWIN_GAP = 1.2; // map units (32 m each): the lines of a divided road are closer than this
const SHORTEST = 1; // map units: shorter lines have no room for a name
const MAX_TURN = Math.PI / 3; // a sharper bend than this at a joint is a corner, not the same run

export type Point = [number, number];
type RouteSource = {
  classes: string[];
  names: string[];
  roads: { nodes: [number, number, ...number[]][]; ways: [number[], number, number, ...number[]][] };
};
type AreaSource = {
  fields: string[];
  strings: string[];
  nodes: Point[];
  pieces: { properties: (number | null)[]; polygons: number[][][] }[];
};

/** Game metres to map units (README, Coordinates). */
const toUnits = ([gx, gy]: readonly [number, number, ...number[]]): Point => [(gx + 16384) / 32, (16384 - gy) / 32];
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lengthOf = (line: Point[]) => line.slice(1).reduce((sum, p, i) => sum + distance(line[i], p), 0);
const longestFirst = (lines: Point[][]) => [...lines].sort((a, b) => lengthOf(b) - lengthOf(a));

/** How far the path a, b, c turns at b, in radians. */
function turn(a: Point, b: Point, c: Point) {
  const d = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
  return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
}

/** Joins pieces that meet end to end into runs, going the straightest way at each junction. */
export function joinPieces(pieces: Point[][]): Point[][] {
  const free = new Set(longestFirst(pieces.filter((p) => p.length > 1)));
  const grow = (line: Point[]): Point[] => {
    const [before, end] = [line[line.length - 2], line[line.length - 1]];
    const next = [...free]
      .flatMap((piece) => [piece, [...piece].reverse()].map((path) => ({ piece, path })))
      .filter(({ path }) => distance(path[0], end) < 1e-6)
      .map((option) => ({ ...option, turn: turn(before, end, option.path[1]) }))
      .sort((a, b) => a.turn - b.turn)[0];
    if (!next || next.turn > MAX_TURN) return line;
    free.delete(next.piece);
    return grow([...line, ...next.path.slice(1)]);
  };
  const lines: Point[][] = [];
  for (const piece of free) {
    free.delete(piece);
    lines.push(grow(grow(piece).reverse()).reverse());
  }
  return lines;
}

function distanceToLine(p: Point, line: Point[]) {
  return Math.min(
    ...line.slice(1).map((b, i) => {
      const a = line[i],
        [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const along = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1),
        t = Math.min(1, Math.max(0, along));
      return distance(p, [a[0] + t * dx, a[1] + t * dy]);
    }),
  );
}

/** The line with points added so none are further apart than `step`. */
const densify = (line: Point[], step: number): Point[] =>
  line.flatMap((b, i) => {
    if (!i) return [b];
    const a = line[i - 1],
      n = Math.ceil(distance(a, b) / step);
    return Array.from({ length: n }, (_, k): Point => {
      const t = (k + 1) / n;
      return t === 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    });
  });

/** Longest lines first, leaving out whatever runs within `gap` of one already kept. */
export function dropTwins(lines: Point[][], gap: number): Point[][] {
  const kept: Point[][] = [];
  for (const line of longestFirst(lines)) {
    const alone = (p: Point) => kept.every((k) => distanceToLine(p, k) > gap);
    if (line.every(alone) && densify(line, gap / 2).every(alone)) {
      kept.push(line);
      continue;
    }
    const runs: Point[][] = [[]];
    for (const p of densify(line, gap / 2)) {
      if (alone(p)) runs[runs.length - 1].push(p);
      else if (runs[runs.length - 1].length) runs.push([]);
    }
    kept.push(...runs.filter((run) => run.length > 1));
  }
  return kept;
}

/** Drops points that sit within `tolerance` of the line through their neighbours (Douglas-Peucker). */
function simplify(line: Point[], tolerance: number): Point[] {
  if (line.length < 3) return line;
  const ends: Point[] = [line[0], line[line.length - 1]];
  const off = line.map((p) => distanceToLine(p, ends)),
    far = off.indexOf(Math.max(...off));
  if (off[far] <= tolerance) return ends;
  return [...simplify(line.slice(0, far + 1), tolerance).slice(0, -1), ...simplify(line.slice(far), tolerance)];
}

/** A ring's area and centre. */
function centre(ring: Point[]) {
  const [a, mx, my] = ring.reduce(
    ([a, mx, my], p, i) => {
      const q = ring[(i + 1) % ring.length],
        cross = p[0] * q[1] - q[0] * p[1];
      return [a + cross, mx + (p[0] + q[0]) * cross, my + (p[1] + q[1]) * cross];
    },
    [0, 0, 0],
  );
  return { area: Math.abs(a / 2), x: mx / (3 * a), y: my / (3 * a) };
}
const largest = (shape: Point[][][]) => shape.map(([outer]) => centre(outer)).sort((a, b) => b.area - a.area)[0];

/**
 * Each named area once, with the side of a square as big, which decides how early its name shows. Outlines take
 * in the water around them, so the name goes on the area's largest piece of land, or in its middle if it has none.
 */
export function buildAreas({ fields, strings, nodes, pieces }: AreaSource, skip: Set<string>, land: Point[][][]) {
  const found = new Map<string, Point[][][]>();
  for (const kind of AREA_KINDS.map((k) => fields.indexOf(k)).filter((k) => k >= 0)) {
    // A name can be used at two levels (a town and its middle); the first, larger one is kept.
    const taken = new Set([...skip, ...found.keys()]);
    for (const { properties, polygons } of pieces) {
      const index = properties[kind];
      if (index === null || taken.has(strings[index])) continue;
      const outlines = polygons.map(([outer]) => [outer.map((n) => toUnits(nodes[n]))]);
      found.set(strings[index], [...(found.get(strings[index]) ?? []), ...outlines]);
    }
  }
  return [...found]
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([name, outlines]) => {
      const whole = union(outlines) as Point[][][];
      const { x, y } = largest(intersection(whole, land)) ?? largest(whole);
      const area = whole.reduce((sum, [outer]) => sum + centre(outer).area, 0);
      return { name, x: +x.toFixed(1), y: +y.toFixed(1), size: Math.round(Math.sqrt(area)) };
    });
}

export function buildStreets({ classes, names, roads }: RouteSource) {
  const pieces = new Map<string, Point[][]>();
  for (const [nodes, kind, name] of roads.ways) {
    if (!names[name] || NOT_STREETS.has(classes[kind])) continue;
    pieces.set(names[name], [...(pieces.get(names[name]) ?? []), nodes.map((n) => toUnits(roads.nodes[n]))]);
  }
  const round = ([x, y]: Point): Point => [+x.toFixed(2), +y.toFixed(2)];
  return [...pieces]
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .flatMap(([name, parts]) => {
      const route = ROUTE.exec(name);
      const lines = dropTwins(joinPieces(parts), TWIN_GAP).filter((l) => lengthOf(l) >= SHORTEST);
      if (!lines.length) return [];
      return [
        {
          type: "Feature" as const,
          properties: route ? { route: `${route[1]}-${route[2]}` } : { name },
          geometry: { type: "MultiLineString" as const, coordinates: lines.map((l) => simplify(l, 0.03).map(round)) },
        },
      ];
    });
}

async function download(file: string): Promise<unknown> {
  const response = await fetch(`${SOURCE}/${file}`);
  if (!response.ok) throw new Error(`${file}: ${response.status}`);
  return response.json();
}
/** One entry a line, so a change shows as that entry in a diff. */
const rows = (entries: unknown[]) => entries.map((e) => JSON.stringify(e)).join(",\n");

if (import.meta.main) {
  const districts = JSON.parse(readFileSync("public/data/labels.json", "utf8")) as { name: string }[];
  const streets = buildStreets((await download("routes.json")) as RouteSource);
  const land = JSON.parse(readFileSync("public/data/land.json", "utf8")) as Point[][][];
  const outlines = (await download("geocoding.json")) as AreaSource;
  const areas = buildAreas(outlines, new Set(districts.map((d) => d.name)), land);
  writeFileSync(STREETS, `{"type":"FeatureCollection","features":[\n${rows(streets)}\n]}\n`);
  writeFileSync(AREAS, `[\n${rows(areas)}\n]\n`);
  console.log(`${streets.length} streets and routes in ${STREETS}, ${areas.length} areas in ${AREAS}`);
}
