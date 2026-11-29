import { beforeEach, describe, expect, it } from "vitest";
import type { WorldPos } from "../src/core/geometry";
import { resetReports, setReportSink } from "../src/core/report";
import type { PassagesData } from "../src/data/generated/passages";
import { encodeRow } from "../src/travel/passageRows";
import { passagesStamp, STEP_COL, STEP_ROW, WATER_BIT } from "../src/travel/preciseCodec";
import type { PreciseData } from "../src/travel/preciseData";
import { checkPrecise, createRegionWalk, MAX_SEARCH_CELLS, preciseFallbacks } from "../src/travel/regionWalk";

const CELL = 16;
const WALK_SCALE = 1.1;
const SWIM = 3;
const pos = (x: number, y: number, continent = 0): WorldPos => ({ continent, x, y });
const centre = (row: number, col: number): WorldPos => pos((row + 0.5) * CELL, (col + 0.5) * CELL);
const straight = (a: WorldPos, b: WorldPos): number => Math.hypot(a.x - b.x, a.y - b.y);

// One char per 16 yd cell, rows along x: "#" closed, "." ground, "~" water. A step goes to an open neighbour; a
// diagonal also needs both orthogonal cells open.
function masks(picture: string[]): number[][] {
  const open = (row: number, col: number): boolean => row >= 0 && row < picture.length && col >= 0 && col < picture[0].length && picture[row][col] !== "#";
  return picture.map((line, row) =>
    [...line].map((char, col) => {
      if (char === "#") return -1;
      let mask = char === "~" ? WATER_BIT : 0;
      STEP_ROW.forEach((dRow, d) => {
        const dCol = STEP_COL[d];
        if (open(row + dRow, col + dCol) && open(row + dRow, col) && open(row, col + dCol)) mask += 2 ** d;
      });
      return mask;
    }),
  );
}

// regions: one id per 32 yd cell; chokes: [x, y, regionA, regionB] on continent 0.
function passages(regions: number[][], chokes: number[][] = []): PassagesData {
  return {
    source: {
      name: "Shortest Path Forever navmesh",
      commit: "test",
      walkScale: WALK_SCALE,
      mergeRatio: 0.8,
      minRegionNodes: 1000,
      chokeSpacing: 256,
      verifiedOn: "2026-11-29",
      expiresOn: "2026-12-29",
      walkPlacesHash: 0,
    },
    maps: [{ continent: 0, minX: 0, minY: 0, cellYards: CELL * 2, cols: regions[0].length, rows: regions.map(encodeRow) }],
    chokes: chokes.flatMap(([x, y, a, b]) => [0, x, y, a, b]),
    chokeEdges: [],
    placeRegion: [],
    placeChokes: [],
  };
}

function precise(data: PassagesData, picture: string[]): PreciseData {
  return {
    source: {
      name: "Shortest Path Forever navmesh",
      commit: "test",
      passagesStamp: passagesStamp(data),
      cellYards: CELL,
      verifiedOn: "2026-11-29",
      expiresOn: "2026-12-29",
    },
    grids: [{ continent: 0, minX: 0, minY: 0, cellYards: CELL, swim: SWIM, cols: picture[0].length, rows: masks(picture).map(encodeRow) }],
  };
}

function walkOn(picture: string[], regions: number[][], chokes: number[][] = []) {
  const data = passages(regions, chokes);
  return createRegionWalk(data, checkPrecise(precise(data, picture), data));
}

const fill = (rows: number, cols: number, region: number): number[][] => Array.from({ length: rows }, () => Array.from({ length: cols }, () => region));

// 8 x 10 cells, one region, a wall on col 4 down to row 3.
const WALL = ["....#.....", "....#.....", "....#.....", "....#.....", "..........", "..........", "..........", ".........."];
const OPEN = ["........", "........", "........", "........", "........", "........", "........", "........"];

let reported: string[] = [];
beforeEach(() => {
  reported = [];
  resetReports();
  setReportSink((line) => reported.push(line));
});

describe("region walk", () => {
  it("walks around a wall in one region", () => {
    const walk = walkOn(WALL, fill(4, 5, 0));
    const a = centre(2, 0);
    const b = centre(2, 8);
    const field = walk.from(a, 0);
    if (field == null) throw new Error("no field");
    const yards = field.yardsTo(b);
    if (yards == null) throw new Error("not reached");
    expect(yards).toBeGreaterThan(straight(a, b) * WALK_SCALE);
    expect(yards).toBeCloseTo(4 * CELL * (1 + Math.SQRT2) * WALK_SCALE, 6);
    expect(field.pathTo(b)).toEqual([centre(4, 4)]);
  });

  it("open ground equals the straight line within one cell", () => {
    const walk = walkOn(OPEN, fill(4, 4, 0));
    const a = pos(5, 9);
    const b = pos(101, 60);
    const field = walk.from(a, 0);
    const yards = field?.yardsTo(b);
    if (yards == null) throw new Error("not reached");
    expect(Math.abs(yards - straight(a, b) * WALK_SCALE)).toBeLessThanOrEqual(CELL * WALK_SCALE);
    expect(field?.pathTo(b)).toEqual([]);
    expect(field?.yardsTo(pos(9, 3))).toBeCloseTo(straight(a, pos(9, 3)) * WALK_SCALE, 9);
  });

  it("a water cell costs swim times its step", () => {
    const walk = walkOn(["....", "~~~~", "....", "...."], [[0, 0], [0, 0]]);
    expect(walk.from(centre(0, 0), 0)?.yardsTo(centre(2, 0))).toBeCloseTo((SWIM + 1) * CELL * WALK_SCALE, 9);
  });

  it("a closed origin cell gives null", () => {
    const before = preciseFallbacks();
    expect(walkOn(WALL, fill(4, 5, 0)).from(centre(1, 4), 0)).toBeNull();
    expect(preciseFallbacks()).toBe(before + 1);
    expect(reported).toEqual([]);
  });

  it("reaches a choke whose cell only touches the region through its neighbours", () => {
    // Region 0 on cols 0-3, region 1 on cols 4-7; the choke cell (3, 5) is a region 1 cell two cols from region 0.
    const walk = walkOn(OPEN, [[0, 0, 1, 1], [0, 0, 1, 1], [0, 0, 1, 1], [0, 0, 1, 1]], [[centre(3, 5).x, centre(3, 5).y, 0, 1]]);
    const field = walk.from(centre(3, 1), 0);
    if (field == null) throw new Error("no field");
    expect(field.yardsToChoke(0)).toBeCloseTo(4 * CELL * WALK_SCALE, 9);
    expect(field.yardsTo(centre(3, 6))).toBeCloseTo(5 * CELL * WALK_SCALE, 9);
    expect(field.yardsTo(centre(3, 7))).toBeNull();
    expect(field.yardsTo(centre(6, 5))).toBeNull();
  });

  it("reaches the cell of a choke of other regions but does not cross it", () => {
    const walk = walkOn(["........", "###.####", "........", "........"], fill(2, 4, 0), [[centre(1, 3).x, centre(1, 3).y, 1, 2]]);
    const field = walk.from(centre(0, 0), 0);
    if (field == null) throw new Error("no field");
    expect(field.yardsToChoke(0)).not.toBeNull();
    expect(field.yardsTo(centre(2, 0))).toBeNull();
    expect(walk.from(centre(0, 3), 1)?.yardsTo(centre(2, 3))).toBeCloseTo(2 * CELL * WALK_SCALE, 9);
  });

  it("sees is false through a wall and true on open ground", () => {
    const walk = walkOn(WALL, fill(4, 5, 0));
    expect(walk.sees(centre(2, 0), centre(2, 8))).toBe(false);
    expect(walk.sees(centre(2, 0), centre(4, 4))).toBe(true);
    expect(walk.sees(centre(7, 0), centre(5, 9))).toBe(true);
    expect(walk.sees(centre(2, 0), centre(1, 4))).toBe(false);
    expect(walk.sees(centre(2, 0), pos(40, 136, 1))).toBe(false);
  });

  it("checkPrecise rejects a stamp mismatch", () => {
    const data = passages(fill(4, 4, 0));
    const raw = precise(data, OPEN);
    expect(checkPrecise(raw, data)).toBe(raw);
    expect(() => checkPrecise({ ...raw, source: { ...raw.source, passagesStamp: "old" } }, data)).toThrow(/stamp/);
  });

  it("checkPrecise rejects a grid whose rows or cols do not match the PASSAGES map", () => {
    const data = passages(fill(4, 4, 0));
    const raw = precise(data, OPEN);
    expect(() => checkPrecise({ ...raw, grids: [{ ...raw.grids[0], rows: raw.grids[0].rows.slice(1) }] }, data)).toThrow(/grid/);
    expect(() => checkPrecise({ ...raw, grids: [{ ...raw.grids[0], cols: 6 }] }, data)).toThrow(/grid/);
    expect(() => checkPrecise({ ...raw, grids: [] }, data)).toThrow(/grid/);
    expect(() => checkPrecise("nothing", data)).toThrow(/precise/);
  });

  it("stops past MAX_SEARCH_CELLS, reports once, answers null", () => {
    const side = Math.ceil(Math.sqrt(MAX_SEARCH_CELLS) / 2) * 2 + 2;
    const walk = walkOn(Array.from({ length: side }, () => ".".repeat(side)), fill(side / 2, side / 2, 0));
    const before = preciseFallbacks();
    expect(walk.from(centre(side / 2, side / 2), 0)).toBeNull();
    expect(walk.from(centre(1, 1), 0)).toBeNull();
    expect(reported.length).toBe(1);
    expect(reported[0]).toContain(String(MAX_SEARCH_CELLS));
    expect(preciseFallbacks()).toBe(before + 2);
  });

  it("an unreadable grid row reports and answers null", () => {
    const data = passages(fill(4, 4, 0));
    const raw = precise(data, OPEN);
    const walk = createRegionWalk(data, { ...raw, grids: [{ ...raw.grids[0], rows: raw.grids[0].rows.map(() => "7v") }] });
    expect(walk.from(centre(1, 1), 0)).toBeNull();
    expect(walk.sees(centre(1, 1), centre(1, 2))).toBe(false);
    expect(reported.length).toBe(1);
  });
});
