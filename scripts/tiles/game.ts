/**
 * The "Game" base map: the in-game map art in its own colours, from gtadb's published tiles (CC BY 4.0).
 *
 * The tiles stay on this computer, in offline/ (not in git, never in a build): the dev server serves them
 * (vite.config.ts), and the Game style only shows up when they are there. gtadb asks people to take them from
 * its repository rather than its site, so this makes a sparse clone; run it again to update.
 *
 *   node scripts/tiles/game.ts
 *
 * They are 256 px on the same grid as ours, levels 0 to 6. MapLibre draws nothing below a source's lowest level,
 * so level -1, for the most zoomed-out view, is made here from level 0.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import sharp from "sharp";
import { GAME_TILES_SOURCE, GAME_TILES_MADE } from "../site.ts";

const REPO = "https://github.com/rolux/gtadb.org.git";
const CLONE = "offline/gtadb";
const SIZE = 256;
const SEA = "#2f90b0";

const git = (...args: string[]) => execFileSync("git", args, { stdio: "inherit" });

if (existsSync(`${CLONE}/.git`)) {
  // Not a pull: a new one-commit fetch shares no history with the old one, so git would refuse to merge them.
  git("-C", CLONE, "fetch", "--depth", "1", "origin");
  git("-C", CLONE, "checkout", "--detach", "FETCH_HEAD");
} else {
  git("clone", "--depth", "1", "--filter=blob:none", "--sparse", "--no-checkout", REPO, CLONE);
  git("-C", CLONE, "sparse-checkout", "set", "--no-cone", "/maps/tiles/6/day/", "/readme.md");
  git("-C", CLONE, "checkout");
}

const level0 = readdirSync(`${GAME_TILES_SOURCE}/0`).map((name) => name.replace(".jpg", "").split(",").map(Number));
const parents = new Set(level0.map(([, y, x]) => `${y >> 1},${x >> 1}`));
mkdirSync(`${GAME_TILES_MADE}/-1`, { recursive: true });
for (const parent of parents) {
  const [ty, tx] = parent.split(",").map(Number);
  const parts = await Promise.all(
    level0
      .filter(([, y, x]) => y >> 1 === ty && x >> 1 === tx)
      .map(async ([, y, x]) => ({
        input: await sharp(`${GAME_TILES_SOURCE}/0/0,${y},${x}.jpg`)
          .resize(SIZE / 2, SIZE / 2)
          .toBuffer(),
        left: ((x & 1) * SIZE) / 2,
        top: ((y & 1) * SIZE) / 2,
      })),
  );
  await sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: SEA } })
    .composite(parts)
    .jpeg({ quality: 90 })
    .toFile(`${GAME_TILES_MADE}/-1/-1,${parent}.jpg`);
}
console.log(`Game tiles ready: ${parents.size} made for level -1`);
