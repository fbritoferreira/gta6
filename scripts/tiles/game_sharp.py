"""Sharper tiles for the Game base map, made from the ones scripts/tiles/game.ts downloads.

gtadb's tiles are small, compressed JPEGs that stop at level 6. This redraws level 6 at four times the size with
Real-ESRGAN's model for drawn art (BSD-3-Clause, github.com/xinntao/Real-ESRGAN), then builds every level from
that: levels -1 to 7, 512 px a tile, in offline/tiles-game/sharp/. Run it from the repo root, with PyTorch, NumPy
and Pillow in scripts/tiles/.venv and an NVIDIA card with about 6 GB free (about 25 minutes on an RTX 4070):

    scripts/tiles/.venv/Scripts/python scripts/tiles/game_sharp.py

It can be stopped and started again: finished tiles are kept. The dev server uses the tiles once all are there.
"""
import hashlib
import os
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image

SRC = Path("offline/gtadb/maps/tiles/6/day/6")
OUT = Path("offline/tiles-game/sharp")
DONE = OUT / "done"  # vite.config.ts looks for this file
WEIGHTS = Path("offline/weights/RealESRGAN_x4plus_anime_6B.pth")
WEIGHTS_URL = "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth"
WEIGHTS_SHA256 = "f872d837d3c90ed2e05227bed711af5671a6fd1c9f7d7e91c911a61f155e99da"
SEA = (47, 144, 176)
SRC_PX, OUT_PX = 256, 512
BLOCK = 2  # source tiles per side drawn at once
EDGE = 32  # source px of the neighbours drawn along with a block, so blocks meet without a seam
AHEAD = 16  # blocks read while the card is busy
DARKER = 0.35  # how far past the original's local range a line may go; the model alone turns them black
LIGHTER = 0.05


class Dense(nn.Module):
    def __init__(self, n=64, g=32):
        super().__init__()
        for i in range(5):
            setattr(self, f"conv{i + 1}", nn.Conv2d(n + i * g, g if i < 4 else n, 3, 1, 1))

    def forward(self, x):
        maps = [x]
        for i in range(4):
            maps.append(F.leaky_relu(getattr(self, f"conv{i + 1}")(torch.cat(maps, 1)), 0.2))
        return self.conv5(torch.cat(maps, 1)) * 0.2 + x


class Block(nn.Module):
    def __init__(self):
        super().__init__()
        self.rdb1, self.rdb2, self.rdb3 = Dense(), Dense(), Dense()

    def forward(self, x):
        return self.rdb3(self.rdb2(self.rdb1(x))) * 0.2 + x


class Net(nn.Module):
    """Real-ESRGAN's 4x generator; the layer names are the ones in its weights file."""

    def __init__(self, blocks=6):
        super().__init__()
        conv = lambda i, o: nn.Conv2d(i, o, 3, 1, 1)
        self.conv_first, self.conv_body = conv(3, 64), conv(64, 64)
        self.body = nn.Sequential(*[Block() for _ in range(blocks)])
        self.conv_up1, self.conv_up2, self.conv_hr, self.conv_last = conv(64, 64), conv(64, 64), conv(64, 64), conv(64, 3)

    def forward(self, x):
        act = lambda t: F.leaky_relu(t, 0.2)
        x = self.conv_first(x)
        x = x + self.conv_body(self.body(x))
        x = act(self.conv_up1(F.interpolate(x, scale_factor=2, mode="nearest")))
        x = act(self.conv_up2(F.interpolate(x, scale_factor=2, mode="nearest")))
        return self.conv_last(act(self.conv_hr(x)))


def load_net():
    if not WEIGHTS.exists():
        WEIGHTS.parent.mkdir(parents=True, exist_ok=True)
        urllib.request.urlretrieve(WEIGHTS_URL, WEIGHTS)
    if hashlib.sha256(WEIGHTS.read_bytes()).hexdigest() != WEIGHTS_SHA256:
        raise SystemExit(f"{WEIGHTS} isn't the expected file; delete it and run again")
    net = Net()
    net.load_state_dict(torch.load(WEIGHTS, map_location="cpu", weights_only=True)["params_ema"])
    return net.cuda().half().eval()


def sharpen(net, x):
    """x four times larger, held to its own colours: no slow drift, and no shade far from what was there."""
    grow = lambda t: F.interpolate(t, scale_factor=4, mode="bilinear", align_corners=False)
    out, x = net(x.half()).float(), x.float()
    drift = F.avg_pool2d(F.pad(x - F.avg_pool2d(out, 4), (8,) * 4, mode="replicate"), 17, 1)
    out = out + grow(drift)
    low, high = -F.max_pool2d(-x, 3, 1, 1), F.max_pool2d(x, 3, 1, 1)
    span = (high - low).amax(1, keepdim=True)
    return torch.minimum(torch.maximum(out, grow(low - DARKER * span)), grow(high + LIGHTER * span)).clamp(0, 1)


def name(level, y, x):
    return OUT / str(level) / f"{level},{y},{x}.webp"


def save(image, path):
    part = path.with_suffix(".part")
    image.save(part, "WEBP", quality=88, method=2)
    os.replace(part, path)  # a stopped run leaves no half-written tile


def source_block(y, x):
    """BLOCK x BLOCK source tiles from (y, x), with EDGE px of whatever surrounds them."""
    size = BLOCK * SRC_PX + 2 * EDGE
    block = Image.new("RGB", (size, size), SEA)
    for j in range(-1, BLOCK + 1):
        for i in range(-1, BLOCK + 1):
            path = SRC / f"6,{y + j},{x + i}.jpg"
            if path.exists():
                block.paste(Image.open(path), (EDGE + i * SRC_PX, EDGE + j * SRC_PX))
    return np.asarray(block)


def finest_levels(net, tiles, pool):
    """Levels 7 (four tiles for each source tile) and 6 (one)."""
    blocks = sorted({(y // BLOCK * BLOCK, x // BLOCK * BLOCK) for y, x in tiles})
    in_block = lambda y, x: [(y + j, x + i) for j in range(BLOCK) for i in range(BLOCK) if (y + j, x + i) in tiles]
    todo = [b for b in blocks if not all(name(6, *t).exists() for t in in_block(*b))]
    start, saving = time.time(), []
    # Read a few blocks ahead, not all of them: that would take several GB and hold up the first ones.
    reads = [pool.submit(source_block, *b) for b in todo[:AHEAD]]
    for n, (y, x) in enumerate(todo, 1):
        pixels = reads.pop(0).result()
        if n - 1 + AHEAD < len(todo):
            reads.append(pool.submit(source_block, *todo[n - 1 + AHEAD]))
        block = torch.from_numpy(pixels.copy()).cuda().permute(2, 0, 1)[None] / 255
        with torch.inference_mode():
            big = sharpen(net, block)[..., EDGE * 4 : -EDGE * 4, EDGE * 4 : -EDGE * 4]
            half = F.avg_pool2d(big, 2)
            to_image = lambda t: Image.fromarray((t[0] * 255).round().byte().permute(1, 2, 0).cpu().numpy())
            big, half = to_image(big), to_image(half)

        def write(y=y, x=x, big=big, half=half):
            crop = lambda im, j, i: im.crop((i * OUT_PX, j * OUT_PX, (i + 1) * OUT_PX, (j + 1) * OUT_PX))
            for ty, tx in in_block(y, x):
                for j in range(2):
                    for i in range(2):
                        save(crop(big, (ty - y) * 2 + j, (tx - x) * 2 + i), name(7, ty * 2 + j, tx * 2 + i))
                save(crop(half, ty - y, tx - x), name(6, ty, tx))  # last: this one marks the tile as finished

        saving.append(pool.submit(write))
        if len(saving) > 32:
            saving.pop(0).result()
        if n % 250 == 0:
            left = (time.time() - start) / n * (len(todo) - n)
            print(f"{n} of {len(todo)} blocks, about {left / 60:.0f} min left", flush=True)
    for s in saving:
        s.result()


def coarser_level(level, tiles, pool):
    """A level from the 2x2 tiles under each of its tiles. Returns the tiles it made."""
    parents = {(y >> 1, x >> 1) for y, x in tiles}

    def make(tile):
        y, x = tile
        sheet = Image.new("RGB", (2 * OUT_PX, 2 * OUT_PX), SEA)
        for j in range(2):
            for i in range(2):
                if (y * 2 + j, x * 2 + i) in tiles:
                    sheet.paste(Image.open(name(level + 1, y * 2 + j, x * 2 + i)), (i * OUT_PX, j * OUT_PX))
        save(sheet.resize((OUT_PX, OUT_PX), Image.LANCZOS), name(level, y, x))

    list(pool.map(make, parents))
    return parents


def main():
    tiles = {tuple(map(int, p.stem.split(",")[1:])) for p in SRC.glob("*.jpg")}
    if not tiles:
        raise SystemExit("No source tiles: run node scripts/tiles/game.ts first")
    for level in range(-1, 8):
        (OUT / str(level)).mkdir(parents=True, exist_ok=True)
    DONE.unlink(missing_ok=True)
    with ThreadPoolExecutor(8) as pool:
        finest_levels(load_net(), tiles, pool)
        for level in range(5, -2, -1):
            tiles = coarser_level(level, tiles, pool)
    DONE.touch()
    print("Sharp Game tiles ready; restart pnpm dev to use them")


if __name__ == "__main__":
    main()
