import { describe, expect, it } from "vitest";
import { gridNav, plain } from "./gridNav";
import type { NavMap } from "./nav";
import { splitRegions } from "./regions";

const OPTIONS = { mergeRatio: 0.8, minRegionNodes: 0 };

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
    const folded = splitRegions(nav, { mergeRatio: 0.8, minRegionNodes: 20 });
    expect(folded.regionCount).toBe(1);
    expect(folded.chokes).toEqual([]);
    expect([...folded.regionOf].every((region) => region === 0)).toBe(true);
  });

  it("rejects bad options", () => {
    const nav = gridNav(["###", "#.#", "###"], 4);
    expect(() => splitRegions(nav, { mergeRatio: Number.NaN, minRegionNodes: 0 })).toThrow(/mergeRatio/);
    expect(() => splitRegions(nav, { mergeRatio: 0.8, minRegionNodes: -1 })).toThrow(/minRegionNodes/);
  });
});
