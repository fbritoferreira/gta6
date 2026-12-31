/**
 * Where the site lives. CI sets GITHUB_REPOSITORY; locally we fall back to the expected name. This
 * repository is served at its own domain (dist/CNAME, written by export-pages.ts); a fork builds for
 * its own GitHub Pages address, unless SITE_URL says otherwise.
 */
const [owner, repo] = (process.env.GITHUB_REPOSITORY ?? "fbritoferreira/gta6").split("/");

export const REPO_URL = `https://github.com/${owner}/${repo}`;
export const SITE_URL =
  process.env.SITE_URL ??
  (`${owner}/${repo}` === "fbritoferreira/gta6"
    ? "https://gta6.fbritoferreira.com"
    : `https://${owner.toLowerCase()}.github.io/${repo}`);

// The Game base map's tiles (scripts/tiles/game.ts), kept out of git and out of every build.
/** Levels 0 to 6, as gtadb publishes them. */
export const GAME_TILES_SOURCE = "offline/gtadb/maps/tiles/6/day";
/** Level -1, made from those. */
export const GAME_TILES_MADE = "offline/tiles-game";
/** Levels -1 to 7, sharpened (scripts/tiles/game_sharp.py); its file "done" says they are all there. */
export const GAME_TILES_SHARP = "offline/tiles-game/sharp";
