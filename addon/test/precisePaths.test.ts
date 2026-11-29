import { beforeEach, describe, expect, it } from "vitest";
import { PRECISE } from "../precise/data";
import { CONSTANTS } from "../src/core/constants";
import type { WorldPos } from "../src/core/geometry";
import { resetReports, setReportSink } from "../src/core/report";
import { PASSAGES } from "../src/data/generated/passages";
import { TRAVEL } from "../src/data/generated/travel";
import { buildGraph, firstHop, solveFrom, type TravelContext } from "../src/travel/graph";
import { createPassages, type Passages, type ViaStep } from "../src/travel/passages";
import { checkPrecise, createRegionWalk, preciseFallbacks } from "../src/travel/regionWalk";

const walk = createRegionWalk(PASSAGES, checkPrecise(PRECISE, PASSAGES));
const precise = createPassages(PASSAGES, TRAVEL.walkPlaces, walk);
const light = createPassages(PASSAGES, TRAVEL.walkPlaces);
const BLASTED_LANDS_NORTHWEST: WorldPos = { continent: 0, x: -11161, y: -2709 };
// 40 yd south of the Darkshire flight master (taxi node 12), in Duskwood region 109.
const DARKSHIRE: WorldPos = { continent: 0, x: -10515, y: -1302 };
// Innkeeper Firebrew, Ironforge, and Innkeeper Belm, Kharanos: see passagesGraph.test.ts.
const IRONFORGE_INN: WorldPos = { continent: 0, x: -4840.656, y: -857.385 };
const KHARANOS_INN: WorldPos = { continent: 0, x: -5601.2316, y: -531.465 };
// Found by a script over every Alliance flight master and 8 points 120 yd around it, against every walk place and
// taxi node of the continent (2026-11-29): 120 yd east-north-east of the Aerie Peak flight master (taxi node 43).
const BELOW_AERIE_PEAK: WorldPos = { continent: 0, x: 368.6, y: -2087.7 };
const AERIE_PEAK_TAXI = 43;
const NORTH_HINTERLANDS: WorldPos = { continent: 0, x: -0.1, y: -859.9 };

const chokeKeys = new Set<string>();
for (let at = 0; at < PASSAGES.chokes.length; at += 5) chokeKeys.add(`${PASSAGES.chokes[at + 1]},${PASSAGES.chokes[at + 2]}`);
const isChoke = (pos: WorldPos): boolean => chokeKeys.has(`${pos.x},${pos.y}`);

let reported: string[] = [];
beforeEach(() => {
  reported = [];
  resetReports();
  setReportSink((line) => reported.push(line));
});

function viaOf(passages: Passages, from: WorldPos, to: WorldPos): ViaStep[] {
  const via = passages.fromPoint(from)?.via(to);
  if (via == null) throw new Error("no via");
  return via;
}

// Grid turns before the first choke, from the start up to that choke.
function firstLeg(from: WorldPos, via: ViaStep[]): WorldPos[] {
  const turns = via.findIndex((step) => isChoke(step.pos));
  if (turns < 0) throw new Error("no choke on the way");
  return [from, ...via.slice(0, turns + 1).map((step) => step.pos)];
}

describe("precise pathing on real data", () => {
  it("Darkshire to (-11161, -2709) lists turns, and every turn of the first leg is in sight of the next", () => {
    const via = viaOf(precise, DARKSHIRE, BLASTED_LANDS_NORTHWEST);
    const leg = firstLeg(DARKSHIRE, via);
    expect(leg.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < leg.length; i++) expect(walk.sees(leg[i - 1], leg[i])).toBe(true);
    expect(via.filter((step) => isChoke(step.pos)).length).toBeGreaterThanOrEqual(2);
    expect(reported).toEqual([]);
  });

  it("precise changes a fly-or-walk choice because of in-region relief", () => {
    const known = new Set(TRAVEL.taxiNodes.filter((taxi) => taxi.faction !== "H").map((taxi) => taxi.id));
    const ctx: TravelContext = { speed: CONSTANTS.runSpeed.value, knownTaxiNodes: known, faction: "A", hearth: { ready: false, pos: null }, hearthPenaltySec: CONSTANTS.hearthPenaltySec.value };
    const hop = (passages: Passages) => {
      const graph = buildGraph(TRAVEL, ctx, passages);
      return firstHop(solveFrom(graph, BELOW_AERIE_PEAK, ctx), graph, NORTH_HINTERLANDS, ctx);
    };
    expect(hop(light)).toMatchObject({ kind: "taxi", taxiNodeId: AERIE_PEAK_TAXI });
    expect(hop(precise)?.kind).toBe("walk");
    const taxi = TRAVEL.taxiNodes.find((node) => node.id === AERIE_PEAK_TAXI);
    if (taxi == null) throw new Error("no Aerie Peak taxi");
    const toTaxi = (passages: Passages) => passages.fromPoint(BELOW_AERIE_PEAK)?.yardsTo(taxi.pos) ?? Number.NaN;
    expect(toTaxi(precise)).toBeGreaterThan(toTaxi(light));
    expect(reported).toEqual([]);
  });

  it("Ironforge inside still finds a region and a path out", () => {
    expect(precise.regionAt(IRONFORGE_INN)).not.toBeNull();
    const before = preciseFallbacks();
    const via = viaOf(precise, IRONFORGE_INN, KHARANOS_INN);
    const leg = firstLeg(IRONFORGE_INN, via);
    expect(leg.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < leg.length; i++) expect(walk.sees(leg[i - 1], leg[i])).toBe(true);
    expect(via.every((step) => Number.isFinite(step.rest))).toBe(true);
    expect(preciseFallbacks()).toBe(before);
    expect(reported).toEqual([]);
  });
});
