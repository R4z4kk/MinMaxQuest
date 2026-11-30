import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSTANTS } from "../src/core/constants";
import { distance, type WorldPos } from "../src/core/geometry";
import { PASSAGES } from "../src/data/generated/passages";
import { TRAVEL } from "../src/data/generated/travel";
import { travelSpeed } from "../src/game/routing";
import { buildGraph, firstHop, HEARTH_ID, solveFrom, taxiDestination, travelTime, type TravelContext } from "../src/travel/graph";
import { coreRegions } from "../src/travel/passageCore";
import { createPassages } from "../src/travel/passages";
import { loadZones, zonePercentToWorld, type UiMapRect } from "../../tools/route-builder/ingest/zones";

const BLASTED_LANDS_UI_MAP = 1419;
const KNOWN = [26, 27, 28, 31, 32, 33, 37, 39, 41, 49, 52, 64, 65, 73, 79, 80, 559, 3242, 4, 5, 6, 7, 8, 12, 14, 16, 19, 43, 45, 66, 67, 71, 74, 2];
const BOOTY_BAY: WorldPos = { continent: 0, x: -14450, y: 470 };
const BLASTED_LANDS_NORTHWEST: WorldPos = { continent: 0, x: -11161, y: -2709 };
const SWAMP_OF_SORROWS_UI_MAP = 1435;
const OFF_LINE_YARDS = 300;
// Innkeeper Thulfram, Aerie Peak (Hinterlands 14.15, 41.57), from the Badlands as the Alliance trunk walks it at level 44.
const AERIE_PEAK_INNKEEPER: WorldPos = { continent: 0, x: 400, y: -2120 };
const BADLANDS: WorldPos = { continent: 0, x: -6989, y: -3314 };
// Horde trunk e0d1x0 medium, block d:719 at level 23: Darnassus to the Blackfathom Deeps entrance, out through Rut'theran.
const DARNASSUS: WorldPos = { continent: 1, x: 10061.5385, y: 2352.2912 };
const BLACKFATHOM_DEEPS: WorldPos = { continent: 1, x: 4127.152, y: 863.785 };
const HORDE_KNOWN = [23, 25, 80, 29, 61, 58, 77, 10];
const SEPULCHER_HEARTH: WorldPos = { continent: 0, x: 511.16, y: 1636.44 };
const THUNDER_BLUFF_TAXI = 22;
const BLOODHOOF_VILLAGE: WorldPos = { continent: 1, x: -2337, y: -367 };

// Innkeeper Firebrew, Ironforge (uiMap 1455, 18.15, 51.45) and Innkeeper Belm, Kharanos (uiMap 1426, 47.38, 52.52):
// Questie DB v1.1.6 npcs 5111 and 1247 (innkeeper flag), zone percents converted with the Shortest Path Forever zone rects.
const IRONFORGE_INN: WorldPos = { continent: 0, x: -4840.656, y: -857.385 };
const KHARANOS_INN: WorldPos = { continent: 0, x: -5601.2316, y: -531.465 };
const TALRENDIS_POINT = 64;
const THALANAAR = 31;
const THELSAMAR = 8;

const passages = createPassages(PASSAGES, TRAVEL.walkPlaces);

function nodePos(id: number): WorldPos {
  const node = TRAVEL.taxiNodes.find((taxi) => taxi.id === id);
  if (node == null) throw new Error(`no taxi node ${id}`);
  return node.pos;
}

function placeOf(id: number): number {
  const pos = nodePos(id);
  const place = TRAVEL.walkPlaces.findIndex((p) => p.continent === pos.continent && p.x === pos.x && p.y === pos.y);
  if (place < 0) throw new Error(`taxi node ${id} is not a walk place`);
  return place;
}

function inside(rect: UiMapRect, pos: WorldPos): boolean {
  return pos.continent === rect.continent && pos.x >= rect.minX && pos.x <= rect.maxX && pos.y >= rect.minY && pos.y <= rect.maxY;
}

function context(speed: number, known: number[]): TravelContext {
  return { speed, knownTaxiNodes: new Set(known), faction: "A", hearth: { ready: false, pos: null }, hearthPenaltySec: CONSTANTS.hearthPenaltySec.value };
}

function blastedLandsPoints(rect: UiMapRect): WorldPos[] {
  const lua = readFileSync("data/routes/Alliance.lua", "utf8");
  const keys = new Set<string>();
  for (const match of lua.matchAll(new RegExp(`(?:^|\\n|\\[\\[)[act];${BLASTED_LANDS_UI_MAP};([0-9.]+);([0-9.]+)`, "g"))) keys.add(`${match[1]};${match[2]}`);
  return [...keys].map((key) => {
    const [x, y] = key.split(";").map(Number);
    return zonePercentToWorld(rect, x, y);
  });
}

function segmentGap(p: WorldPos, a: WorldPos, b: WorldPos): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

describe("travel graph with passages, real data", () => {
  it("flies Booty Bay to Nethergarde Keep for every Blasted Lands quest point", async () => {
    const rect = (await loadZones()).get(BLASTED_LANDS_UI_MAP);
    if (rect == null) throw new Error(`no uiMap ${BLASTED_LANDS_UI_MAP}`);
    const points = blastedLandsPoints(rect);
    expect(points).toHaveLength(20);
    for (const speed of [7, 14]) {
      const ctx = context(speed, KNOWN);
      const graph = buildGraph(TRAVEL, ctx, passages);
      const plan = solveFrom(graph, BOOTY_BAY, ctx);
      const report = points.map((point) => {
        const via = (id: number): number => (plan.times.get(id) ?? Infinity) + (passages.fromPlace(placeOf(id))?.yardsTo(point) ?? NaN) / speed;
        return { point, destination: taxiDestination(plan, graph, point, ctx), via12: via(12), via45: via(45) };
      });
      expect(report.filter((row) => row.destination !== 45)).toEqual([]);
    }
  });

  it("walks Darkshire to (-11161, -2709) through Deadwind Pass and Swamp of Sorrows chokes", async () => {
    const swamp = (await loadZones()).get(SWAMP_OF_SORROWS_UI_MAP);
    if (swamp == null) throw new Error(`no uiMap ${SWAMP_OF_SORROWS_UI_MAP}`);
    const darkshire = nodePos(12);
    const via = passages.fromPlace(placeOf(12))?.via(BLASTED_LANDS_NORTHWEST);
    if (via == null) throw new Error("no walk from Darkshire");
    expect(via.length).toBeGreaterThanOrEqual(2);
    const farthest = Math.max(...via.map((step) => segmentGap(step.pos, darkshire, BLASTED_LANDS_NORTHWEST)));
    expect(farthest).toBeGreaterThanOrEqual(OFF_LINE_YARDS);
    expect(via.some((step) => inside(swamp, step.pos))).toBe(true);
  });

  it("from Talonbranch Glade the flight beats walking to the Summit of Eternity", () => {
    const summit = nodePos(559);
    const kalimdor = KNOWN.filter((id) => nodePos(id).continent === 1);
    const ctx = context(14, [...kalimdor, 559, 3242]);
    const graph = buildGraph(TRAVEL, ctx, passages);
    const plan = solveFrom(graph, nodePos(65), ctx);
    expect(firstHop(plan, graph, summit, ctx)?.kind).toBe("taxi");
    const walk = passages.fromPlace(placeOf(65))?.yardsTo(summit);
    expect(walk).not.toBeNull();
    expect(Number.isFinite(walk)).toBe(true);
    expect(walk).toBeGreaterThanOrEqual(7000);
  });

  it("places a player inside Ironforge in the region walking out to Dun Morogh", () => {
    const yards = passages.fromPoint(nodePos(6))?.yardsTo(nodePos(8));
    expect(yards).not.toBeNull();
    expect(Number.isFinite(yards)).toBe(true);
  });

  it("reaches the Aerie Peak innkeeper from the Badlands, next to a one-way mountainside", () => {
    const ctx = context(travelSpeed(44), TRAVEL.taxiNodes.map((node) => node.id));
    expect(passages.regionAt(AERIE_PEAK_INNKEEPER)).toBe(passages.regionAt(nodePos(43)));
    const graph = buildGraph(TRAVEL, ctx, passages);
    expect(Number.isFinite(travelTime(solveFrom(graph, BADLANDS, ctx), graph, AERIE_PEAK_INNKEEPER, ctx))).toBe(true);
  });

  it("leaves the Thunder Bluff flight master, in a chokeless region off the core, to the fallback", () => {
    const place = placeOf(THUNDER_BLUFF_TAXI);
    expect(coreRegions(PASSAGES.chokes, PASSAGES.chokeEdges).has(PASSAGES.placeRegion[place])).toBe(false);
    expect(passages.fromPlace(place)).toBeNull();
    expect(passages.fromPoint(BLOODHOOF_VILLAGE)?.yardsToPlace(place)).toBeNull();
  });

  it("leaves Darnassus for Blackfathom Deeps as the Horde trunk does at level 23", () => {
    const ctx: TravelContext = { ...context(travelSpeed(23), HORDE_KNOWN), faction: "H", hearth: { ready: false, pos: SEPULCHER_HEARTH } };
    const graph = buildGraph(TRAVEL, ctx, passages);
    const plan = solveFrom(graph, DARNASSUS, ctx);
    expect(Number.isFinite(travelTime(plan, graph, BLACKFATHOM_DEEPS, ctx))).toBe(true);
    expect(firstHop(plan, graph, BLACKFATHOM_DEEPS, ctx)?.kind).toBe("portal");
  });

  describe("hearthstone walks", () => {
    const ready = (known: number[]): TravelContext => ({ ...context(travelSpeed(40), known), hearth: { ready: true, pos: IRONFORGE_INN } });
    const solved = (ctx: TravelContext, origin = nodePos(TALRENDIS_POINT)) => {
      const graph = buildGraph(TRAVEL, ctx, passages);
      return { graph, plan: solveFrom(graph, origin, ctx) };
    };

    it("does not hearth to Ironforge from Azshara for Thalanaar", () => {
      const ctx = ready(KNOWN);
      const { graph, plan } = solved(ctx);
      expect(firstHop(plan, graph, nodePos(THALANAAR), ctx)?.kind).not.toBe("hearth");
    });

    it("hearths to Ironforge from Azshara for a Dun Morogh target", () => {
      const ctx = ready(KNOWN);
      const { graph, plan } = solved(ctx);
      expect(firstHop(plan, graph, KHARANOS_INN, ctx)?.kind).toBe("hearth");
    });

    it("walks from the inn through chokes", () => {
      const field = passages.fromPoint(IRONFORGE_INN);
      if (field == null) throw new Error("the Ironforge inn has no region");
      const place = placeOf(THELSAMAR);
      const yards = field.yardsToPlace(place) ?? NaN;
      expect(yards).toBeGreaterThan(distance(IRONFORGE_INN, nodePos(THELSAMAR)) * CONSTANTS.detourFactor.value);
      const ctx = ready([THELSAMAR]);
      const { plan } = solved(ctx, { continent: 99, x: 0, y: 0 });
      expect(plan.via.get(THELSAMAR)).toBe(HEARTH_ID);
      expect(plan.times.get(THELSAMAR)).toBeCloseTo(CONSTANTS.hearthCastSec.value + ctx.hearthPenaltySec + yards / ctx.speed);
    });
  });
});
