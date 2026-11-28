import { describe, expect, it } from "vitest";
import type { NavMap } from "./nav";
import { splitRegions } from "./regions";

const OPTIONS = { mergeRatio: 0.8, minRegionNodes: 0 };

function gridNav(rows: string[], cellYards: number): NavMap {
  const width = rows[0].length;
  if (rows.some((row) => row.length !== width)) throw new Error("gridNav: rows of unequal length");
  const index = new Map<number, number>();
  const cells: number[] = [];
  const values: (1 | 2)[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < width; x++) {
      const char = row[x];
      if (char === "#") continue;
      if (char !== "." && char !== "~") throw new Error(`gridNav: bad cell "${char}"`);
      index.set(y * width + x, cells.length);
      cells.push(y * width + x);
      values.push(char === "~" ? 2 : 1);
    }
  });
  const at = (x: number, y: number): number | null => (x < 0 || y < 0 || x >= width || y >= rows.length ? null : (index.get(y * width + x) ?? null));
  const check = (i: number): void => {
    if (i < 0 || i >= cells.length) throw new Error(`gridNav: no node ${i}`);
  };
  return {
    map: 0,
    cx0: 0,
    cy0: 0,
    nx: 1,
    ny: 1,
    cells: width,
    nodeCount: cells.length,
    node(i) {
      check(i);
      return { cell: cells[i], layer: 0, value: values[i] };
    },
    nodePos(i) {
      check(i);
      return { continent: 0, x: ((cells[i] % width) + 0.5) * cellYards, y: (Math.floor(cells[i] / width) + 0.5) * cellYards };
    },
    nodeCluster(i) {
      check(i);
      return 0;
    },
    forEachStep(i, visit) {
      check(i);
      const x = cells[i] % width;
      const y = Math.floor(cells[i] / width);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const to = dx === 0 && dy === 0 ? null : at(x + dx, y + dy);
          if (to != null) visit(to, cellYards * Math.hypot(dx, dy));
        }
      }
    },
    nodeAt(pos) {
      return at(Math.floor(pos.x / cellYards), Math.floor(pos.y / cellYards));
    },
  };
}

function plain(width: number, height: number, cell: (x: number, y: number) => string): string[] {
  const rows = ["#".repeat(width + 2)];
  for (let y = 0; y < height; y++) rows.push(`#${Array.from({ length: width }, (_, x) => cell(x, y)).join("")}#`);
  rows.push("#".repeat(width + 2));
  return rows;
}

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
