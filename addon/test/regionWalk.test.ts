import { beforeEach, describe, expect, it } from "vitest";
import { CONSTANTS } from "../src/core/constants";
import { resetReports, setReportSink } from "../src/core/report";
import type { WorldPos } from "../src/core/geometry";
import type { RegionWalk, TargetField } from "../src/travel/passages";
import { checkPrecise, createRegionWalk, MAX_OWN_ROWS, MAX_SEARCH_CELLS, MAX_TARGET_CELLS, preciseFallbacks } from "../src/travel/regionWalk";
import { CELL, centre, fill, masks, passages, pos, precise, straight, SWIM, WALK_SCALE, walkOn, walkOnMasks } from "./helpers/preciseGrid";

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

  it("checkPrecise rejects dates that differ from the passages'", () => {
    const data = passages(fill(4, 4, 0));
    const raw = precise(data, OPEN);
    expect(() => checkPrecise({ ...raw, source: { ...raw.source, expiresOn: "2027-01-01" } }, data)).toThrow(/expiresOn/);
    expect(() => checkPrecise({ ...raw, source: { ...raw.source, verifiedOn: "2026-11-01" } }, data)).toThrow(/verifiedOn/);
  });

  it("checkPrecise rejects a grid whose rows or cols do not match the PASSAGES map", () => {
    const data = passages(fill(4, 4, 0));
    const raw = precise(data, OPEN);
    expect(() => checkPrecise({ ...raw, grids: [{ ...raw.grids[0], rows: raw.grids[0].rows.slice(1) }] }, data)).toThrow(/grid/);
    expect(() => checkPrecise({ ...raw, grids: [{ ...raw.grids[0], cols: 6 }] }, data)).toThrow(/grid/);
    expect(() => checkPrecise({ ...raw, grids: [] }, data)).toThrow(/grid/);
    expect(() => checkPrecise("nothing", data)).toThrow(/precise/);
  });

  it("an open cell of the region behind a full wall answers null", () => {
    const walk = walkOn(WALL.map((line) => line.substring(0, 4) + "#" + line.substring(5)), fill(4, 5, 0));
    const field = walk.from(centre(2, 0), 0);
    if (field == null) throw new Error("no field");
    const before = preciseFallbacks();
    expect(field.yardsTo(centre(2, 8))).toBeNull();
    expect(preciseFallbacks()).toBe(before + 1);
  });

  describe("past MAX_SEARCH_CELLS", () => {
    // Open square, region 0 but its last 32 yd column (region 1); the search starts in the corner cell (0, 0).
    const side = Math.ceil(Math.sqrt(2 * MAX_SEARCH_CELLS) / 2) * 2 + 2;
    const regions = fill(side / 2, side / 2, 0).map((line) => line.map((_, col) => (col === side / 2 - 1 ? 1 : 0)));
    const octile = (row: number, col: number): number => CELL * (Math.max(row, col) - Math.min(row, col) + Math.min(row, col) * Math.SQRT2);
    const settled: number[] = [];
    for (let row = 0; row < side; row++) for (let col = 0; col < side - 2; col++) settled.push(octile(row, col));
    settled.sort((a, b) => a - b);
    const frontier = settled[MAX_SEARCH_CELLS - 1];
    const fieldOf = () => {
      const field = walkOn(Array.from({ length: side }, () => ".".repeat(side)), regions).from(centre(0, 0), 0);
      if (field == null) throw new Error("no field");
      return field;
    };

    it("a search that reaches MAX_SEARCH_CELLS keeps its settled cells", () => {
      const before = preciseFallbacks();
      const field = fieldOf();
      expect(field.yardsTo(centre(0, 3))).toBeCloseTo(3 * CELL * WALK_SCALE, 9);
      expect(field.yardsTo(centre(2, 2))).toBeCloseTo(2 * CELL * Math.SQRT2 * WALK_SCALE, 9);
      expect(preciseFallbacks()).toBe(before);
      expect(reported).toEqual([]);
    });

    it("an unreached cell past the cap answers max(frontier x walkScale, straight x detourFactor)", () => {
      const field = fieldOf();
      const before = preciseFallbacks();
      let lowerBounds = 0;
      for (let row = 0; row < side; row++) {
        for (let col = 0; col < side - 2; col++) {
          const grid = octile(row, col);
          const far = Math.max(frontier * WALK_SCALE, straight(centre(0, 0), centre(row, col)) * CONSTANTS.detourFactor.value);
          const yards = field.yardsTo(centre(row, col));
          if (yards == null) throw new Error("no yards");
          // A cell tied with the frontier may be settled or not.
          if (Math.abs(grid - frontier) <= 1e-6) expect(Math.min(Math.abs(yards - grid * WALK_SCALE), Math.abs(yards - far))).toBeLessThan(1e-6);
          else expect(yards).toBeCloseTo(grid < frontier ? grid * WALK_SCALE : far, 6);
          if (grid > frontier + 1e-6) lowerBounds += 1;
        }
      }
      expect(lowerBounds).toBeGreaterThan(0);
      let last = 0;
      for (let col = 0; col < side - 2; col++) {
        const yards = field.yardsTo(centre(0, col));
        if (yards == null) throw new Error("no yards");
        expect(yards).toBeGreaterThanOrEqual(last);
        last = yards;
      }
      expect(preciseFallbacks()).toBe(before);
      expect(field.yardsTo(centre(0, side - 1))).toBeNull();
      expect(reported).toEqual([]);
    });

    it("a cell behind a wall past the cap answers the frontier", () => {
      // Col 2 closed but on the last row: (0, 3) and (1, 3) are 3 cells away in a straight line, far on the grid.
      const picture = Array.from({ length: side }, (_, row) => (row < side - 1 ? "..#" + ".".repeat(side - 3) : ".".repeat(side)));
      const field = walkOn(picture, regions).from(centre(0, 0), 0);
      if (field == null) throw new Error("no field");
      const near = field.yardsTo(centre(0, 3));
      if (near == null) throw new Error("no yards");
      expect(near).toBeGreaterThan(10 * CELL * WALK_SCALE);
      expect(field.yardsTo(centre(1, 3))).toBeCloseTo(near, 9);
    });

    it("pathTo past the cap answers null without a fallback", () => {
      const field = fieldOf();
      expect(field.pathTo(centre(0, 2))).toEqual([]);
      const before = preciseFallbacks();
      expect(field.pathTo(centre(side - 1, side - 3))).toBeNull();
      expect(preciseFallbacks()).toBe(before);
      expect(field.pathTo(centre(0, side - 1))).toBeNull();
      expect(preciseFallbacks()).toBe(before + 1);
      expect(reported).toEqual([]);
    });
  });

  it("checkPrecise rejects a chunk count that does not match the map", () => {
    const data = passages(fill(4, 5, 0));
    const raw = precise(data, WALL, 4);
    expect(checkPrecise(raw, data)).toBe(raw);
    expect(raw.grids[0].rows).toHaveLength(8 * 3);
    expect(() => checkPrecise({ ...raw, grids: [{ ...raw.grids[0], chunkCols: 64 }] }, data)).toThrow(/not aligned/);
    expect(() => checkPrecise({ ...raw, grids: [{ ...raw.grids[0], chunkCols: 0 }] }, data)).toThrow(/chunkCols/);
    expect(() => checkPrecise({ ...raw, grids: [{ ...raw.grids[0], chunkCols: 2.5 }] }, data)).toThrow(/chunkCols/);
  });

  it("a cell in the last, shorter chunk of a row decodes", () => {
    const data = passages(fill(4, 5, 0));
    const chunked = createRegionWalk(data, checkPrecise(precise(data, WALL, 4), data));
    const field = chunked.from(centre(2, 0), 0);
    expect(field?.yardsTo(centre(2, 9))).toBeCloseTo(walkOn(WALL, fill(4, 5, 0)).from(centre(2, 0), 0)?.yardsTo(centre(2, 9)) ?? Number.NaN, 9);
    expect(field?.pathTo(centre(2, 8))).toEqual([centre(4, 4)]);
    expect(chunked.sees(centre(7, 0), centre(5, 9))).toBe(true);
    expect(reported).toEqual([]);
  });

  it("a wrong-length chunk fails precise", () => {
    const data = passages(fill(4, 5, 0));
    const raw = precise(data, WALL, 4);
    const rows = raw.grids[0].rows.map((chunk, index) => (index === 2 * 3 + 2 ? "0*3" : chunk));
    const walk = createRegionWalk(data, { ...raw, grids: [{ ...raw.grids[0], rows }] });
    expect(walk.from(centre(2, 0), 0)).toBeNull();
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatch(/precise: grid chunk 8 .*3 cells, expected 2/);
  });

  it("an unreadable grid row reports and answers null", () => {
    const data = passages(fill(4, 4, 0));
    const raw = precise(data, OPEN);
    const walk = createRegionWalk(data, { ...raw, grids: [{ ...raw.grids[0], rows: raw.grids[0].rows.map(() => "7v") }] });
    expect(walk.from(centre(1, 1), 0)).toBeNull();
    expect(walk.sees(centre(1, 1), centre(1, 2))).toBe(false);
    expect(reported.length).toBe(1);
  });

  describe("target field", () => {
    const ALL = 1e9;
    // Two walls with gaps at opposite ends: the only shortest walk zigzags through four turns.
    const ZIGZAG = ["..........", "#########.", "..........", ".#########", "..........", "##########"];

    const grown = (walk: RegionWalk, target: WorldPos, region = 0): TargetField => {
      const field = walk.toward(target, region);
      if (field == null) throw new Error("no target field");
      expect(field.grow(ALL)).toBe(true);
      return field;
    };

    it("pathFrom equals the forward search's turns, and their reverse from the target", () => {
      const walk = walkOn(ZIGZAG, fill(3, 5, 0));
      const a = centre(0, 0);
      const b = centre(4, 9);
      const turns = grown(walk, b).pathFrom(a);
      expect(turns).toEqual([centre(0, 9), centre(2, 9), centre(2, 0), centre(4, 0)]);
      expect(turns).toEqual(walk.from(a, 0)?.pathTo(b));
      expect(turns).toEqual(walk.from(b, 0)?.pathTo(a)?.reverse());
      expect(grown(walkOn(WALL, fill(4, 5, 0)), centre(2, 8)).pathFrom(centre(2, 0))).toEqual([centre(4, 4)]);
      expect(reported).toEqual([]);
    });

    it("walks down a one-way drop but climbs back only by the ramp", () => {
      // Row 3 cannot step up to row 2, but on its ramp at col 7.
      const cells = masks(Array.from({ length: 6 }, () => "........")).map((line, row) =>
        line.map((mask, col) => (row !== 3 ? mask : [1, 6, 7].reduce((left, d) => (d === 1 && col === 7 ? left : left - (Math.floor(left / 2 ** d) % 2) * 2 ** d), mask))),
      );
      const walk = walkOnMasks(cells, fill(3, 4, 0));
      const top = centre(0, 0);
      const bottom = centre(5, 0);
      expect(grown(walk, bottom).pathFrom(top)).toEqual([]);
      const up = grown(walk, top).pathFrom(bottom);
      if (up == null) throw new Error("no path up");
      expect(up.length).toBeGreaterThan(0);
      expect(up.some((turn) => turn.y === centre(0, 7).y)).toBe(true);
      // Each leg is in directed grid sight: none climbs the drop.
      const legs = [bottom, ...up, top];
      for (let i = 1; i < legs.length; i++) expect(walk.sees(legs[i - 1], legs[i])).toBe(true);
      expect(walk.sees(bottom, top)).toBe(false);
    });

    it("grows resumably: one cell at a time reaches the same field as one big grow", () => {
      const walk = walkOn(WALL, fill(4, 5, 0));
      const target = centre(2, 8);
      const whole = grown(walk, target);
      const stepped = walk.toward(target, 0);
      if (stepped == null) throw new Error("no target field");
      let calls = 1;
      while (!stepped.grow(1)) calls += 1;
      const open = WALL.join("").split("").filter((char) => char !== "#").length;
      expect(calls).toBe(open);
      for (let row = 0; row < WALL.length; row++) {
        for (let col = 0; col < WALL[0].length; col++) expect(stepped.pathFrom(centre(row, col))).toEqual(whole.pathFrom(centre(row, col)));
      }
    });

    it("pathFrom is null until pos's cell is settled", () => {
      const walk = walkOn(WALL, fill(4, 5, 0));
      const field = walk.toward(centre(2, 8), 0);
      if (field == null) throw new Error("no target field");
      const before = preciseFallbacks();
      expect(field.pathFrom(centre(2, 8))).toBeNull();
      expect(field.grow(1)).toBe(false);
      expect(field.pathFrom(centre(2, 8))).toEqual([]);
      expect(field.pathFrom(centre(2, 0))).toBeNull();
      expect(field.grow(ALL)).toBe(true);
      expect(field.pathFrom(centre(2, 0))).toEqual([centre(4, 4)]);
      expect(preciseFallbacks()).toBe(before);
    });

    it("stops at MAX_TARGET_CELLS", () => {
      const side = Math.ceil(Math.sqrt(2 * MAX_TARGET_CELLS) / 2) * 2;
      const walk = walkOn(Array.from({ length: side }, () => ".".repeat(side)), fill(side / 2, side / 2, 0));
      const field = walk.toward(centre(0, 0), 0);
      if (field == null) throw new Error("no target field");
      expect(field.grow(MAX_TARGET_CELLS - 1)).toBe(false);
      expect(field.grow(ALL)).toBe(true);
      expect(field.grow(1)).toBe(true);
      expect(field.pathFrom(centre(3, 5))).toEqual([]);
      expect(field.pathFrom(centre(side - 1, side - 1))).toBeNull();
      expect(reported).toEqual([]);
    });

    it("never enters other regions and reaches a choke of other regions without crossing it", () => {
      const split = walkOn(OPEN, [[0, 0, 1, 1], [0, 0, 1, 1], [0, 0, 1, 1], [0, 0, 1, 1]], [[centre(3, 5).x, centre(3, 5).y, 0, 1]]);
      const field = grown(split, centre(3, 1));
      expect(field.pathFrom(centre(3, 3))).toEqual([]);
      expect(field.pathFrom(centre(3, 6))).toEqual([]);
      expect(field.pathFrom(centre(3, 7))).toBeNull();
      expect(field.pathFrom(centre(6, 5))).toBeNull();
      const walled = walkOn(["........", "###.####", "........", "........"], fill(2, 4, 0), [[centre(1, 3).x, centre(1, 3).y, 1, 2]]);
      const stopped = grown(walled, centre(0, 0));
      expect(stopped.pathFrom(centre(1, 3))).not.toBeNull();
      expect(stopped.pathFrom(centre(2, 0))).toBeNull();
    });

    it("reaches pos once its cell is settled, without counting a fallback", () => {
      const walk = walkOn(WALL, fill(4, 5, 0));
      const field = walk.toward(centre(2, 8), 0);
      if (field == null) throw new Error("no target field");
      const before = preciseFallbacks();
      expect(field.reaches(centre(2, 8))).toBe(false);
      field.grow(1);
      expect(field.reaches(centre(2, 8))).toBe(true);
      expect(field.reaches(centre(2, 0))).toBe(false);
      field.grow(ALL);
      expect(field.reaches(centre(2, 0))).toBe(true);
      expect(field.reaches(centre(1, 4))).toBe(false);
      expect(field.reaches(pos(40, 136, 1))).toBe(false);
      expect(preciseFallbacks()).toBe(before);
    });

    it("a field spanning more rows than it keeps decoded grows the same walk", () => {
      // A U of MAX_OWN_ROWS rows (one chunk and half a region row each): down col 2, across the last row, up col 0.
      const rows = MAX_OWN_ROWS;
      const picture = Array.from({ length: rows }, (_, row) => (row < rows - 1 ? ".#.#" : "...#"));
      const field = grown(walkOn(picture, fill(rows / 2, 2, 0)), centre(0, 0));
      expect(field.pathFrom(centre(0, 2))).toEqual([centre(rows - 1, 2), centre(rows - 1, 0)]);
      expect(reported).toEqual([]);
    });

    it("a closed target cell gives null and counts as a fallback", () => {
      const before = preciseFallbacks();
      expect(walkOn(WALL, fill(4, 5, 0)).toward(centre(1, 4), 0)).toBeNull();
      expect(walkOn(WALL, fill(4, 5, 0)).toward(pos(40, 136, 1), 0)).toBeNull();
      expect(preciseFallbacks()).toBe(before + 2);
      expect(reported).toEqual([]);
    });

    it("an unreadable grid row reports and gives no target field", () => {
      const data = passages(fill(4, 4, 0));
      const raw = precise(data, OPEN);
      const walk = createRegionWalk(data, { ...raw, grids: [{ ...raw.grids[0], rows: raw.grids[0].rows.map(() => "7v") }] });
      const field = walk.toward(centre(1, 1), 0);
      expect(field).toBeNull();
      expect(reported).toHaveLength(1);
    });
  });
});
