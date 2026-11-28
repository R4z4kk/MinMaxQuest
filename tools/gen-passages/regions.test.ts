import { describe, expect, it } from "vitest";
import { gridNav, plain } from "./gridNav";
import type { NavMap } from "./nav";
import { splitRegions } from "./regions";

const OPTIONS = { mergeRatio: 0.8, minRegionNodes: 0, chokeSpacing: 64 };

function columnOf(nav: NavMap, node: number): number {
  return nav.node(node).cell % nav.cells;
}

describe("splitRegions", () => {
  it("two basins joined by a narrow neck give 2 regions and 1 choke at the neck", () => {
    const nav = gridNav(
      [
        "###############",
        "#......#......#",
        "#......#......#",
        "#.............#",
        "#......#......#",
        "#......#......#",
        "###############",
      ],
      4,
    );
    const regions = splitRegions(nav, OPTIONS);
    expect(regions.regionCount).toBe(2);
    expect(regions.chokes).toHaveLength(1);
    const [choke] = regions.chokes;
    expect(columnOf(nav, choke.node)).toBe(7);
    expect(choke.pos).toEqual(nav.nodePos(choke.node));
    expect([choke.a, choke.b]).toEqual([0, 1]);
    for (let i = 0; i < nav.nodeCount; i++) {
      const column = columnOf(nav, i);
      if (column < 7) expect(regions.regionOf[i]).toBe(regions.regionOf[nav.nodeAt({ continent: 0, x: 6, y: 6 }) ?? -1]);
      if (column > 7) expect(regions.regionOf[i]).toBe(regions.regionOf[nav.nodeAt({ continent: 0, x: 54, y: 6 }) ?? -1]);
    }
  });

  it("a long open frontier gets a choke within half the spacing of every crossing, widest first", () => {
    const rows: string[] = [];
    for (let y = 0; y < 41; y++) {
      let row = "";
      for (let x = 0; x < 81; x++) row += x === 0 || y === 0 || x === 80 || y === 40 || (x === 40 && (y < 8 || y > 32)) ? "#" : ".";
      rows.push(row);
    }
    const nav = gridNav(rows, 4);
    const spacing = 32;
    const regions = splitRegions(nav, { ...OPTIONS, chokeSpacing: spacing });
    expect(regions.regionCount).toBe(2);
    expect(regions.chokes.length).toBeGreaterThanOrEqual(3);
    expect(regions.chokes[0]).toEqual(splitRegions(nav, { ...OPTIONS, chokeSpacing: 1000 }).chokes[0]);
    const near = (node: number): boolean => {
      const at = nav.nodePos(node);
      return regions.chokes.some((choke) => Math.hypot(choke.pos.x - at.x, choke.pos.y - at.y) <= spacing / 2);
    };
    let crossings = 0;
    for (let u = 0; u < nav.nodeCount; u++) {
      nav.forEachStep(u, (v) => {
        if (regions.regionOf[u] === regions.regionOf[v]) return;
        crossings++;
        expect(near(u) || near(v)).toBe(true);
      });
    }
    expect(crossings).toBeGreaterThan(20);
    for (const choke of regions.chokes) expect([choke.a, choke.b]).toEqual([0, 1]);
  });

  it("samples only crossings walkable both ways, else keeps the widest one-way crossing", () => {
    const rows: string[] = [];
    for (let y = 0; y < 41; y++) {
      let row = "";
      for (let x = 0; x < 81; x++) row += x === 0 || y === 0 || x === 80 || y === 40 || (x === 40 && (y < 8 || y > 32)) ? "#" : ".";
      rows.push(row);
    }
    const grid = gridNav(rows, 4);
    const rowOf = (node: number): number => Math.floor(grid.node(node).cell / grid.cells);
    const across = (from: number, to: number): boolean => (columnOf(grid, from) - 40) * (columnOf(grid, to) - 40) < 0 || columnOf(grid, from) === 40 || columnOf(grid, to) === 40;
    const oneWay = (blocked: (from: number, to: number) => boolean): NavMap => ({ ...grid, forEachStep: (i, visit) => grid.forEachStep(i, (to, yards) => (blocked(i, to) ? null : visit(to, yards))) });
    const twoWay = (nav: NavMap, node: number, regions: Int32Array): boolean => {
      let both = false;
      nav.forEachStep(node, (v) => {
        if (regions[v] === regions[node]) return;
        nav.forEachStep(v, (back) => {
          if (back === node) both = true;
        });
      });
      return both;
    };
    const half = oneWay((from, to) => across(from, to) && columnOf(grid, to) < columnOf(grid, from) && rowOf(from) < 20);
    const sampled = splitRegions(half, { ...OPTIONS, chokeSpacing: 32 });
    expect(sampled.regionCount).toBe(2);
    expect(sampled.chokes.length).toBeGreaterThanOrEqual(2);
    for (const choke of sampled.chokes) expect(twoWay(half, choke.node, sampled.regionOf)).toBe(true);
    const all = oneWay((from, to) => across(from, to) && columnOf(grid, to) < columnOf(grid, from));
    const fallback = splitRegions(all, { ...OPTIONS, chokeSpacing: 32 });
    expect(fallback.regionCount).toBe(2);
    expect(fallback.chokes).toHaveLength(1);
  });

  it("a plain with a rock gives 1 region", () => {
    const nav = gridNav(plain(15, 15, (x, y) => (x === 9 && y === 6 ? "#" : ".")), 4);
    const regions = splitRegions(nav, OPTIONS);
    expect(regions.regionCount).toBe(1);
    expect(regions.chokes).toEqual([]);
    expect([...regions.regionOf].every((region) => region === 0)).toBe(true);
  });

  it("a wall with no way through gives 2 regions and no choke", () => {
    const nav = gridNav(["###########", "#....#....#", "#....#....#", "#....#....#", "#....#....#", "###########"], 4);
    const regions = splitRegions(nav, OPTIONS);
    expect(regions.regionCount).toBe(2);
    expect(regions.chokes).toEqual([]);
  });

  it("a lake inside a plain stays 1 region", () => {
    const nav = gridNav(["###########", "#.........#", "#..~~~~~..#", "#..~~~~~..#", "#..~~~~~..#", "#..~~~~~..#", "#.........#", "###########"], 4);
    const regions = splitRegions(nav, OPTIONS);
    expect(regions.regionCount).toBe(1);
    expect(regions.chokes).toEqual([]);
  });

  it("regions smaller than minRegionNodes join their neighbour", () => {
    const nav = gridNav(["############", "#......#...#", "#......#...#", "#..........#", "#......#####", "#......#####", "############"], 4);
    const kept = splitRegions(nav, OPTIONS);
    expect(kept.regionCount).toBe(2);
    expect(kept.chokes).toHaveLength(1);
    const folded = splitRegions(nav, { ...OPTIONS, minRegionNodes: 20 });
    expect(folded.regionCount).toBe(1);
    expect(folded.chokes).toEqual([]);
    expect([...folded.regionOf].every((region) => region === 0)).toBe(true);
  });

  it("rejects bad options", () => {
    const nav = gridNav(["###", "#.#", "###"], 4);
    expect(() => splitRegions(nav, { ...OPTIONS, mergeRatio: Number.NaN })).toThrow(/mergeRatio/);
    expect(() => splitRegions(nav, { ...OPTIONS, minRegionNodes: -1 })).toThrow(/minRegionNodes/);
    expect(() => splitRegions(nav, { ...OPTIONS, chokeSpacing: 0 })).toThrow(/chokeSpacing/);
  });
});
