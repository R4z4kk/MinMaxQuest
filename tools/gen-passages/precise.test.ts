import { describe, expect, it } from "vitest";
import type { WorldPos } from "../../addon/src/core/geometry";
import { decodeRow } from "../../addon/src/travel/passageRows";
import { STEP_COL, STEP_ROW } from "../../addon/src/travel/preciseCodec";
import { bakePassages, type BakeMap, type Baked } from "./bake";
import { gridNav, plain } from "./gridNav";
import type { NavMap } from "./nav";
import type { PreciseBaked } from "./precise";
import type { Regions } from "./regions";

const CELL = 8;
const STEP = 8;

function at(x: number, y: number, continent = 0): WorldPos {
  return { continent, x: (x + 0.5) * CELL, y: (y + 0.5) * CELL };
}

// Fine columns and rows 1..width / 1..height inside a blocked border.
function room(width: number, height: number, blocked: (x: number, y: number) => boolean): NavMap {
  return gridNav(plain(width, height, (x, y) => (blocked(x + 1, y + 1) ? "#" : ".")), CELL);
}

function oneWay(nav: NavMap, blocked: (from: number, to: number) => boolean): NavMap {
  return { ...nav, forEachStep: (i, visit) => nav.forEachStep(i, (to, yards) => (blocked(i, to) ? null : visit(to, yards))) };
}

function onMap(nav: NavMap, map: number): NavMap {
  return { ...nav, map, nodePos: (i) => ({ ...nav.nodePos(i), continent: map }) };
}

function xy(nav: NavMap, node: number): [number, number] {
  const { cell } = nav.node(node);
  return [cell % nav.cells, Math.floor(cell / nav.cells)];
}

function regionsBy(nav: NavMap, regionAt: (x: number, y: number) => number, chokes: { x: number; y: number; a: number; b: number }[]): Regions {
  const regionOf = new Int32Array(nav.nodeCount);
  let regionCount = 0;
  for (let i = 0; i < nav.nodeCount; i++) {
    regionOf[i] = regionAt(...xy(nav, i));
    regionCount = Math.max(regionCount, regionOf[i] + 1);
  }
  return {
    regionOf,
    regionCount,
    chokes: chokes.map(({ x, y, a, b }) => {
      const node = nav.nodeAt(at(x, y));
      if (node == null) throw new Error(`no node at ${x},${y}`);
      return { pos: nav.nodePos(node), node, a, b };
    }),
  };
}

// Two places 8 yd apart walked in 8 yd, so walkScale is 1.
function bakeBoth(maps: BakeMap[], places: [WorldPos, WorldPos] = [at(1, 1), at(2, 1)]): { light: Baked; precise: Baked } {
  const input = { maps, walkPlaces: places, walks: [0, 1, 8, 8], cellYards: 32, knownNoGridPath: [], pruneEdges: true };
  return { light: bakePassages({ ...input, precise: null }), precise: bakePassages({ ...input, precise: { excessStepYards: STEP } }) };
}

function bake(nav: NavMap, regions: Regions, places?: [WorldPos, WorldPos]): PreciseBaked {
  const { light, precise } = bakeBoth([{ nav, regions }], places);
  expect(light.precise).toBeNull();
  expect({ ...precise, precise: null }).toEqual(light);
  if (precise.precise == null) throw new Error("no precise bake");
  expect(precise.walkScale).toBe(1);
  return precise.precise;
}

function direction(row: number, col: number): number {
  const d = STEP_ROW.findIndex((r, k) => r === row && STEP_COL[k] === col);
  if (d < 0) throw new Error(`no direction ${row},${col}`);
  return d;
}

function cellOf(grid: PreciseBaked["grids"][number], pos: WorldPos): [number, number] {
  return [Math.floor((pos.x - grid.minX) / grid.cellYards), Math.floor((pos.y - grid.minY) / grid.cellYards)];
}

function maskAt(precise: PreciseBaked, pos: WorldPos): number {
  const grid = precise.grids[0];
  const [row, col] = cellOf(grid, pos);
  return decodeRow(grid.rows[row])[col];
}

function fieldAt(precise: PreciseBaked, field: string, region: number, pos: WorldPos): number {
  const grid = precise.grids[0];
  const box = precise.regionBoxes.findIndex((value, k) => k % 5 === 0 && value === region);
  if (box < 0) throw new Error(`no box for region ${region}`);
  const [row0, col0, rows, cols] = precise.regionBoxes.slice(box + 1, box + 5);
  const values = decodeRow(field);
  expect(values).toHaveLength(rows * cols);
  const [row, col] = cellOf(grid, pos);
  return values[(row - row0) * cols + (col - col0)];
}

// Region 0 is a pocket at x <= 2, 9 <= y <= 13 opening on region 1 through the choke at (2, 11).
const pocket = (x: number, y: number): number => (x <= 2 && y >= 9 && y <= 13 ? 0 : 1);
const pocketChoke = [{ x: 2, y: 11, a: 0, b: 1 }];

describe("bakePrecise", () => {
  it("excess goes around a rock", () => {
    const nav = room(21, 21, (x, y) => x >= 6 && x <= 9 && y >= 9 && y <= 13);
    const precise = bake(nav, regionsBy(nav, pocket, pocketChoke));
    const field = precise.chokeFields[1];
    // Both cells centre about 80 yd from the choke: (100, 100) behind the rock, (20, 172) beside it.
    expect(fieldAt(precise, field, 1, at(12, 11))).toBeGreaterThan(0);
    expect(fieldAt(precise, field, 1, at(2, 21))).toBe(0);
  });

  it("a one-fine-cell pass stays open at 16 yd", () => {
    // A two-fine-cell wall at x 5-6, the coarse row 2, with a one-cell gap at y 5.
    const nav = room(12, 9, (x, y) => (x === 5 || x === 6) && y !== 5);
    const precise = bake(nav, regionsBy(nav, () => 0, []));
    const down = 1 << direction(1, 0);
    const up = 1 << direction(-1, 0);
    expect(precise.grids[0].cellYards).toBe(16);
    expect(maskAt(precise, at(5, 1))).toBe(-1);
    expect(maskAt(precise, at(3, 1)) & down).toBe(0);
    expect(maskAt(precise, at(3, 5)) & down).toBe(down);
    expect(maskAt(precise, at(5, 5)) & (down | up)).toBe(down | up);
    expect(maskAt(precise, at(7, 5)) & up).toBe(up);
  });

  it("excess is 0 on open ground and > 0 behind a wall", () => {
    const nav = room(21, 21, (x, y) => x === 8 && y <= 14);
    const precise = bake(nav, regionsBy(nav, pocket, pocketChoke));
    const field = precise.chokeFields[1];
    for (const pos of [at(2, 1), at(2, 21), at(7, 16)]) expect(fieldAt(precise, field, 1, pos)).toBe(0);
    expect(fieldAt(precise, field, 1, at(12, 11))).toBeGreaterThan(0);
    expect(precise.chokeFields[0]).not.toBe("");
  });

  it("an unreachable cell is -1", () => {
    // A closed ring around the fine cells 9-10 x 9-10, the coarse cell (4, 4).
    const ring = (v: number): boolean => v === 8 || v === 11;
    const nav = room(12, 12, (x, y) => (ring(x) && y >= 8 && y <= 11) || (ring(y) && x >= 8 && x <= 11));
    const precise = bake(nav, regionsBy(nav, () => 0, []));
    expect(precise.chokeFields).toEqual([]);
    expect(precise.placeFields).toHaveLength(2);
    const field = precise.placeFields[0];
    expect(fieldAt(precise, field, 0, at(9, 9))).toBe(-1);
    expect(fieldAt(precise, field, 0, at(5, 5))).toBe(0);
    expect(maskAt(precise, at(9, 9))).toBeGreaterThanOrEqual(0);
  });

  it("forces a choke cell open towards its neighbours with ground", () => {
    // The choke node (5, 5) is alone in the coarse cell (2, 2) and has no step out.
    const grid = room(12, 12, (x, y) => (x === 5 || x === 6) && (y === 5 || y === 6) && !(x === 5 && y === 5));
    const nav = oneWay(grid, (from) => xy(grid, from)[0] === 5 && xy(grid, from)[1] === 5);
    const precise = bake(nav, regionsBy(nav, (x) => (x <= 5 ? 0 : 1), [{ x: 5, y: 5, a: 0, b: 1 }]));
    expect(maskAt(precise, at(5, 5))).toBe(255);
  });

  it("opens the neighbours of a choke cell into it when no fine step enters it", () => {
    // The choke node (5, 5) is alone in the coarse cell (2, 2) and no step enters it.
    const grid = room(12, 12, (x, y) => (x === 5 || x === 6) && (y === 5 || y === 6) && !(x === 5 && y === 5));
    const nav = oneWay(grid, (_, to) => xy(grid, to)[0] === 5 && xy(grid, to)[1] === 5);
    const precise = bake(nav, regionsBy(nav, (x) => (x <= 5 ? 0 : 1), [{ x: 5, y: 5, a: 0, b: 1 }]));
    const down = 1 << direction(1, 0);
    const up = 1 << direction(-1, 0);
    expect(maskAt(precise, at(3, 5)) & down).toBe(down);
    expect(maskAt(precise, at(7, 5)) & up).toBe(up);
    expect(precise.stats[0].unreachableChokes).toBe(0);
  });

  it("counts the choke cells no open cell of their region reaches", () => {
    // The choke node (5, 5) is the only node of region 1 and the coarse cells around (2, 2) have no ground.
    const nav = room(12, 12, (x, y) => x >= 3 && x <= 8 && y >= 3 && y <= 8 && !(x === 5 && y === 5));
    const precise = bake(nav, regionsBy(nav, (x, y) => (x === 5 && y === 5 ? 1 : 0), [{ x: 5, y: 5, a: 0, b: 1 }]));
    expect(maskAt(precise, at(5, 5))).toBe(0);
    expect(precise.stats[0].unreachableChokes).toBe(1);
  });

  it("counts the choke edges the 16 yd grid walks far shorter than the navmesh", () => {
    // No step crosses between rows 5 and 6 (inside the coarse column 2) left of x 15.
    const grid = room(16, 10, () => false);
    const nav = oneWay(grid, (from, to) => {
      const [[fx, fy], [, ty]] = [xy(grid, from), xy(grid, to)];
      return fx <= 14 && Math.min(fy, ty) === 5 && Math.max(fy, ty) === 6;
    });
    const regions = regionsBy(nav, (x, y) => (x === 1 && y <= 3 ? 0 : x === 1 && y >= 8 ? 2 : 1), [
      { x: 2, y: 2, a: 0, b: 1 },
      { x: 2, y: 9, a: 1, b: 2 },
    ]);
    const precise = bake(nav, regions, [at(3, 1), at(4, 1)]);
    expect(precise.stats[0].falseShortcuts).toBe(2);
    expect(precise.chokeFields).toHaveLength(4);
  });

  it("numbers regions and chokes across maps", () => {
    const nav = room(21, 21, (x, y) => x >= 6 && x <= 9 && y >= 9 && y <= 13);
    const other = onMap(nav, 1);
    const { precise } = bakeBoth([
      { nav, regions: regionsBy(nav, pocket, pocketChoke) },
      { nav: other, regions: regionsBy(other, pocket, pocketChoke) },
    ]);
    if (precise.precise == null) throw new Error("no precise bake");
    const { grids, regionBoxes, chokeFields, placeFields, stats } = precise.precise;
    expect(grids.map((g) => g.continent)).toEqual([0, 1]);
    expect(stats.map((s) => s.continent)).toEqual([0, 1]);
    expect(regionBoxes.filter((_, k) => k % 5 === 0)).toEqual([0, 1, 2, 3]);
    expect(chokeFields).toHaveLength(4);
    expect(chokeFields[3]).toBe(chokeFields[1]);
    expect(placeFields.every((field) => field !== "")).toBe(true);
  });
});
