import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import solid from "@solidjs/vite-plugin";

import { GAME_TILES_MADE, GAME_TILES_SHARP, GAME_TILES_SOURCE, REPO_URL, SITE_URL } from "./scripts/site.ts";

// Credits link to the repo; link previews need the absolute site address, so index.html gets it as %SITE_URL%.

const siteUrl = (): Plugin => ({
  name: "site-url",
  transformIndexHtml: (html) => html.replaceAll("%SITE_URL%", SITE_URL),
});

/** Names in public/<dir>, with `ext` stripped; without `ext`, every entry as is. */
const list = (dir: string, ext = "") =>
  readdirSync(`public/${dir}`)
    .filter((f) => !f.startsWith(".") && f.endsWith(ext))
    .map((f) => (ext ? f.slice(0, -ext.length) : f))
    .sort();

// Everything in public/ is served as-is. assets.json is the index to it: one URL that lists
// every hosted file, so other sites and tools can find the data without reading this repo.
const assetIndex = (): Plugin => ({
  name: "asset-index",
  apply: "build",
  generateBundle() {
    const index = {
      name: "Open GTA 6 Map",
      source: REPO_URL,
      license: `CC BY 4.0, credit "Open GTA 6 Map" with a link to ${REPO_URL}. Lucide icons in icons/*.svg are ISC.`,
      note: "Paths are relative to this file. Map units: x = (gx + 16384) / 32, y = (16384 - gy) / 32.",
      data: Object.fromEntries(list("data", ".json").map((n) => [n, `data/${n}.json`])),
      tiles: {
        styles: list("tiles"),
        url: "tiles/{style}/{z}/{z},{y},{x}.webp",
        tileSize: 256,
        minZoom: 0,
        maxZoom: 5,
        crs: "Leaflet CRS.Simple, 1024 units square at zoom 0, latitude = -y",
      },
      pins: {
        url: "icons/pins/{type}.webp",
        types: JSON.parse(readFileSync("public/icons/pins/index.json", "utf8")) as string[],
      },
      icons: { url: "icons/{kind}.svg", kinds: list("icons", ".svg") },
      screenshots: list("screenshots").map((f) => `screenshots/${f}`),
      // Written after this by scripts/export-mobile.ts; docs/mobile.md explains them.
      mobile: {
        styles: list("tiles").map((s) => `mobile/style-${s}.json`),
        version: "mobile/version.json",
        geojson: "mobile/geojson/{kind}.geojson",
        pmtiles: list("tiles").map((s) => `${REPO_URL}/releases/download/tiles/leonida-${s}.pmtiles`),
      },
    };
    this.emitFile({ type: "asset", fileName: "assets.json", source: JSON.stringify(index, null, 2) + "\n" });
  },
});

// The Game base map's tiles stay on this computer (scripts/tiles/game.ts), so only the dev server has them, and
// only there does the app offer the style. Unit tests run without it, so they don't depend on who has the tiles.
const gameTilesKind = () =>
  existsSync(`${GAME_TILES_SHARP}/done`) ? "sharp" : existsSync(`${GAME_TILES_MADE}/-1`) ? "plain" : false;
const gameTiles = (): Plugin => ({
  name: "game-tiles",
  config: (_, { command }) => ({
    define: { __GAME_TILES__: JSON.stringify(command === "serve" && !process.env.VITEST && gameTilesKind()) },
  }),
  configureServer(server) {
    const sharp = gameTilesKind() === "sharp";
    server.middlewares.use((req, res, next) => {
      const tile = /^\/tiles-game\/((-?\d+)\/-?\d+,\d+,\d+)$/.exec(req.url ?? "");
      if (!tile) return next();
      const file = sharp
        ? `${GAME_TILES_SHARP}/${tile[1]}.webp`
        : `${Number(tile[2]) < 0 ? GAME_TILES_MADE : GAME_TILES_SOURCE}/${tile[1]}.jpg`;
      if (!existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": sharp ? "image/webp" : "image/jpeg", "Cache-Control": "no-cache" });
      createReadStream(file).pipe(res);
    });
  },
});

// base './' keeps every URL relative, so one build works at the Pages root and under pr-preview/pr-<n>/.
export default defineConfig({
  base: "./",
  define: { __REPO_URL__: JSON.stringify(REPO_URL) },
  plugins: [solid(), assetIndex(), siteUrl(), gameTiles()],
  build: { target: "es2022" },
  // Map tiles and Python packages by the ten thousand: watching them would stall the dev server.
  server: { watch: { ignored: ["**/offline/**", "**/scripts/tiles/.venv/**"] } },
  test: { include: ["src/**/*.test.ts", "scripts/**/*.test.ts"] },
});
