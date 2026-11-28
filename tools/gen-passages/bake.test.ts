import { describe, expect, it } from "vitest";
import type { WorldPos } from "../../addon/src/core/geometry";
import { decodeRow, encodeRow } from "../../addon/src/travel/passageRows";
import { bakePassages } from "./bake";
import { gridNav, plain } from "./gridNav";
import type { NavMap } from "./nav";
import type { Regions } from "./regions";

const CELL = 8;

function at(x: number, y: number): WorldPos {
  return { continent: 0, x: (x + 0.5) * CELL, y: (y + 0.5) * CELL };
}

function nodeOf(nav: NavMap, x: number, y: number): number {
  const node = nav.nodeAt(at(x, y));
  if (node == null) throw new Error(`no node at ${x},${y}`);
  return node;
}

function regionsBy(nav: NavMap, regionAt: (x: number, y: number) => number, chokes: { x: number; y: number; a: number; b: number }[]): Regions {
  const regionOf = new Int32Array(nav.nodeCount);
  let regionCount = 0;
  for (let i = 0; i < nav.nodeCount; i++) {
    const { cell } = nav.node(i);
    regionOf[i] = regionAt(cell % nav.cells, Math.floor(cell / nav.cells));
    regionCount = Math.max(regionCount, regionOf[i] + 1);
  }
  return {
    regionOf,
    regionCount,
    chokes: chokes.map(({ x, y, a, b }) => ({ pos: at(x, y), node: nodeOf(nav, x, y), a, b })),
  };
}

describe("bakePassages", () => {
  it("measures walkScale as the median of Walks.lua yards over grid yards", () => {
    const nav = gridNav(plain(30, 3, () => "."), CELL);
    const regions = regionsBy(nav, () => 0, []);
    const walkPlaces = [at(1, 2), at(11, 2), at(21, 2)];
    const walks = [0, 1, 88, 88, 1, 2, 96, 96, 0, 2, 224, 224];
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces, walks, cellYards: 32 });
    expect(bake.walkScale).toBeCloseTo(1.2, 10);
    expect(bake.placeRegion).toEqual([0, 0, 0]);
  });

  it("throws listing every Walks.lua pair the passages do not connect", () => {
    const nav = gridNav(["###########", "#....#....#", "#....#....#", "#....#....#", "#....#....#", "###########"], CELL);
    const regions = regionsBy(nav, (x) => (x < 5 ? 0 : 1), []);
    const walkPlaces = [at(1, 1), at(2, 2), at(3, 3), at(7, 1), at(1, 4), at(8, 4)];
    const walks = [0, 1, 10, 10, 3, 5, 30, 30, 2, 3, 50, -1, 5, 4, -1, 60];
    expect(() => bakePassages({ maps: [{ nav, regions }], walkPlaces, walks, cellYards: 32 })).toThrow(
      /place 2 -> place 3[\s\S]*place 5 -> place 4/,
    );
  });

  it("throws listing the places with no walkable node within 16 yd", () => {
    const nav = gridNav(plain(10, 10, () => "."), CELL);
    const regions = regionsBy(nav, () => 0, []);
    const walkPlaces = [at(1, 1), { continent: 0, x: 500, y: 500 }, { continent: 0, x: -40, y: 20 }];
    expect(() => bakePassages({ maps: [{ nav, regions }], walkPlaces, walks: [], cellYards: 32 })).toThrow(/place 1 [\s\S]*place 2 /);
  });

  it("rows round-trip", () => {
    const rows = [[], [-1], [-1, -1, -1, 0, 0, 5, 5, 5, 5, -1, 1234, 1234, 7, -1], [...new Array<number>(1000).fill(-1), 3, ...new Array<number>(700).fill(42)]];
    for (const ids of rows) expect(decodeRow(encodeRow(ids))).toEqual(ids);
    expect(() => decodeRow("3*")).toThrow();
    expect(() => decodeRow("*3")).toThrow();
    expect(() => decodeRow("3,,4")).toThrow();
    expect(() => decodeRow("A")).toThrow();
    expect(() => encodeRow([1.5])).toThrow();
    expect(() => encodeRow([-2])).toThrow();
  });

  it("chokeEdges are real grid yards times walkScale, not straight lines", () => {
    const nav = gridNav(plain(21, 21, (x, y) => (y === 0 || x === 20 ? "." : "#")), CELL);
    const regionAt = (x: number, y: number): number => (x === 1 && y === 1 ? 0 : x === 21 && y === 21 ? 2 : 1);
    const regions = regionsBy(nav, regionAt, [
      { x: 2, y: 1, a: 0, b: 1 },
      { x: 21, y: 20, a: 1, b: 2 },
    ]);
    const walkPlaces = [at(5, 1), at(15, 1)];
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces, walks: [0, 1, 100, 100], cellYards: 32 });
    expect(bake.walkScale).toBeCloseTo(1.25, 10);
    const edges: number[][] = [];
    for (let i = 0; i < bake.chokeEdges.length; i += 3) edges.push(bake.chokeEdges.slice(i, i + 3));
    const edge = edges.find(([from, to]) => from === 0 && to === 1);
    if (edge == null) throw new Error("no edge from choke 0 to choke 1");
    const straight = Math.hypot(19, 19) * CELL;
    expect(edge[2]).toBeGreaterThanOrEqual(1.4 * straight);
    expect(Math.abs(edge[2] - 1.25 * (36 + Math.SQRT2) * CELL)).toBeLessThanOrEqual(0.5);
    expect(edges.find(([from, to]) => from === 1 && to === 0)?.[2]).toBe(edge[2]);
  });

  it("a choke blocked one way takes the yards of the other way", () => {
    const grid = gridNav(plain(21, 21, (x, y) => (y === 0 || x === 20 ? "." : "#")), CELL);
    const ys = (i: number): number => Math.floor(grid.node(i).cell / grid.cells);
    const nav: NavMap = { ...grid, forEachStep: (i, visit) => grid.forEachStep(i, (to, yards) => (ys(i) === 17 && ys(to) === 18 ? null : visit(to, yards))) };
    const regionAt = (x: number, y: number): number => (x === 1 && y === 1 ? 0 : x === 21 && y === 21 ? 2 : 1);
    const regions = regionsBy(nav, regionAt, [
      { x: 2, y: 1, a: 0, b: 1 },
      { x: 21, y: 20, a: 1, b: 2 },
    ]);
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces: [at(5, 1), at(15, 1)], walks: [0, 1, 80, 80], cellYards: 32 });
    const edges: number[][] = [];
    for (let i = 0; i < bake.chokeEdges.length; i += 3) edges.push(bake.chokeEdges.slice(i, i + 3));
    const back = edges.find(([from, to]) => from === 1 && to === 0);
    expect(back?.[2]).toBeCloseTo((36 + Math.SQRT2) * CELL, 0);
    expect(edges.find(([from, to]) => from === 0 && to === 1)?.[2]).toBe(back?.[2]);
    expect(bake.stats[0].mirrored).toBeGreaterThan(0);
  });

  it("gives each 32 yd cell the majority region of its ground nodes", () => {
    const nav = gridNav(plain(8, 4, () => "."), CELL);
    const regions = regionsBy(nav, (x, y) => (x <= 3 || (x === 4 && y <= 3) ? 0 : 1), []);
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces: [at(1, 1), at(2, 1)], walks: [0, 1, 8, 8], cellYards: 32 });
    const [map] = bake.maps;
    expect(map.cellYards).toBe(32);
    const cells = map.rows.map(decodeRow);
    expect(cells.every((row) => row.length === map.cols)).toBe(true);
    const regionAt = (pos: WorldPos): number => cells[Math.floor((pos.x - map.minX) / 32)][Math.floor((pos.y - map.minY) / 32)];
    expect(regionAt(at(2, 2))).toBe(0);
    expect(regionAt(at(6, 2))).toBe(1);
  });
});
