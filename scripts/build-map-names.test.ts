import { describe, expect, it } from "vitest";
import { buildAreas, buildStreets, dropTwins, joinPieces, type Point } from "./build-map-names.ts";

describe("joinPieces", () => {
  it("joins pieces that meet end to end, whichever way each one runs", () => {
    const pieces: Point[][] = [
      [
        [0, 0],
        [1, 0],
      ],
      [
        [2, 0],
        [1, 0],
      ],
      [
        [2, 0],
        [3, 0],
      ],
    ];
    const lines = joinPieces(pieces);
    expect(lines).toHaveLength(1);
    expect(lines[0].map(([x]) => x).sort()).toEqual([0, 1, 2, 3]);
  });

  it("carries straight on at a junction and leaves the side road as its own line", () => {
    const lines = joinPieces([
      [
        [0, 0],
        [1, 0],
      ],
      [
        [1, 0],
        [1, 1],
      ],
      [
        [1, 0],
        [2, 0.1],
      ],
    ]);
    expect(lines).toHaveLength(2);
    expect(lines).toContainEqual([
      [0, 0],
      [1, 0],
      [2, 0.1],
    ]);
  });

  it("doesn't double back on itself or change its input", () => {
    const pieces: Point[][] = [
      [
        [0, 0],
        [5, 0],
      ],
      [
        [5, 0],
        [0, 0.2],
      ],
    ];
    const before = structuredClone(pieces);
    expect(joinPieces(pieces)).toHaveLength(2);
    expect(pieces).toEqual(before);
  });
});

describe("dropTwins", () => {
  const long: Point[] = [
    [0, 0],
    [20, 0],
  ];

  it("keeps one line of a divided road", () => {
    const twin: Point[] = [
      [1, 0.5],
      [9, 0.5],
    ];
    expect(dropTwins([twin, long], 1)).toEqual([long]);
  });

  it("keeps the part of a line that runs on alone", () => {
    const fork: Point[] = [
      [1, 0.5],
      [9, 0.5],
      [9, 6],
    ];
    const kept = dropTwins([fork, long], 1);
    expect(kept).toHaveLength(2);
    expect(kept[1].at(-1)).toEqual([9, 6]);
    expect(Math.min(...kept[1].map(([, y]) => y))).toBeGreaterThan(1);
  });
});

describe("buildAreas", () => {
  // Two 320 m squares side by side: game metres, x east, y north.
  const source = {
    fields: ["locality", "neighborhood", "postal_code"],
    strings: ["Vice City", "Downtown", "36604"],
    nodes: [
      [0, 0],
      [320, 0],
      [640, 0],
      [640, 320],
      [320, 320],
      [0, 320],
    ] as Point[],
    pieces: [
      { properties: [0, 1, 2], polygons: [[[0, 1, 4, 5]]] },
      { properties: [0, 1, null], polygons: [[[1, 2, 3, 4]]] },
    ],
  };

  const square = (x0: number, x1: number): Point[][] => [
    [
      [x0, 502],
      [x1, 502],
      [x1, 512],
      [x0, 512],
      [x0, 502],
    ],
  ];

  it("puts one name on the largest piece of land in all its pieces, with its size in map units", () => {
    const land = [square(512, 514), square(526, 532)]; // an islet to the west, the shore to the east
    expect(buildAreas(source, new Set(["Vice City"]), land)).toEqual([{ name: "Downtown", x: 529, y: 507, size: 14 }]);
  });

  it("puts the name in the middle where there is no land", () => {
    expect(buildAreas(source, new Set(["Vice City"]), [square(0, 10)])[0]).toMatchObject({ x: 522, y: 507 });
  });

  it("leaves out postcodes and the districts the map already names", () => {
    expect(buildAreas(source, new Set(["Vice City", "Downtown"]), [])).toEqual([]);
  });
});

describe("buildStreets", () => {
  const nodes: [number, number][] = [
    [0, 0],
    [320, 0],
    [0, 3200],
    [320, 3200],
    [330, 3200],
  ];
  const build = (ways: [number[], number, number][]) =>
    buildStreets({ classes: ["a", "car_park"], names: ["", "Ocean Dr", "I-97", "CR 62"], roads: { nodes, ways } });

  it("names streets and numbers routes, in map units", () => {
    const streets = build([
      [[0, 1], 0, 1],
      [[2, 3], 0, 2],
      [[2, 3], 0, 3],
    ]);
    expect(streets.map((s) => s.properties)).toEqual([{ route: "CR-62" }, { route: "I-97" }, { name: "Ocean Dr" }]);
    expect(streets[2].geometry.coordinates).toEqual([
      [
        [512, 512],
        [522, 512],
      ],
    ]);
  });

  it("leaves out unnamed roads, car parks and pieces too short for a name", () => {
    expect(
      build([
        [[0, 1], 0, 0],
        [[0, 1], 1, 1],
        [[3, 4], 0, 2],
      ]),
    ).toEqual([]);
  });
});
