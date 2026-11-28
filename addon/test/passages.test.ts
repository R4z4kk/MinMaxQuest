import { describe, expect, it } from "vitest";
import { CONSTANTS } from "../src/core/constants";
import type { WorldPos } from "../src/core/geometry";
import type { PassagesData } from "../src/data/generated/passages";
import { PASSAGES } from "../src/data/generated/passages";
import { TRAVEL } from "../src/data/generated/travel";
import { createPassages, passageRuns, walkPlacesHash } from "../src/travel/passages";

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
      chokeSpacing: 256,
      verifiedOn: "2026-11-28",
      expiresOn: "2026-12-28",
      walkPlacesHash: walkPlacesHash(PLACES),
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
    expect(via.map((step) => step.region)).toEqual([1, 2]);
    expect(createPassages(data(), PLACES).fromPoint(q)?.via(p)?.map((step) => [step.pos, step.region])).toEqual([[BC, 1], [AB, 0]]);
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

  it("unconnected landmasses cost Infinity", () => {
    // D splits into D (3) | E (4) joined by choke 2 with no edge: a landmass of its own.
    const island = data({ maps: [{ ...data().maps[0], rows: ["-,0*3,1*4,2*4", "0*4,1*4,2*4", "0*4,1*4,2*4", "3*2,4*2,1*4,2*4"] }], chokes: [...data().chokes, 0, 35, 20, 3, 4] });
    const passages = createPassages(island, PLACES);
    const inD = pos(35, 15);
    const fromA = passages.fromPoint(pos(14, 8));
    expect(fromA?.yardsTo(inD)).toBe(Infinity);
    expect(fromA?.via(inD)).toBeNull();
    const fromD = passages.fromPoint(inD);
    expect(fromD?.yardsTo(pos(35, 5))).toBeCloseTo(walk(inD, pos(35, 5)), 9);
    expect(fromD?.yardsTo(pos(25, 55))).toBe(Infinity);
  });

  it("one-way pockets and chokeless regions count as no region for a free point", () => {
    // Choke 2 joins A to D; inside A it leads to choke 0 but cannot be reached from it, so D can be left, not entered.
    const pocket = data({ chokes: [...data().chokes, 0, 30, 15, 0, 3], chokeEdges: [...data().chokeEdges, 2, 0, 20] });
    const inD = pos(35, 15);
    for (const passages of [createPassages(pocket, PLACES), createPassages(data(), PLACES)]) {
      expect(passages.regionAt(inD)).toBe(3);
      expect(passages.fromPoint(inD)).toBeNull();
      const fromA = passages.fromPoint(pos(14, 8));
      expect(fromA?.yardsTo(inD)).toBeNull();
      expect(fromA?.via(inD)).toBeNull();
      expect(passages.fromPlace(0)?.yardsTo(inD)).toBeNull();
    }
    const sink = createPassages(data({ chokes: [...data().chokes, 0, 30, 15, 0, 3], chokeEdges: [...data().chokeEdges, 0, 2, 20] }), PLACES);
    expect(sink.fromPoint(inD)).toBeNull();
    expect(sink.fromPoint(pos(14, 8))?.yardsTo(inD)).toBeNull();
  });

  it("a place in a one-way pocket or a chokeless region counts as no region", () => {
    const pocket = data({ chokes: [...data().chokes, 0, 30, 15, 0, 3], chokeEdges: [...data().chokeEdges, 2, 0, 20], placeChokes: [...data().placeChokes, 2, 2, 5, 5] });
    for (const passages of [createPassages(pocket, PLACES), createPassages(data(), PLACES)]) {
      expect(passages.fromPlace(2)).toBeNull();
      expect(passages.fromPoint(pos(14, 8))?.yardsToPlace(2)).toBeNull();
      expect(passages.fromPlace(0)?.yardsToPlace(2)).toBeNull();
    }
  });

  it("keeps one-way drops one-way inside the core", () => {
    // B's drop 0 -> 1 is closed into a cycle by a long way back through choke 2, joining C to A off the map.
    const far = pos(200, 200);
    const ring = data({ chokes: [...data().chokes, 0, far.x, far.y, 2, 0], chokeEdges: [0, 1, AB_TO_BC, 1, 2, 500, 2, 0, 500] });
    const passages = createPassages(ring, PLACES);
    const p = pos(14, 8);
    const q = pos(27, 113);
    expect(passages.fromPoint(p)?.yardsTo(q)).toBeCloseTo(walk(p, AB) + AB_TO_BC + walk(BC, q), 9);
    expect(passages.fromPoint(q)?.yardsTo(p)).toBeCloseTo(walk(q, far) + walk(far, p), 9);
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

  it("refuses passages baked against other walk places", () => {
    expect(walkPlacesHash(PLACES)).toBe(walkPlacesHash(PLACES.map((place) => ({ ...place }))));
    expect(walkPlacesHash(PLACES)).toBe(walkPlacesHash([pos(15.01, 15), ...PLACES.slice(1)]));
    expect(() => createPassages(data(), [...PLACES, pos(1, 1)])).toThrow(/regenerate passages after gen:travel/);
    expect(() => createPassages(data(), [pos(15.2, 15), ...PLACES.slice(1)])).toThrow(/regenerate passages after gen:travel/);
    expect(() => createPassages(data(), [pos(15, 15, 1), ...PLACES.slice(1)])).toThrow(/regenerate passages after gen:travel/);
    expect(() => createPassages(data(), [PLACES[1], PLACES[0], ...PLACES.slice(2)])).toThrow(/regenerate passages after gen:travel/);
    expect(PASSAGES.source.walkPlacesHash).toBe(walkPlacesHash(TRAVEL.walkPlaces));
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
