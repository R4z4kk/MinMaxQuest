import { beforeEach, describe, expect, it } from "vitest";
import { CONSTANTS } from "../src/core/constants";
import type { WorldPos } from "../src/core/geometry";
import { resetReports, setReportSink } from "../src/core/report";
import type { PassagesData } from "../src/data/generated/passages";
import { createPassages, type RegionField, type ViaStep, walkPlacesHash } from "../src/travel/passages";
import { centre, passages, straight, WALK_SCALE, walkFor } from "./helpers/preciseGrid";

// 8 x 10 cells: region 0 on cols 0-5 with a wall on col 2 down to row 3, region 1 on cols 6-9, one choke between them.
const PICTURE = ["..#.......", "..#.......", "..#.......", "..#.......", "..........", "..........", "..........", ".........."];
const REGIONS = [0, 1, 2, 3].map(() => [0, 0, 0, 1, 1]);
const CHOKE = centre(1, 5);
const START = centre(1, 0);
const PAST_WALL = centre(1, 4);
const IN_WALL = centre(2, 2);
const OVER = centre(1, 8);
const PLACES = [PAST_WALL];
const light = (a: WorldPos, b: WorldPos): number => straight(a, b) * CONSTANTS.detourFactor.value;

function data(): PassagesData {
  const base = passages(REGIONS, [[CHOKE.x, CHOKE.y, 0, 1]]);
  return { ...base, source: { ...base.source, walkPlacesHash: walkPlacesHash(PLACES) }, placeRegion: [0] };
}

function gridField(from: WorldPos): RegionField {
  const field = walkFor(data(), PICTURE).from(from, 0);
  if (field == null) throw new Error("no grid field");
  return field;
}

function turns(field: RegionField, to: WorldPos): WorldPos[] {
  const path = field.pathTo(to);
  if (path == null || path.length === 0) throw new Error("no grid turns");
  return path;
}

// Each step's rest is the next anchor's rest plus the grid-scaled line up to it.
function expectChained(steps: ViaStep[], end: WorldPos, endRest: number): void {
  for (let i = 0; i < steps.length; i++) {
    const next = i + 1 < steps.length ? steps[i + 1] : { pos: end, rest: endRest };
    expect(steps[i].rest).toBeCloseTo(next.rest + straight(steps[i].pos, next.pos) * WALK_SCALE, 9);
  }
}

let reported: string[] = [];
beforeEach(() => {
  reported = [];
  resetReports();
  setReportSink((line) => reported.push(line));
});

describe("precise passages", () => {
  it("a wall in the start region raises yardsTo above light", () => {
    const field = createPassages(data(), PLACES, walkFor(data(), PICTURE)).fromPoint(START);
    if (field == null) throw new Error("no field");
    const grid = gridField(START);
    const yards = grid.yardsTo(PAST_WALL);
    const toChoke = grid.yardsToChoke(0);
    if (yards == null || toChoke == null) throw new Error("not reached");
    expect(yards).toBeGreaterThan(light(START, PAST_WALL));
    expect(field.yardsTo(PAST_WALL)).toBeCloseTo(yards, 9);
    expect(field.yardsToPlace(0)).toBeCloseTo(yards, 9);
    expect(toChoke).toBeGreaterThan(light(START, CHOKE));
    expect(field.yardsTo(OVER)).toBeCloseTo(toChoke + light(CHOKE, OVER), 9);
    expect(reported).toEqual([]);
  });

  it("via lists the grid turns then the chokes with decreasing rest and the origin region on turns", () => {
    const via = createPassages(data(), PLACES, walkFor(data(), PICTURE)).fromPoint(START)?.via(OVER);
    if (via == null) throw new Error("no via");
    const expected = turns(gridField(START), CHOKE);
    expect(via.map((step) => step.pos)).toEqual([...expected, CHOKE]);
    expect(via.map((step) => step.region)).toEqual([...expected.map(() => 0), 1]);
    const choke = via[via.length - 1];
    expect(choke.rest).toBeCloseTo(light(CHOKE, OVER), 9);
    expectChained(via.slice(0, -1), CHOKE, choke.rest);
    for (let i = 1; i < via.length; i++) expect(via[i].rest).toBeLessThan(via[i - 1].rest);
  });

  it("same region via is the grid path", () => {
    const passagesPrecise = createPassages(data(), PLACES, walkFor(data(), PICTURE));
    const via = passagesPrecise.fromPoint(START)?.via(PAST_WALL);
    if (via == null) throw new Error("no via");
    const expected = turns(gridField(START), PAST_WALL);
    expect(via.map((step) => step.pos)).toEqual(expected);
    expect(via.every((step) => step.region === 0)).toBe(true);
    expectChained(via, PAST_WALL, 0);
    expect(passagesPrecise.fromPoint(centre(1, 1))?.via(centre(3, 1))).toEqual([]);
  });

  it("a null field gives the light answers", () => {
    const precise = createPassages(data(), PLACES, walkFor(data(), PICTURE));
    const plain = createPassages(data(), PLACES);
    for (const from of [IN_WALL, START]) {
      const field = precise.fromPoint(from);
      const lightField = plain.fromPoint(from);
      if (field == null || lightField == null) throw new Error("no field");
      for (const to of from === START ? [IN_WALL] : [PAST_WALL, IN_WALL, OVER]) {
        expect(field.yardsTo(to)).toBe(lightField.yardsTo(to));
        expect(field.via(to)).toEqual(lightField.via(to));
      }
    }
    expect(precise.fromPoint(IN_WALL)?.yardsToPlace(0)).toBe(plain.fromPoint(IN_WALL)?.yardsToPlace(0));
    expect(plain.fromPoint(START)?.via(OVER)?.map((step) => step.pos)).toEqual([CHOKE]);
    expect(reported).toEqual([]);
  });
});
