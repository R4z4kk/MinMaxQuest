import { beforeEach, describe, expect, it } from "vitest";
import { CONSTANTS } from "../src/core/constants";
import type { WorldPos } from "../src/core/geometry";
import { resetReports, setReportSink } from "../src/core/report";
import { loadCharDb } from "../src/core/storage";
import { PASSAGES } from "../src/data/generated/passages";
import { TRAVEL, type TravelData } from "../src/data/generated/travel";
import type { QuestInfo, QuestRepository } from "../src/data/questRepository";
import { pullIndex, type PlayerSnapshot } from "../src/game/engine";
import { PRECISE } from "../precise/data";
import { AIM_GROW_CELLS, createRouting, graphKey, passagesFor, travelSpeed } from "../src/game/routing";
import type { TravelContext } from "../src/travel/graph";
import { passageRuns, type ViaStep } from "../src/travel/passages";
import { passagesStamp } from "../src/travel/preciseCodec";
import type { PreciseData } from "../src/travel/preciseData";
import { checkPrecise, createRegionWalk, MAX_TARGET_CELLS } from "../src/travel/regionWalk";

const at = (x: number): WorldPos => ({ continent: 0, x, y: 0 });

function quest(id: number, over: Partial<QuestInfo> = {}): QuestInfo {
  return {
    id, name: `Q${id}`, level: 10, requiredLevel: 1, requiredMaxLevel: null, races: 0, classes: 0,
    preGroup: [], preSingle: [], exclusiveTo: [], nextInChain: null, children: [],
    starterNpcs: [], starterObjects: [], starterItems: [], finisherNpcs: [], finisherObjects: [],
    objectives: [], baseXp: 0, hasUnsupportedRequirement: false, repeatable: false, seasonal: false, clothDonation: false, isElite: false, zoneAreaId: null,
    ...over,
  };
}

const QUESTS = [quest(1, { zoneAreaId: 12 }), quest(2, { zoneAreaId: 12 }), quest(3, { zoneAreaId: 40 })];

const repo: QuestRepository = {
  get: (id) => QUESTS.find((q) => q.id === id) ?? null,
  allIds: () => [1, 2, 3, 404],
  npcSpawns: () => [],
  objectSpawns: () => [],
  itemSources: () => ({ npcs: [], objects: [] }),
  uiMapIdForArea: () => null,
  npcFriendlyTo: () => null,
  npcName: () => null,
  objectName: () => null,
  itemName: () => null,
  lastError: () => null,
};

const NO_TRAVEL: TravelData = {
  source: { name: "Shortest Path Forever", version: "test", build: "test", cmangosCommit: "test", wagoBuild: "test", commit: "test", verifiedOn: "2026-11-27", expiresOn: "2026-12-27" },
  taxiNodes: [],
  taxiEdges: [],
  transports: [],
  portals: [],
  walkPlaces: [],
  walks: [],
};

const snapshot = (pos: WorldPos | null): PlayerSnapshot => ({
  pos,
  state: { level: 10, raceMask: 1, classMask: 1, completed: new Set(), inLog: new Set() },
  log: new Map(),
  greenRange: 5,
  faction: "A",
  hearth: { ready: false, pos: null },
  maxLevel: 60,
});

function setup() {
  const db = loadCharDb(null);
  const routing = createRouting(repo, db, (q) => [at(q.id * 70)], NO_TRAVEL);
  return { db, routing };
}

describe("travelSpeed", () => {
  it("runs below 40, mounts from 40 and uses the epic mount at 60", () => {
    expect(travelSpeed(39)).toBe(CONSTANTS.runSpeed.value);
    expect(travelSpeed(40)).toBe(CONSTANTS.mountSpeed.value);
    expect(travelSpeed(59)).toBe(CONSTANTS.mountSpeed.value);
    expect(travelSpeed(60)).toBe(CONSTANTS.epicMountSpeed.value);
  });
});

const FLIGHT: TravelData = {
  ...NO_TRAVEL,
  taxiNodes: [
    { id: 1, name: "A", pos: at(100), faction: "AH" },
    { id: 2, name: "B", pos: at(10000), faction: "AH" },
  ],
  taxiEdges: [{ from: 1, to: 2, seconds: 60 }],
};

describe("routing caches", () => {
  it("clusters each objective once across refreshes", () => {
    let reads = 0;
    const db = loadCharDb(null);
    const q = quest(1, { objectives: [{ kind: "npc", id: 5, required: 1, index: 1 }] });
    const local: QuestRepository = { ...repo, get: (id) => (id === 1 ? q : null), allIds: () => [1] };
    const routing = createRouting(local, db, () => (reads++, [at(70)]), NO_TRAVEL);
    const inLog = { ...snapshot(at(0)), log: new Map([[1, { complete: false, objectivesDone: new Set<number>() }]]) };
    const first = routing.completion(inLog);
    const second = routing.completion(inLog);
    expect(reads).toBe(1);
    expect(second[0].cluster).toBe(first[0].cluster);
  });

  it("uses fresh nearest nodes after the graph is rebuilt", () => {
    const db = loadCharDb(null);
    const spot = at(10050);
    const routing = createRouting({ ...repo, get: (id) => (id === 1 ? quest(1) : null), allIds: () => [1] }, db, () => [spot], FLIGHT);
    const walk = CONSTANTS.detourFactor.value / CONSTANTS.runSpeed.value;
    expect(routing.completion(snapshot(at(0)))[0].seconds).toBeCloseTo(10050 * walk, 6);
    db.knownTaxiNodes = [1, 2];
    expect(routing.completion(snapshot(at(0)))[0].seconds).toBeCloseTo(150 * walk + 60, 6);
  });
});

describe("routing passages", () => {
  const elwynn = (x: number, y: number): WorldPos => ({ continent: 0, x, y });
  const spots = [elwynn(-9464, 62), elwynn(-8913, -136), elwynn(-10628, 1037)];

  it("one origin field per solve and place fields cached", () => {
    const db = loadCharDb(null);
    db.knownTaxiNodes = [2, 4];
    const routing = createRouting(repo, db, (q) => [spots[q.id - 1]], TRAVEL);
    const start = passageRuns();
    const first = snapshot(elwynn(-8832, 478));
    expect(routing.completion(first)).toHaveLength(3);
    const afterFirst = passageRuns();
    expect(afterFirst - start).toBeGreaterThanOrEqual(2);
    routing.completion(first);
    routing.timeTo(first)?.(spots[0]);
    expect(passageRuns()).toBe(afterFirst);
    routing.completion(snapshot(elwynn(-9000, 300)));
    expect(passageRuns()).toBe(afterFirst + 1);
  });

  it("walkVia reuses the origin field of the solve and runs one Dijkstra from elsewhere", () => {
    const db = loadCharDb(null);
    const routing = createRouting(repo, db, (q) => [spots[q.id - 1]], TRAVEL);
    const origin = snapshot(elwynn(-8832, 478));
    routing.completion(origin);
    const before = passageRuns();
    const from = elwynn(-8832, 478);
    const solved = routing.walkVia(from, spots[2]);
    expect(passageRuns()).toBe(before);
    expect(routing.walkVia(elwynn(-8840, 470), spots[2])).not.toBeNull();
    expect(passageRuns()).toBe(before + 1);
    expect(solved).not.toBeNull();
    for (const step of solved ?? []) expect(step.rest).toBeGreaterThan(0);
  });

  it("regionAt reads the passages, null without them", () => {
    const { routing } = setup();
    expect(routing.regionAt(at(0))).toBeNull();
    const real = createRouting(repo, loadCharDb(null), (q) => [spots[q.id - 1]], TRAVEL);
    expect(real.regionAt(spots[0])).toBe(passagesFor(TRAVEL)?.regionAt(spots[0]));
    expect(real.regionAt(spots[0])).not.toBeNull();
  });

  it("walkVia is null without passages or a finite position", () => {
    const { routing } = setup();
    routing.completion(snapshot(at(0)));
    expect(routing.walkVia(at(0), at(500))).toBeNull();
    const real = createRouting(repo, loadCharDb(null), (q) => [spots[q.id - 1]], TRAVEL);
    expect(real.walkVia(elwynn(Number.NaN, 0), spots[0])).toBeNull();
    expect(real.walkVia(spots[0], elwynn(Infinity, 0))).toBeNull();
  });
});

describe("routing proximity perimeter", () => {
  const withMaps = (nearby: Set<number>, zones: Record<number, number> = {}) => {
    const db = loadCharDb(null);
    const local: QuestRepository = { ...repo, uiMapIdForArea: (areaId) => (areaId === 12 ? 100 : 200) };
    const scope = { maps: () => nearby, zoneOf: (id: number) => zones[id] ?? id };
    return { db, routing: createRouting(local, db, (q) => [at(q.id * 70)], NO_TRAVEL, scope) };
  };

  it("keeps only nearby zone maps in proximity, leaving zone mode alone", () => {
    const { db, routing } = withMaps(new Set([100]));
    expect(routing.completion(snapshot(at(0))).map((t) => t.questId)).toEqual([1, 2]);
    db.completion.mode = "zone";
    db.completion.zoneAreaId = 40;
    expect(routing.completion(snapshot(at(0))).map((t) => t.questId)).toEqual([3]);
  });

  it("lists nothing in proximity when no zone can be resolved", () => {
    expect(withMaps(new Set<number>()).routing.completion(snapshot(at(0)))).toEqual([]);
  });

  it("keeps a dungeon quest whose parent zone is nearby and drops one whose parent is far", () => {
    const kept = withMaps(new Set([100]), { 200: 100 }).routing.completion(snapshot(at(0)));
    expect(kept.map((t) => t.questId)).toEqual([1, 2, 3]);
    const dropped = withMaps(new Set([100]), { 200: 300 }).routing.completion(snapshot(at(0)));
    expect(dropped.map((t) => t.questId)).toEqual([1, 2]);
  });
});

describe("routing", () => {
  it("lists every known quest sorted by walking time", () => {
    const { routing } = setup();
    const targets = routing.completion(snapshot(at(0)));
    expect(targets.map((t) => t.questId)).toEqual([1, 2, 3]);
    expect(targets[0].seconds).toBeCloseTo((70 * CONSTANTS.detourFactor.value) / CONSTANTS.runSpeed.value, 6);
    expect(routing.quests().map((q) => q.id)).toEqual([1, 2, 3]);
  });

  it("applies the zone option", () => {
    const { db, routing } = setup();
    db.completion.mode = "zone";
    db.completion.zoneAreaId = 12;
    expect(routing.completion(snapshot(at(0))).map((t) => t.questId)).toEqual([1, 2]);
  });

  it("returns nothing without a position", () => {
    expect(setup().routing.completion(snapshot(null))).toEqual([]);
  });

  it("gives the first hop of the last solved plan", () => {
    const { routing } = setup();
    const [first] = routing.completion(snapshot(at(0)));
    expect(routing.firstHop(first)).toEqual({ kind: "walk", pos: at(70), taxiNodeId: null });
  });

  it("has no first hop before any plan", () => {
    const solvedElsewhere = setup().routing.completion(snapshot(at(0)))[0];
    expect(setup().routing.firstHop(solvedElsewhere)).toBeNull();
  });
});

describe("hearth penalty by mode", () => {
  const home = at(20000);
  const withHearth = (): PlayerSnapshot => ({ ...snapshot(at(0)), hearth: { ready: true, pos: home } });

  it("uses the quest-mode penalty in quest mode", () => {
    const { db, routing } = setup();
    db.activeMode = "quest";
    expect(routing.timeTo(withHearth())?.(home)).toBeCloseTo(CONSTANTS.hearthCastSec.value + CONSTANTS.hearthPenaltySec.value);
  });

  it("uses the larger completion penalty in completion mode", () => {
    const { db, routing } = setup();
    db.activeMode = "completion";
    expect(routing.timeTo(withHearth())?.(home)).toBeCloseTo(
      CONSTANTS.hearthCastSec.value + CONSTANTS.completionHearthPenaltySec.value,
    );
  });
});

// Every cell of every PASSAGES map open in the 8 directions: in-region walks follow the 16 yd grid.
function openGrid(): PreciseData {
  const allSteps = (255).toString(36);
  return checkPrecise(
    {
      source: {
        name: "Shortest Path Forever navmesh", commit: "test", passagesStamp: passagesStamp(PASSAGES), cellYards: 16, verifiedOn: "2026-11-29", expiresOn: "2026-12-29",
      },
      grids: PASSAGES.maps.map((map) => ({
        continent: map.continent, minX: map.minX, minY: map.minY, cellYards: map.cellYards / 2, swim: 3, cols: map.cols * 2, chunkCols: map.cols * 2,
        rows: Array.from({ length: map.rows.length * 2 }, () => `${allSteps}*${(map.cols * 2).toString(36)}`),
      })),
    },
    PASSAGES,
  );
}

describe("routing precise pathing", () => {
  const ek = (x: number, y: number): WorldPos => ({ continent: 0, x, y });
  // Both in passages region 551.
  const start = ek(1000, 2000);
  const near = ek(1090, 2090);
  const open = openGrid();
  let reported: string[] = [];

  beforeEach(() => {
    reported = [];
    resetReports();
    setReportSink((line) => reported.push(line));
  });

  const precisely = () => {
    let precise: PreciseData | null = open;
    const routing = createRouting(repo, loadCharDb(null), () => [near], TRAVEL, null, null, () => precise);
    return { routing, setPrecise: (next: PreciseData | null) => (precise = next) };
  };

  it("precise passages change in-region times", () => {
    const light = createRouting(repo, loadCharDb(null), () => [near], TRAVEL).timeTo(snapshot(start))?.(near);
    const { routing } = precisely();
    const precise = routing.timeTo(snapshot(start))?.(near);
    if (light == null || precise == null) throw new Error("no time");
    expect(precise).toBeLessThan(light);
  });

  it("switching back to light gives light times", () => {
    const light = createRouting(repo, loadCharDb(null), () => [near], TRAVEL).timeTo(snapshot(start))?.(near);
    const { routing, setPrecise } = precisely();
    const precise = routing.timeTo(snapshot(start))?.(near);
    setPrecise(null);
    expect(routing.timeTo(snapshot(start))?.(near)).toBe(light);
    expect(precise).not.toBe(light);
  });

  it("keeps one precise Passages per precise data", () => {
    const precise = passagesFor(TRAVEL, open);
    expect(passagesFor(TRAVEL, open)).toBe(precise);
    expect(precise).not.toBe(passagesFor(TRAVEL));
    expect(passagesFor(TRAVEL, openGrid())).not.toBe(precise);
  });

  it("a precise walk that cannot be built reports once and keeps the light passages", () => {
    const broken: PreciseData = { ...open, grids: [] };
    expect(passagesFor(TRAVEL, broken)).toBe(passagesFor(TRAVEL));
    expect(passagesFor(TRAVEL, broken)).toBe(passagesFor(TRAVEL));
    expect(reported).toHaveLength(1);
    expect(reported[0]).toContain("no grid for continent");
  });

  it("is precise only while a RegionWalk is in use", () => {
    const { routing, setPrecise } = precisely();
    expect(routing.preciseActive()).toBe(true);
    setPrecise({ ...open, grids: [] });
    expect(routing.preciseActive()).toBe(false);
    setPrecise(null);
    expect(routing.preciseActive()).toBe(false);
    expect(createRouting(repo, loadCharDb(null), () => [near], NO_TRAVEL, null, null, () => open).preciseActive()).toBe(false);
  });

  it("a precise pull that throws reports once and aims at the first step", () => {
    const { routing } = precisely();
    // The first choke, aimed first: its position throws.
    const throwing = [via[0], via[1], { get pos(): WorldPos { throw new Error("broken step"); }, rest: 0, region: 636 }];
    expect(routing.pull(start, throwing, goal)).toBe(0);
    expect(routing.pull(start, throwing, goal)).toBe(0);
    expect(reported).toHaveLength(1);
    expect(reported[0]).toContain("broken step");
  });

  it("keys the graph by the pathing mode", () => {
    const ctx: TravelContext = { speed: 7, knownTaxiNodes: new Set(), faction: "A", hearth: { ready: false, pos: null }, hearthPenaltySec: 0 };
    expect(graphKey(ctx, [1], true)).not.toBe(graphKey(ctx, [1], false));
  });

  const step = (x: number, y: number, region: number): ViaStep => ({ pos: ek(x, y), rest: 0, region });
  // Two grid turns in the start region, then a choke into region 636 and one beyond.
  const via = [step(1020, 1980, 551), step(1040, 1960, 551), step(1060, 1940, 636), step(1080, 1920, 608)];
  const goal = ek(1100, 1900);

  it("light pull is pullIndex and light skipAhead keeps the index", () => {
    const routing = createRouting(repo, loadCharDb(null), () => [near], TRAVEL);
    expect(routing.pull(start, via, goal)).toBe(pullIndex(start, via, goal));
    expect(routing.skipAhead(start, via, goal, 1)).toBe(1);
  });

  it("precise pull aims at the farthest step in sight up to the first choke", () => {
    const { routing } = precisely();
    expect(routing.pull(start, via, goal)).toBe(2);
    expect(routing.pull(start, via.slice(0, 2), goal)).toBe(2);
    expect(routing.pull(start, [], goal)).toBe(0);
  });

  it("precise pull aims at the first step without sight or region", () => {
    const { routing } = precisely();
    const closed: PreciseData = { ...open, grids: open.grids.map((grid) => ({ ...grid, rows: grid.rows.map(() => `-*${grid.cols.toString(36)}`) })) };
    const blind = createRouting(repo, loadCharDb(null), () => [near], TRAVEL, null, null, () => closed);
    expect(blind.pull(start, via, goal)).toBe(0);
    expect(routing.pull(ek(Number.NaN, 0), via, goal)).toBe(0);
    expect(reported).toEqual([]);
  });

  it("precise skipAhead moves on once the next aim is in sight, never past the first choke", () => {
    const { routing } = precisely();
    expect(routing.skipAhead(start, via, goal, 0)).toBe(1);
    expect(routing.skipAhead(start, via, goal, 1)).toBe(2);
    expect(routing.skipAhead(start, via, goal, 2)).toBe(2);
    expect(routing.skipAhead(start, via.slice(0, 2), goal, 1)).toBe(2);
    expect(routing.skipAhead(start, via.slice(0, 2), goal, 2)).toBe(2);
  });
});

describe("routing aim along the target field", () => {
  // The Undercity flight master (taxi node 11) to a point 340 yd east in its region (665), out of grid sight and past
  // the player search: found by a script over town flight masters (2026-11-30).
  const UNDERCITY_TAXI: WorldPos = { continent: 0, x: 1568.6, y: 268 };
  const EAST: WorldPos = { continent: 0, x: 1824.6, y: 44 };
  const real = checkPrecise(PRECISE, PASSAGES);
  const ticks = Math.ceil(MAX_TARGET_CELLS / AIM_GROW_CELLS) + 2;
  let reported: string[] = [];

  beforeEach(() => {
    reported = [];
    resetReports();
    setReportSink((line) => reported.push(line));
  });

  it("grows the aim's field per tick, says once when it reaches the player, then walks its grid turns", () => {
    const routing = createRouting(repo, loadCharDb(null), () => [EAST], TRAVEL, null, null, () => real);
    expect(routing.walkVia(UNDERCITY_TAXI, EAST)).toEqual([]);
    const ready: number[] = [];
    for (let tick = 0; tick < ticks; tick++) if (routing.tickAim(UNDERCITY_TAXI, EAST)) ready.push(tick);
    expect(ready).toHaveLength(1);
    const via = routing.walkVia(UNDERCITY_TAXI, EAST);
    if (via == null) throw new Error("no via");
    expect(via.length).toBeGreaterThan(0);
    expect(via.every((step) => step.region === routing.regionAt(UNDERCITY_TAXI))).toBe(true);
    for (let i = 1; i < via.length; i++) expect(via[i].rest).toBeLessThan(via[i - 1].rest);
    expect(reported).toEqual([]);
  });

  it("keeps the first choke and later steps when the goal is in another region", () => {
    const routing = createRouting(repo, loadCharDb(null), () => [EAST], TRAVEL, null, null, () => real);
    const far: WorldPos = { continent: 0, x: 2200, y: 300 };
    const before = routing.walkVia(UNDERCITY_TAXI, far);
    if (before == null) throw new Error("no via");
    const origin = routing.regionAt(UNDERCITY_TAXI);
    const chokes = before.filter((step) => step.region !== origin);
    if (origin == null || chokes.length === 0) throw new Error("no choke out of the region");
    for (let tick = 0; tick < ticks; tick++) routing.tickAim(UNDERCITY_TAXI, far);
    const after = routing.walkVia(UNDERCITY_TAXI, far);
    if (after == null) throw new Error("no via");
    expect(after.filter((step) => step.region !== origin)).toEqual(chokes);
    // The turns before the first choke are the target field's, rooted at that choke.
    const field = createRegionWalk(PASSAGES, real).toward(chokes[0].pos, origin);
    if (field == null) throw new Error("no target field");
    field.grow(Infinity);
    const turns = field.pathFrom(UNDERCITY_TAXI);
    if (turns == null || turns.length === 0) throw new Error("no field turns to compare");
    expect(after.filter((step) => step.region === origin).map((step) => step.pos)).toEqual(turns);
    expect(reported).toEqual([]);
  });

  it("drops the aim when walkVia gives no walk, and when the goal changes or the arrow clears", () => {
    const routing = createRouting(repo, loadCharDb(null), () => [EAST], TRAVEL, null, null, () => real);
    const reachedAfter = (goal: WorldPos | null): number => {
      for (let tick = 0; tick < ticks; tick++) if (routing.tickAim(UNDERCITY_TAXI, goal)) return tick;
      return -1;
    };
    routing.walkVia(UNDERCITY_TAXI, EAST);
    expect(routing.walkVia({ continent: 0, x: Number.NaN, y: 0 }, EAST)).toBeNull();
    expect(reachedAfter(EAST)).toBe(-1);
    routing.walkVia(UNDERCITY_TAXI, EAST);
    expect(reachedAfter({ ...EAST, x: EAST.x + 1 })).toBe(-1);
    expect(reachedAfter(EAST)).toBe(-1);
    routing.walkVia(UNDERCITY_TAXI, EAST);
    expect(reachedAfter(null)).toBe(-1);
    expect(reachedAfter(EAST)).toBe(-1);
    routing.walkVia(UNDERCITY_TAXI, EAST);
    expect(reachedAfter(EAST)).toBeGreaterThanOrEqual(0);
    expect(reported).toEqual([]);
  });

  it("light: tickAim is always false and walkVia is unchanged", () => {
    const routing = createRouting(repo, loadCharDb(null), () => [EAST], TRAVEL);
    const light = passagesFor(TRAVEL)?.fromPoint(UNDERCITY_TAXI)?.via(EAST);
    expect(routing.walkVia(UNDERCITY_TAXI, EAST)).toEqual(light);
    for (let tick = 0; tick < ticks; tick++) expect(routing.tickAim(UNDERCITY_TAXI, EAST)).toBe(false);
    expect(routing.walkVia(UNDERCITY_TAXI, EAST)).toEqual(light);
  });
});
