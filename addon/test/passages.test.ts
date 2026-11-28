import { describe, expect, it } from "vitest";
import { CONSTANTS } from "../src/core/constants";
import type { WorldPos } from "../src/core/geometry";
import type { PassagesData } from "../src/data/generated/passages";
import { createPassages, passageRuns } from "../src/travel/passages";

const pos = (x: number, y: number, continent = 0): WorldPos => ({ continent, x, y });
const walk = (a: WorldPos, b: WorldPos): number => Math.hypot(a.x - b.x, a.y - b.y) * CONSTANTS.detourFactor.value;

// 4 rows along x, 12 cols along y, 10 yd cells: A (0) | B (1) | C (2), and D (3) under A with no choke.
const AB = pos(20, 40);
const BC = pos(20, 80);
const AB_TO_BC = 50;
const PLACES = [pos(15, 15), pos(15, 105), pos(35, 5), pos(5, 5)];

function data(partial: Partial<PassagesData> = {}): PassagesData {
  return {
    source: {
      name: "Shortest Path Forever navmesh",
      commit: "test",
      walkScale: 1,
      mergeRatio: 0.8,
      minRegionNodes: 1000,
      verifiedOn: "2026-11-28",
      expiresOn: "2026-12-28",
    },
    maps: [{ continent: 0, minX: 0, minY: 0, cellYards: 10, cols: 12, rows: ["-,0*3,1*4,2*4", "0*4,1*4,2*4", "0*4,1*4,2*4", "3*4,1*4,2*4"] }],
    chokes: [0, AB.x, AB.y, 0, 1, 0, BC.x, BC.y, 1, 2],
    chokeEdges: [0, 1, AB_TO_BC, 1, 0, AB_TO_BC],
    placeRegion: [0, 2, 3, -1],
    placeChokes: [0, 0, 40, 45, 1, 1, 33, -1],
    ...partial,
  };
}

describe("passages", () => {
  it("same region walks straight times 1.25", () => {
    const p = pos(14, 8);
    const q = pos(25, 35);
    const field = createPassages(data(), PLACES).fromPoint(p);
    expect(field?.yardsTo(q)).toBeCloseTo(walk(p, q), 9);
    expect(field?.via(q)).toEqual([]);
  });

  it("crosses both chokes from A to C", () => {
    const p = pos(14, 8);
    const q = pos(27, 113);
    const field = createPassages(data(), PLACES).fromPoint(p);
    if (field == null) throw new Error("no field");
    const yards = field.yardsTo(q);
    const via = field.via(q);
    if (yards == null || via == null) throw new Error("no path");
    expect(yards).toBeCloseTo(walk(p, AB) + AB_TO_BC + walk(BC, q), 9);
    expect(via.map((step) => step.pos)).toEqual([AB, BC]);
    expect(via[1].rest).toBeCloseTo(walk(BC, q), 9);
    expect(via[0].rest + walk(p, via[0].pos)).toBeCloseTo(yards, 9);
  });

  it("regionAt looks one cell around a none cell and gives null beyond", () => {
    const passages = createPassages(data(), PLACES);
    expect(passages.regionAt(pos(5, 25))).toBe(0);
    expect(passages.regionAt(pos(5, 5))).toBe(0);
    expect(passages.regionAt(pos(-5, 45))).toBe(1);
    expect(passages.regionAt(pos(-15, 45))).toBeNull();
    expect(passages.regionAt(pos(5, 135))).toBeNull();
    expect(passages.regionAt(pos(5, 25, 1))).toBeNull();
  });

  it("unconnected regions cost Infinity", () => {
    const passages = createPassages(data(), PLACES);
    const inD = pos(35, 15);
    const fromA = passages.fromPoint(pos(14, 8));
    expect(fromA?.yardsTo(inD)).toBe(Infinity);
    expect(fromA?.via(inD)).toBeNull();
    const fromD = passages.fromPoint(inD);
    expect(fromD?.yardsTo(pos(35, 5))).toBeCloseTo(walk(inD, pos(35, 5)), 9);
    expect(fromD?.yardsTo(pos(25, 55))).toBe(Infinity);
  });

  it("keeps one-way drops one-way", () => {
    const passages = createPassages(data({ chokeEdges: [0, 1, AB_TO_BC] }), PLACES);
    expect(passages.fromPoint(pos(14, 8))?.yardsTo(pos(27, 113))).toBeCloseTo(walk(pos(14, 8), AB) + AB_TO_BC + walk(BC, pos(27, 113)), 9);
    expect(passages.fromPoint(pos(27, 113))?.yardsTo(pos(14, 8))).toBe(Infinity);
  });

  it("fromPlace uses placeChokes yards and is computed once", () => {
    const passages = createPassages(data(), PLACES);
    const q = pos(27, 113);
    const before = passageRuns();
    const field = passages.fromPlace(0);
    expect(passages.fromPlace(0)).toBe(field);
    expect(passageRuns() - before).toBe(1);
    expect(field?.yardsTo(q)).toBeCloseTo(40 + AB_TO_BC + walk(BC, q), 9);
    expect(field?.yardsToPlace(1)).toBe(Infinity);
    expect(passages.fromPlace(1)?.yardsToPlace(0)).toBeCloseTo(33 + AB_TO_BC + 45, 9);
    expect(passageRuns() - before).toBe(2);
    expect(passages.fromPoint(pos(25, 55))?.yardsToPlace(0)).toBeCloseTo(walk(pos(25, 55), AB) + 45, 9);
    expect(passageRuns() - before).toBe(3);
  });

  it("a point with no region gives a null field", () => {
    const passages = createPassages(data(), PLACES);
    expect(passages.fromPoint(pos(-15, 45))).toBeNull();
    expect(passages.fromPlace(3)).toBeNull();
    const field = passages.fromPoint(pos(14, 8));
    expect(field?.yardsTo(pos(-15, 45))).toBeNull();
    expect(field?.via(pos(-15, 45))).toBeNull();
    expect(field?.yardsToPlace(3)).toBeNull();
  });

  it("rejects malformed data", () => {
    expect(() => createPassages(data({ chokes: [0, 1, 2, 0] }), PLACES)).toThrow(/chokes/);
    expect(() => createPassages(data({ chokeEdges: [0, 7, 10] }), PLACES)).toThrow(/choke edge/);
    expect(() => createPassages(data({ placeChokes: [0, 1, 40, 45] }), PLACES)).toThrow(/does not border/);
    expect(() => createPassages(data({ placeRegion: [0] }), PLACES)).toThrow(/placeRegion/);
    expect(() => createPassages(data(), PLACES).fromPlace(9)).toThrow(/place 9/);
    const shortRow = createPassages(data({ maps: [{ continent: 0, minX: 0, minY: 0, cellYards: 10, cols: 12, rows: ["0*3"] }] }), PLACES);
    expect(() => shortRow.regionAt(pos(5, 5))).toThrow(/cells/);
  });
});
