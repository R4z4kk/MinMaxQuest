import { describe, expect, it } from "vitest";
import type { WorldPos } from "../../addon/src/core/geometry";
import { decodeRow, encodeRow } from "../../addon/src/travel/passageRows";
import { bakePassages, chokeDistances, pruneDominatedEdges } from "./bake";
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

function rowOf(nav: NavMap, node: number): number {
  return Math.floor(nav.node(node).cell / nav.cells);
}

function columnOf(nav: NavMap, node: number): number {
  return nav.node(node).cell % nav.cells;
}

function oneWay(nav: NavMap, blocked: (from: number, to: number) => boolean): NavMap {
  return { ...nav, forEachStep: (i, visit) => nav.forEachStep(i, (to, yards) => (blocked(i, to) ? null : visit(to, yards))) };
}

describe("bakePassages", () => {
  it("measures walkScale as the median of Walks.lua yards over grid yards", () => {
    const nav = gridNav(plain(30, 3, () => "."), CELL);
    const regions = regionsBy(nav, () => 0, []);
    const walkPlaces = [at(1, 2), at(11, 2), at(21, 2)];
    const walks = [0, 1, 88, 88, 1, 2, 96, 96, 0, 2, 224, 224];
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces, walks, cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false });
    expect(bake.walkScale).toBeCloseTo(1.2, 10);
    expect(bake.placeRegion).toEqual([0, 0, 0]);
  });

  it("throws listing every Walks.lua pair the passages do not connect", () => {
    const nav = gridNav(["###########", "#....#....#", "#....#....#", "#....#....#", "#....#....#", "###########"], CELL);
    const regions = regionsBy(nav, (x) => (x < 5 ? 0 : 1), []);
    const walkPlaces = [at(1, 1), at(2, 2), at(3, 3), at(7, 1), at(1, 4), at(8, 4)];
    const walks = [0, 1, 10, 10, 3, 5, 30, 30, 2, 3, 50, -1, 5, 4, -1, 60];
    expect(() => bakePassages({ maps: [{ nav, regions }], walkPlaces, walks, cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false })).toThrow(
      /place 2 -> place 3[\s\S]*place 5 -> place 4/,
    );
  });

  it("throws listing the places with no walkable node within 16 yd", () => {
    const nav = gridNav(plain(10, 10, () => "."), CELL);
    const regions = regionsBy(nav, () => 0, []);
    const walkPlaces = [at(1, 1), { continent: 0, x: 500, y: 500 }, { continent: 0, x: -40, y: 20 }];
    expect(() => bakePassages({ maps: [{ nav, regions }], walkPlaces, walks: [], cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false })).toThrow(/place 1 [\s\S]*place 2 /);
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
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces, walks: [0, 1, 100, 100], cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false });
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

  it("a choke blocked one way stays one way", () => {
    const grid = gridNav(plain(21, 21, (x, y) => (y === 0 || x === 20 ? "." : "#")), CELL);
    const nav = oneWay(grid, (from, to) => rowOf(grid, from) === 17 && rowOf(grid, to) === 18);
    const regionAt = (x: number, y: number): number => (x === 1 && y === 1 ? 0 : x === 21 && y === 21 ? 2 : 1);
    const regions = regionsBy(nav, regionAt, [
      { x: 2, y: 1, a: 0, b: 1 },
      { x: 21, y: 20, a: 1, b: 2 },
    ]);
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces: [at(5, 1), at(15, 1)], walks: [0, 1, 80, 80], cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false });
    const edges: number[][] = [];
    for (let i = 0; i < bake.chokeEdges.length; i += 3) edges.push(bake.chokeEdges.slice(i, i + 3));
    expect(edges.find(([from, to]) => from === 1 && to === 0)?.[2]).toBeCloseTo((36 + Math.SQRT2) * CELL, 0);
    expect(edges.find(([from, to]) => from === 0 && to === 1)).toBeUndefined();
  });

  it("gives the other way's yards only to the one-way gaps a walked Walks.lua route needs", () => {
    const grid = gridNav(plain(11, 5, () => "."), CELL);
    const nav = oneWay(grid, (from, to) => {
      const [fx, fy, tx, ty] = [columnOf(grid, from), rowOf(grid, from), columnOf(grid, to), rowOf(grid, to)];
      return (fx === 9 && tx === 8 && ty <= 3) || (fy === 4 && ty === 3 && tx >= 6 && tx <= 8);
    });
    const regions = regionsBy(nav, (x) => (x <= 5 ? 0 : 1), [{ x: 6, y: 1, a: 0, b: 1 }]);
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces: [at(2, 3), at(10, 5)], walks: [0, 1, 80, 80], cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false });
    expect(bake.mirroredEdges).toEqual([]);
    expect(bake.mirroredSides).toHaveLength(1);
    expect(bake.mirroredSides[0]).toMatch(/^place 1 to choke 0/);
    expect(bake.placeChokes.slice(4, 8)).toEqual([1, 0, bake.placeChokes[7], bake.placeChokes[7]]);
  });

  it("throws when a place cannot reach the chokes of its region", () => {
    const grid = gridNav(plain(11, 1, () => "."), CELL);
    const nav = oneWay(grid, (from, to) => columnOf(grid, from) === 7 && columnOf(grid, to) === 8);
    const regions = regionsBy(nav, (x) => (x <= 4 ? 0 : 1), [{ x: 5, y: 1, a: 0, b: 1 }]);
    expect(() =>
      bakePassages({ maps: [{ nav, regions }], walkPlaces: [at(2, 1), at(10, 1)], walks: [0, 1, 64, 64], cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false }),
    ).toThrow(/do not connect[\s\S]*place 0 -> place 1/);
  });

  it("throws on a Walks.lua walk with no navmesh path unless its destination is listed, and on a stale listing", () => {
    const grid = gridNav(plain(11, 1, () => "."), CELL);
    const nav = oneWay(grid, (from, to) => columnOf(grid, from) === 6 && columnOf(grid, to) === 5);
    const regions = regionsBy(nav, () => 0, []);
    const walkPlaces = [at(2, 1), at(10, 1)];
    const bake = (known: { continent: number; x: number; y: number; reason: string }[]) =>
      bakePassages({ maps: [{ nav, regions }], walkPlaces, walks: [0, 1, 64, 64], cellYards: 32, knownNoGridPath: known, pruneEdges: true, precise: false });
    expect(() => bake([])).toThrow(/no navmesh path[\s\S]*place 1 -> place 0/);
    const listed = bake([{ ...walkPlaces[0], reason: "test tower" }]);
    expect(listed.noGridPath.join("\n")).toMatch(/place 1 -> place 0.*test tower/);
    expect(listed.walkScale).toBeCloseTo(1, 10);
    expect(() => bake([{ ...walkPlaces[0], reason: "test tower" }, { ...walkPlaces[1], reason: "stale" }])).toThrow(/stale/);
  });

  it("gives each 32 yd cell the majority region of its ground nodes", () => {
    const nav = gridNav(plain(8, 4, () => "."), CELL);
    const regions = regionsBy(nav, (x, y) => (x <= 3 || (x === 4 && y <= 3) ? 0 : 1), []);
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces: [at(1, 1), at(2, 1)], walks: [0, 1, 8, 8], cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false });
    const [map] = bake.maps;
    expect(map.cellYards).toBe(32);
    const cells = map.rows.map(decodeRow);
    expect(cells.every((row) => row.length === map.cols)).toBe(true);
    const regionAt = (pos: WorldPos): number => cells[Math.floor((pos.x - map.minX) / 32)][Math.floor((pos.y - map.minY) / 32)];
    expect(regionAt(at(2, 2))).toBe(0);
    expect(regionAt(at(6, 2))).toBe(1);
  });

  it("gives a mixed cell the core region of its landmass over a one-way pocket's majority", () => {
    // Regions along x: 0 (1-4) | 1 (5-8) | 2 (9-13) | 3 (14-16). Inside 2 no step goes from x 11 to 12, so the pocket 3
    // can be left, not entered. The 32 yd cell over x 13-16 has 4 ground nodes of region 2 and 12 of region 3.
    const grid = gridNav(plain(16, 4, () => "."), CELL);
    const nav = oneWay(grid, (from, to) => columnOf(grid, from) === 11 && columnOf(grid, to) === 12);
    const regions = regionsBy(nav, (x) => (x <= 4 ? 0 : x <= 8 ? 1 : x <= 13 ? 2 : 3), [
      { x: 5, y: 2, a: 0, b: 1 },
      { x: 9, y: 2, a: 1, b: 2 },
      { x: 14, y: 2, a: 2, b: 3 },
    ]);
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces: [at(1, 1), at(2, 1)], walks: [0, 1, 8, 8], cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false });
    const edges: number[][] = [];
    for (let i = 0; i < bake.chokeEdges.length; i += 3) edges.push(bake.chokeEdges.slice(i, i + 2));
    expect(edges).toContainEqual([2, 1]);
    expect(edges).not.toContainEqual([1, 2]);
    expect(bake.maps[0].rows.map(decodeRow)).toEqual([[0], [1], [2], [2]]);
  });

  it("keeps the shorter yards of the two regions two chokes of the same pair both border", () => {
    // Regions 0 (x <= 5) | 1; both chokes join 0 and 1. Region 0 walks straight down, region 1 around a wall at row 6.
    const nav = gridNav(plain(11, 11, (x, y) => (y === 5 && x >= 5 && x <= 9 ? "#" : ".")), CELL);
    const regions = regionsBy(nav, (x) => (x <= 5 ? 0 : 1), [
      { x: 5, y: 1, a: 0, b: 1 },
      { x: 5, y: 11, a: 0, b: 1 },
    ]);
    const bake = bakePassages({ maps: [{ nav, regions }], walkPlaces: [at(2, 1), at(2, 3)], walks: [0, 1, 16, 16], cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false });
    expect(bake.walkScale).toBeCloseTo(1, 10);
    const yards = (from: number, to: number): number | null => {
      for (let i = 0; i < bake.chokeEdges.length; i += 3) if (bake.chokeEdges[i] === from && bake.chokeEdges[i + 1] === to) return bake.chokeEdges[i + 2];
      return null;
    };
    expect(yards(0, 1)).toBeLessThanOrEqual(10 * CELL);
    expect(yards(1, 0)).toBeLessThanOrEqual(10 * CELL);
  });
});

describe("pruneDominatedEdges", () => {
  // Chokes 0..3 border region 7; 4 shares only region 8 with choke 3.
  const chokes = [0, 0, 0, 7, 1, 0, 10, 0, 7, 2, 0, 20, 0, 7, 3, 0, 30, 0, 7, 8, 0, 40, 0, 8, 9];

  it("drops an edge another choke of its region matches or beats, keeps the rest", () => {
    const edges = [0, 1, 10, 1, 2, 10, 0, 2, 20, 0, 3, 31, 2, 3, 10, 3, 0, 30, 3, 4, 10, 4, 3, 10];
    const pruned = pruneDominatedEdges(chokes, edges);
    expect(pruned.removed).toBe(2);
    expect(pruned.edges).toEqual([0, 1, 10, 1, 2, 10, 2, 3, 10, 3, 0, 30, 3, 4, 10, 4, 3, 10]);
    expect(chokeDistances(chokes, pruned.edges)).toEqual(chokeDistances(chokes, edges));
  });

  it("never drops both edges of a zero-yard pair", () => {
    const edges = [0, 1, 0, 1, 0, 0, 0, 2, 5, 1, 2, 5];
    const pruned = pruneDominatedEdges(chokes, edges);
    expect(chokeDistances(chokes, pruned.edges)).toEqual(chokeDistances(chokes, edges));
  });

  it("leaves every shortest walk over the chokes unchanged on a random graph", () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const count = 40;
    const many: number[] = [];
    for (let c = 0; c < count; c++) many.push(0, random() * 500, random() * 500, Math.floor(random() * 4), 4 + Math.floor(random() * 4));
    const edges: number[] = [];
    for (let a = 0; a < count; a++) {
      for (let c = 0; c < count; c++) {
        const shared = [many[a * 5 + 3], many[a * 5 + 4]].some((region) => region === many[c * 5 + 3] || region === many[c * 5 + 4]);
        if (a === c || !shared || random() < 0.3) continue;
        const straight = Math.hypot(many[a * 5 + 1] - many[c * 5 + 1], many[a * 5 + 2] - many[c * 5 + 2]);
        edges.push(a, c, Math.round(straight * (1 + random() * 0.5)));
      }
    }
    const pruned = pruneDominatedEdges(many, edges);
    expect(pruned.removed).toBeGreaterThan(0);
    expect(chokeDistances(many, pruned.edges)).toEqual(chokeDistances(many, edges));
  });
});
