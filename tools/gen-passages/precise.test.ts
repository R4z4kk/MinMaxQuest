import { describe, expect, it } from "vitest";
import type { WorldPos } from "../../addon/src/core/geometry";
import { decodeRow } from "../../addon/src/travel/passageRows";
import { encodeChunks, STEP_COL, STEP_ROW, WATER_BIT } from "../../addon/src/travel/preciseCodec";
import { bakePassages, type BakeMap, type Baked } from "./bake";
import { gridNav, plain } from "./gridNav";
import type { NavMap } from "./nav";
import type { PreciseBaked } from "./precise";
import type { Regions } from "./regions";

const CELL = 8;

function at(x: number, y: number, continent = 0): WorldPos {
  return { continent, x: (x + 0.5) * CELL, y: (y + 0.5) * CELL };
}

// Fine columns and rows 1..width / 1..height inside a blocked border; 16 yd cells pair them as 1-2, 3-4, ...
function terrain(width: number, height: number, cell: (x: number, y: number) => string, swim = 1): NavMap {
  return gridNav(plain(width, height, (x, y) => cell(x + 1, y + 1)), CELL, swim);
}

function room(width: number, height: number, blocked: (x: number, y: number) => boolean): NavMap {
  return terrain(width, height, (x, y) => (blocked(x, y) ? "#" : "."));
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
  return { light: bakePassages({ ...input, precise: false }), precise: bakePassages({ ...input, precise: true }) };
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

function gridRow(grid: PreciseBaked["grids"][number], row: number): number[] {
  const count = Math.ceil(grid.cols / grid.chunkCols);
  return grid.rows.slice(row * count, (row + 1) * count).flatMap(decodeRow);
}

function maskAt(precise: PreciseBaked, pos: WorldPos): number {
  const grid = precise.grids[0];
  const [row, col] = cellOf(grid, pos);
  return gridRow(grid, row)[col];
}

// Region 0 is a pocket at x <= 2, 9 <= y <= 13 opening on region 1 through the choke at (2, 11).
const pocket = (x: number, y: number): number => (x <= 2 && y >= 9 && y <= 13 ? 0 : 1);
const pocketChoke = [{ x: 2, y: 11, a: 0, b: 1 }];

describe("bakePrecise", () => {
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

  it("keeps one walkable piece of a cell a fence splits", () => {
    // No step crosses between rows 5 and 6, both in the 16 yd cell column 5-6, left of x 15.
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
    const right = 1 << direction(0, 1);
    const left = 1 << direction(0, -1);
    expect([left, right]).toContain(maskAt(precise, at(7, 5)) & (left | right));
    expect(precise.stats[0].falseShortcuts).toBe(0);
  });

  it("steps out of a cell only where all of its kept piece can walk to", () => {
    // Steps go up from row 6 to row 5, both in the 16 yd cell column 5-6, but not down, left of x 15.
    const grid = room(16, 10, () => false);
    const nav = oneWay(grid, (from, to) => {
      const [[fx, fy], [, ty]] = [xy(grid, from), xy(grid, to)];
      return fx <= 14 && fy === 5 && ty === 6;
    });
    const regions = regionsBy(nav, (x, y) => (x === 1 && y <= 3 ? 0 : x === 1 && y >= 8 ? 2 : 1), [
      { x: 2, y: 2, a: 0, b: 1 },
      { x: 2, y: 9, a: 1, b: 2 },
    ]);
    const precise = bake(nav, regions, [at(3, 1), at(4, 1)]);
    const right = 1 << direction(0, 1);
    const left = 1 << direction(0, -1);
    expect(maskAt(precise, at(7, 5)) & (left | right)).toBe(left);
    expect(precise.stats[0].falseShortcuts).toBe(0);
  });

  it("leaves short edges their cell snapping", () => {
    // Chokes 24 yd apart on the navmesh sit in neighbouring cells, 16 yd apart on the grid.
    const nav = room(6, 8, () => false);
    const regions = regionsBy(nav, (x) => (x <= 1 ? 0 : x >= 4 ? 2 : 1), [
      { x: 1, y: 5, a: 0, b: 1 },
      { x: 4, y: 5, a: 1, b: 2 },
    ]);
    const precise = bake(nav, regions, [at(2, 1), at(3, 1)]);
    expect(precise.stats[0].falseShortcuts).toBe(0);
  });

  it("marks water cells and prices steps into them by swim", () => {
    // A lake over columns 4-21 down to row 11; the land detour runs along row 12.
    const nav = terrain(24, 12, (x, y) => (x >= 4 && x <= 21 && y <= 11 ? "~" : "."), 3);
    const regions = regionsBy(nav, (x, y) => (x === 1 && y <= 3 ? 0 : x === 24 && y <= 3 ? 2 : 1), [
      { x: 2, y: 2, a: 0, b: 1 },
      { x: 23, y: 2, a: 1, b: 2 },
    ]);
    const precise = bake(nav, regions);
    expect(precise.grids[0].swim).toBe(3);
    expect(maskAt(precise, at(11, 5)) & WATER_BIT).toBe(WATER_BIT);
    expect(maskAt(precise, at(11, 12)) & WATER_BIT).toBe(0);
    expect(precise.stats[0].falseShortcuts).toBe(0);
  });

  it("counts the shortcuts a forced choke cell opens across a wall", () => {
    // A wall over columns 5-6 down to row 14, but for the one-node pocket (5, 8) holding a choke.
    const nav = room(10, 16, (x, y) => (x === 5 || x === 6) && y <= 14 && !(x === 5 && y === 8));
    const regions = regionsBy(nav, (x, y) => (y === 1 && x <= 4 ? 0 : y === 1 && x >= 7 ? 2 : x === 5 && y === 8 ? 3 : 1), [
      { x: 2, y: 2, a: 0, b: 1 },
      { x: 8, y: 2, a: 1, b: 2 },
      { x: 5, y: 8, a: 1, b: 3 },
    ]);
    const precise = bake(nav, regions, [at(2, 3), at(3, 3)]);
    // Both ways between (2, 2) and (8, 2), and between (8, 2) and (5, 8): the navmesh goes round the wall.
    expect(precise.stats[0].falseShortcuts).toBe(4);
  });

  it("reads cell regions from the 32 yd region map", () => {
    // Region 0 is the column x 1 alone: every 32 yd cell holding it has more nodes of region 1.
    const nav = room(12, 12, () => false);
    const precise = bake(nav, regionsBy(nav, (x) => (x === 1 ? 0 : 1), [{ x: 1, y: 6, a: 0, b: 1 }]), [at(3, 1), at(4, 1)]);
    expect(precise.stats[0].unreachableChokes).toBe(1);
  });

  it("does not cross the cell of a choke of other regions", () => {
    // As above, but the wall pocket (5, 8)-(5, 9) holds a choke between regions 3 and 4 only.
    const nav = room(10, 16, (x, y) => (x === 5 || x === 6) && y <= 14 && !(x === 5 && (y === 8 || y === 9)));
    const regions = regionsBy(nav, (x, y) => (y === 1 && x <= 4 ? 0 : y === 1 && x >= 7 ? 2 : x === 5 && y === 8 ? 3 : x === 5 && y === 9 ? 4 : 1), [
      { x: 2, y: 2, a: 0, b: 1 },
      { x: 8, y: 2, a: 1, b: 2 },
      { x: 5, y: 8, a: 3, b: 4 },
    ]);
    const precise = bake(nav, regions, [at(2, 3), at(3, 3)]);
    expect(precise.stats[0].falseShortcuts).toBe(0);
  });

  it("counts the choke pairs the grid joins and the navmesh does not", () => {
    // The wall over columns 5-6 is whole: only the forced cell of the pocket choke (5, 8) joins its two sides.
    const nav = room(10, 16, (x, y) => (x === 5 || x === 6) && !(x === 5 && y === 8));
    const regions = regionsBy(nav, (x, y) => (y === 1 && x <= 4 ? 0 : y === 1 && x >= 7 ? 2 : x === 5 && y === 8 ? 3 : 1), [
      { x: 2, y: 2, a: 0, b: 1 },
      { x: 8, y: 2, a: 1, b: 2 },
      { x: 5, y: 8, a: 1, b: 3 },
    ]);
    const precise = bake(nav, regions, [at(2, 3), at(3, 3)]);
    // Both ways between (2, 2) and (8, 2), and between (8, 2) and (5, 8).
    expect(precise.stats[0].inventedEdges).toBe(4);
    expect(precise.stats[0].disconnectedEdges).toBe(0);
  });

  it("counts the choke edges the navmesh walks and the grid does not", () => {
    // Region 0 is the column x 1, walked from (1, 2) to (1, 11); its 32 yd cells all go to regions 1 and 2.
    const nav = room(12, 12, () => false);
    const regions = regionsBy(nav, (x, y) => (x === 1 ? 0 : y <= 6 ? 1 : 2), [
      { x: 1, y: 2, a: 0, b: 1 },
      { x: 1, y: 11, a: 0, b: 2 },
    ]);
    const precise = bake(nav, regions, [at(3, 1), at(4, 1)]);
    expect(precise.stats[0].disconnectedEdges).toBe(2);
  });

  it("reaches a choke cell through the cells around it", () => {
    // Region 0 holds the 32 yd cells of columns 1-4 and a thin arm on row 6 to the choke (8, 6), whose cell and
    // neighbours are region 1 on the 32 yd map.
    const nav = room(12, 12, () => false);
    const precise = bake(nav, regionsBy(nav, (x, y) => (x <= 4 || (x <= 7 && y === 6) ? 0 : 1), [{ x: 8, y: 6, a: 0, b: 1 }]), [at(10, 1), at(11, 1)]);
    expect(precise.stats[0].unreachableChokes).toBe(0);
  });

  it("keeps the water bit of a choke cell and of the neighbours it opens", () => {
    // Water from column 5; the choke (7, 6) is in the water and no step leaves the cell of columns 9-10, rows 5-6.
    const grid = terrain(12, 12, (x) => (x >= 5 ? "~" : "."), 3);
    const nav = oneWay(grid, (from) => {
      const [x, y] = xy(grid, from);
      return x >= 9 && x <= 10 && y >= 5 && y <= 6;
    });
    const precise = bake(nav, regionsBy(nav, (x) => (x <= 6 ? 0 : 1), [{ x: 7, y: 6, a: 0, b: 1 }]));
    expect(maskAt(precise, at(7, 6)) & WATER_BIT).toBe(WATER_BIT);
    expect(maskAt(precise, at(9, 5)) & WATER_BIT).toBe(WATER_BIT);
  });

  it("chunks round-trip to the same masks as one whole row", () => {
    const row = [-1, -1, 3, 3, 3, 259, 7, -1, -1, -1];
    for (const size of [1, 3, 4, 10, 64]) expect(encodeChunks(row, size).flatMap(decodeRow)).toEqual(row);
    expect(encodeChunks(row, 4)).toEqual(["-*2,3*2", "3,77,7,-", "-*2"]);
    const nav = room(9, 150, () => false);
    const grid = bake(nav, regionsBy(nav, () => 0, [])).grids[0];
    const count = Math.ceil(grid.cols / grid.chunkCols);
    expect(grid.chunkCols).toBe(64);
    expect(count).toBe(2);
    for (let r = 0; r < grid.rows.length / count; r++) {
      const masks = gridRow(grid, r);
      expect(masks).toHaveLength(grid.cols);
      expect(grid.rows.slice(r * count, (r + 1) * count)).toEqual(encodeChunks(masks, 64));
    }
    expect(maskAt({ grids: [grid], stats: [] }, at(5, 140))).toBeGreaterThan(0);
  });

  it("lists one grid per map", () => {
    const nav = room(21, 21, (x, y) => x >= 6 && x <= 9 && y >= 9 && y <= 13);
    const other = onMap(nav, 1);
    const { precise } = bakeBoth([
      { nav, regions: regionsBy(nav, pocket, pocketChoke) },
      { nav: other, regions: regionsBy(other, pocket, pocketChoke) },
    ]);
    if (precise.precise == null) throw new Error("no precise bake");
    const { grids, stats } = precise.precise;
    expect(grids.map((g) => g.continent)).toEqual([0, 1]);
    expect(stats.map((s) => s.continent)).toEqual([0, 1]);
    expect(grids[1].rows).toEqual(grids[0].rows);
  });
});
