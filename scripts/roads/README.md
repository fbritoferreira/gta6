# Roads and railways

Every road and railway on the map is traced from Rockstar's printable Leonida map (the
"Leonida Map – Printable" download on rockstargames.com/VI/media, 5775 × 7900). Nothing comes from
the pre-release community map any more, so the roads are where the released game has them. The poster
itself is not in the repo.

1. `node scripts/roads/fit.ts <poster.jpg> scripts/roads/fit.json` finds where the poster sits on the
   map: a scale and an offset on each axis, searched by overlapping the poster's water with the water
   in our day tiles (about 94% agreement). `fit.json` is committed.
2. `node --max-old-space-size=8192 scripts/roads/trace.ts <poster.jpg> scripts/roads/fit.json <out>`
   (about a minute):
   - classifies every poster pixel against its palette;
   - takes out lettering, route shields, county names (their whole letter boxes), runways, the legend
     and the grid;
   - traces highways from the paper-white lanes on their own (the lanes of a carriageway merge into one
     line, and highways run on under the cream labels), and the other roads from what's left;
   - thins both to centre lines, walks them into a graph, prunes spurs, and joins the pieces that
     carry straight on through a junction into whole roads;
   - bridges gaps where a label cut a road (facing loose ends, or a straight walk through the masked
     area to the road on the far side);
   - gives each road a kind: `highway` (paper-white lanes), `main` (a long through road, or a short one
     drawn clearly wide), `street` (in a built-up area) or `minor`.

   It writes `roads.geojson` and `rails.geojson` for the tile renderer and `roads.json` and
   `rails.json` for `public/data/`. `DEBUG_CROP=left,top,width,height` also writes the masks for that
   poster crop to `<out>/debug.png` (red: traced, green: taken out, blue: road colour).

3. `node scripts/roads/overlay.ts <poster.jpg> scripts/roads/fit.json <out>/roads.geojson check.png
<left> <top> <width> <height>` draws the lines over a poster crop to check them by eye.

## Redrawing the tiles

```sh
node scripts/roads/ground.ts scripts/tiles/cls_z5_pbase.npy   # the ground, from public/data
cp <out>/roads.geojson scripts/tiles/roads_z5.geojson
cp <out>/rails.geojson scripts/tiles/rails_z5.geojson
cp <out>/roads.json <out>/rails.json public/data/
cd scripts/tiles && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
BASE=cls_z5_pbase.npy SIGMA=1.0 MAXZ=5 .venv/bin/python hdr6.py <tile list> out night,daylight
```

`<tile list>` is a folder `<z>/<z>,<y>,<x>.jpg` of empty files naming the tiles to draw (one per file
in `public/tiles/day/`); `hdr6.py` only reads the names. Copy `out/night` and `out/daylight` over
`public/tiles/night` and `public/tiles/day`. `node scripts/build-low-tiles.ts` then remakes the two
coarser levels in `public/tiles-low/` (on the MapLibre map).

Known limits: a road wholly hidden under a label is lost where no straight walk reaches the far side;
small highway ramps are merged into the main carriageways.
