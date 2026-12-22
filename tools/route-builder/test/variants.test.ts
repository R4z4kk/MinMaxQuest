import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { travel as travelFixture } from "./fixtures";
import { SCENARIOS } from "../model/constants";
import type { RouteQuest, World } from "../model/world";
import { allVariants, buildFaction, pickWinner, scoreCandidate, variantKey, worseRace, type Evaluated, type FactionRoutes, type RaceRun } from "../opt/variants";
import { buildRoute, type Variant } from "../opt/build";
import { initialState, simulate } from "../sim/simulate";
import { kill, place, quest, worldOf } from "./fixtures";

const RACE_A = 1;
const RACE_B = 4;
const data = travelFixture({
  taxiNodes: [{ id: 2, name: "Capital", pos: { continent: 0, x: 5, y: 5 }, faction: "A" }],
});

const segmentQuests = [0, 1, 2, 3].map((i) =>
  quest(10 + i, place(i * 40, 0, 1), { baseXp: 9000, level: 5 }, [kill(place(i * 40, 30, 1), 5)]),
);
const trunkQuests = [0, 1, 2, 3, 4, 5].map((i) =>
  quest(100 + i, place(i * 40, 0, 2), { baseXp: 900000, level: 14, requiredLevel: 10 }, [kill(place(i * 40, 30, 2), 60)]),
);
const raceQuest: RouteQuest = quest(200, place(10, 0, 2), { baseXp: 900000, level: 14, requiredLevel: 10, races: RACE_A }, [kill(place(10, 30, 2), 60)]);
const returnQuests: RouteQuest[] = [301, 302].map((id) => ({
  ...quest(id, place(id, 0, 2), { level: 20, requiredLevel: 20, objectives: [{ index: 0, kind: "npc" as const, id: 1, required: 1 }] }),
  dungeonAreaId: 99,
  returnVisit: true,
}));
returnQuests[0].info.preGroup = [302];

function world() {
  return worldOf([...segmentQuests, ...trunkQuests, raceQuest, ...returnQuests], {
    raceMask: RACE_A + RACE_B,
    raceMasks: [RACE_A, RACE_B],
    inns: [{ place: { ...place(2, 0, 1), npcId: 9 } }],
    taxiPlaces: new Map([[2, place(5, 5, 2)]]),
    areaUiMap: new Map([[12, 1], [13, 1], [40, 2]]),
    startZones: [{ key: "start", faction: "A", raceMask: RACE_A, areaId: 12, start: place(0, 0, 1) }],
    dungeons: [{ areaId: 99, name: "Test", entrance: place(500, 0, 2), questIds: [301, 302] }],
  });
}

beforeAll(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(() => vi.restoreAllMocks());

describe("variants", () => {
  it("lists 16 unique keys and formats them", () => {
    const keys = allVariants().map(variantKey);
    expect(new Set(keys).size).toBe(16);
    expect(keys).toEqual([...keys].sort());
    expect(variantKey({ elites: true, dungeons: false, maxLevelGap: 2 })).toBe("e1d0x2");
    expect(variantKey({ elites: false, dungeons: true, maxLevelGap: null })).toBe("e0d1x0");
  });
});

describe("buildFaction", () => {
  let routes: FactionRoutes;
  const w = world();
  beforeAll(() => {
    routes = buildFaction(w, { beamWidth: 4, branching: 3 }, data);
  });

  it("fills every variant for the segment and the trunk", () => {
    const keys = allVariants().map(variantKey);
    expect(routes.faction).toBe("A");
    expect(Object.keys(routes.segments)).toEqual(["start"]);
    expect(Object.keys(routes.segments.start).sort()).toEqual(keys);
    expect(Object.keys(routes.trunk).sort()).toEqual(keys);
  });

  it("averages the three scenario times of the winner", () => {
    const e = routes.trunk.e0d1x0;
    const times = SCENARIOS.map((s) => e.secondsByScenario[s.name]);
    expect(times.every((t) => t > 0)).toBe(true);
    expect(e.average).toBeCloseTo(times.reduce((a, b) => a + b, 0) / 3, 6);
    const replay = simulate(e.steps, initialState(place(5, 5, 2), 10, [2], { continent: 0, x: 2, y: 0 }), w, SCENARIOS[1], {
      maxLevelGap: null,
      tolerant: false,
      raceMask: w.raceMask,
    }, data);
    expect(replay.violations).toEqual([]);
    expect(replay.state.seconds).toBeCloseTo(e.secondsByScenario.medium, 6);
  });

  it("reports the race that skips a race-specific trunk quest", () => {
    const e = routes.trunk.e0d1x0;
    expect(e.steps.some((s) => s.questId === 200)).toBe(true);
    expect(e.worstRace.raceMask).toBe(RACE_B);
    expect(e.worstRace.skipped).toBeGreaterThanOrEqual(1);
  });

  it("limits the segment race check to the start zone races", () => {
    expect(routes.segments.start.e0d1x0.worstRace.raceMask).toBe(RACE_A);
    expect(routes.segments.start.e0d1x0.worstRace.skipped).toBe(0);
  });

  it("orders return block quests along their chain around one dungeon visit", () => {
    const steps = routes.returnBlocks[99];
    expect(steps.map((s) => `${s.type}${s.questId ?? ""}`)).toEqual(["accept302", "accept301", "dungeon", "turnin302", "turnin301"]);
    expect(steps[2]).toMatchObject({ dungeonAreaId: 99, place: { pos: { x: 500 } } });
  });

  it("builds only the requested variants", () => {
    const only: Variant = { elites: true, dungeons: false, maxLevelGap: 2 };
    const filtered = buildFaction(w, { beamWidth: 4, branching: 3, variants: [only] }, data);
    expect(Object.keys(filtered.segments.start)).toEqual(["e1d0x2"]);
    expect(Object.keys(filtered.trunk)).toEqual(["e1d0x2"]);
    expect(filtered.trunk.e1d0x2.steps).toEqual(routes.trunk.e1d0x2.steps);
  });

  it("names the context when a candidate cannot be built", () => {
    const blocked = worldOf([quest(1, place(0, 0, 1), { requiredLevel: 5 })], {
      raceMasks: [RACE_A],
      taxiPlaces: new Map([[2, place(5, 5, 2)]]),
      areaUiMap: new Map([[12, 1]]),
      startZones: [{ key: "start", faction: "A", raceMask: RACE_A, areaId: 12, start: place(0, 0, 1) }],
    });
    expect(() => buildFaction(blocked, { beamWidth: 2, branching: 2 }, data)).toThrow(/start e0d0x0 fast/);
  });
});

function candidateAverages(w: World, variant: Variant): number[] {
  const start = () => initialState(place(5, 5, 2), 10, [2], null);
  const options = { maxLevelGap: variant.maxLevelGap, tolerant: false, raceMask: w.raceMask };
  return SCENARIOS.map((built) => {
    const { steps } = buildRoute({ world: w, scenario: built, variant, start: start(), targetLevel: 60, areaIds: null, beamWidth: 4, branching: 3 }, data);
    const times = SCENARIOS.map((s) => simulate(steps, start(), w, s, options, data).state.seconds);
    return times.reduce((a, b) => a + b, 0) / times.length;
  });
}

const trunkOnly = (quests: RouteQuest[]) =>
  worldOf(quests, { raceMask: RACE_A, raceMasks: [RACE_A], taxiPlaces: new Map([[2, place(5, 5, 2)]]) });

describe("scenario selection", () => {
  const big = { baseXp: 900000, level: 14, requiredLevel: 10 };
  const mk = (id: number, x: number, xp: number, count: number): RouteQuest => {
    const task = { ...kill(place(x, 30, 2), 60), count };
    return quest(id, place(x, 0, 2), { ...big, baseXp: xp }, [task]);
  };

  it("keeps the candidate with the lowest average over the three scenarios", () => {
    // A marginal quest alone in its zone, its giver far from its mobs: whether its detour beats the grind depends on the scenario.
    const marginal = quest(5, place(2400, 0, 3), { ...big, baseXp: 300 }, [{ ...kill(place(5200, 30, 3), 60), count: 40 }]);
    const w = trunkOnly([mk(1, 0, 900000, 1), mk(2, 40, 900000, 1), mk(3, 80, 900000, 1), mk(4, 120, 900000, 1), marginal]);
    const routes = buildFaction(w, { beamWidth: 4, branching: 3 }, data);
    let differing = 0;
    for (const variant of allVariants()) {
      const averages = candidateAverages(w, variant);
      if (Math.max(...averages) - Math.min(...averages) > 1) differing++;
      expect(routes.trunk[variantKey(variant)].average).toBeCloseTo(Math.min(...averages), 6);
    }
    expect(differing).toBeGreaterThan(0);
  });

  const collect = quest(1, place(5, 5, 2), { baseXp: 100, level: 5, requiredLevel: 10, objectives: [{ index: 0, kind: "item" as const, id: 1, required: 20 }] }, [
    { kind: "collect", objectiveIndex: 0, count: 20, cluster: { center: place(0, 30, 2), loop: [place(0, 30, 2), place(0, 60, 2)] }, mobLevel: 12, elite: false, dropChance: 0, assumedDropChance: true },
  ]);
  const gated = quest(2, place(10, 0, 2), { baseXp: 100, level: 10, requiredLevel: 10 });
  const filler = quest(3, place(20, 0, 2), { baseXp: 50, level: 5, requiredLevel: 10 }, [kill(place(20, 30, 2), 9)]);

  it("rejects a route that breaks a strict rule under another scenario, which level checkpoints prevent", () => {
    const w = trunkOnly([collect, gated, filler]);
    const start = () => initialState(place(5, 5, 2), 10, [2], null);
    const slow = SCENARIOS[2];
    const variant = { elites: false, dungeons: false, maxLevelGap: 1 };
    const built = buildRoute({ world: w, scenario: slow, variant, start: start(), targetLevel: 60, areaIds: null, beamWidth: 4, branching: 3 }, data);
    const unchecked = built.steps.filter((s) => s.type !== "grind" || s.grindToLevel === 60);
    expect(unchecked.length).toBeLessThan(built.steps.length);
    const strict = { maxLevelGap: 1, tolerant: false, raceMask: w.raceMask };
    expect(scoreCandidate(unchecked, start, w, 60, strict, data).violation).toMatch(/^scenario fast: step \d+: accept 2: maxLevelGap$/);
    expect(scoreCandidate(built.steps, start, w, 60, strict, data).violation).toBeNull();
    const routes = buildFaction(w, { beamWidth: 4, branching: 3 }, data);
    expect(routes.trunk.e0d0x1.discardedCandidates).toEqual([]);
  });

  const candidate = (average: number): Evaluated => ({
    steps: [],
    secondsByScenario: { fast: average, medium: average, slow: average },
    levelByScenario: { fast: 60, medium: 60, slow: 60 },
    average,
    worstRace: { raceMask: 0, seconds: 0, skipped: 0, level: 60, reached: true },
    discardedCandidates: [],
  });

  it("throws naming every violation when no candidate is valid under all scenarios", () => {
    const discarded = SCENARIOS.map((s) => ({ scenario: s.name, violation: `scenario other: step 1: accept ${s.name}` }));
    expect(() => pickWinner("trunk e0d0x1", [], discarded)).toThrow(
      /trunk e0d0x1 has no candidate valid.*fast route, scenario other: step 1: accept fast; medium route.*accept medium; slow route.*accept slow/,
    );
  });

  it("discards a candidate that ends below the target under a scenario", () => {
    const w = trunkOnly([mk(1, 0, 900000, 1)]);
    const start = () => initialState(place(5, 5, 2), 10, [2], null);
    const strict = { maxLevelGap: null, tolerant: false, raceMask: w.raceMask };
    const short = scoreCandidate([], start, w, 60, strict, data);
    expect(short.violation).toBe("ends at level 10 < target 60 under fast");
    expect(short.levelByScenario).toEqual({ fast: 10, medium: 10, slow: 10 });
    expect(() => pickWinner("trunk e0d0x0", [], [{ scenario: "fast", violation: short.violation ?? "" }])).toThrow(
      /trunk e0d0x0 has no candidate valid.*fast route, ends at level 10 < target 60 under fast/,
    );
    const routes = buildFaction(w, { beamWidth: 4, branching: 3 }, data);
    for (const e of Object.values(routes.trunk)) expect(Object.values(e.levelByScenario).every((level) => level >= 60)).toBe(true);
  });

  it("returns the lowest average among several valid candidates", () => {
    const winner = pickWinner("trunk e0d0x1", [candidate(300), candidate(100), candidate(200)], []);
    expect(winner.average).toBe(100);
  });
});

describe("worseRace", () => {
  const run = (over: Partial<RaceRun>): RaceRun => ({ raceMask: 1, seconds: 100, skipped: 0, level: 10, reached: true, ...over });

  it("ranks a run below the target first, then skipped quests, then seconds", () => {
    expect(worseRace(run({ reached: false, level: 9, skipped: 0, seconds: 1 }), run({ skipped: 5, seconds: 900 }))).toBe(true);
    expect(worseRace(run({ skipped: 5, seconds: 900 }), run({ reached: false, level: 9 }))).toBe(false);
    expect(worseRace(run({ skipped: 2 }), run({ skipped: 1, seconds: 900 }))).toBe(true);
    expect(worseRace(run({ seconds: 200 }), run({ seconds: 100 }))).toBe(true);
    expect(worseRace(run({ seconds: 100 }), run({ seconds: 100 }))).toBe(false);
  });
});

describe("race check inputs", () => {
  const zoneQuests = [0, 1, 2, 3].map((i) => quest(10 + i, place(i * 40, 0, 1), { baseXp: 9000, level: 5 }, [kill(place(i * 40, 30, 1), 5)]));
  const gated = quest(20, place(10, 0, 1), { baseXp: 9000, level: 5, races: RACE_A }, [kill(place(10, 30, 1), 5)]);
  const worldWith = (zoneMask: number, masks: number[]) =>
    worldOf([...zoneQuests, gated, ...trunkQuests], {
      raceMask: RACE_A + RACE_B,
      raceMasks: masks,
      taxiPlaces: new Map([[2, place(5, 5, 2)]]),
      areaUiMap: new Map([[12, 1], [40, 2]]),
      startZones: [{ key: "start", faction: "A", raceMask: zoneMask, areaId: 12, start: place(0, 0, 1) }],
    });

  it("checks only the races of the start zone", () => {
    const routes = buildFaction(worldWith(RACE_A, [RACE_A, RACE_B]), { beamWidth: 4, branching: 3 }, data);
    const e = routes.segments.start.e0d1x0;
    expect(e.steps.some((s) => s.questId === 20)).toBe(true);
    expect(e.worstRace.raceMask).toBe(RACE_A);
    expect(e.worstRace.skipped).toBe(0);
    expect(e.worstRace).toMatchObject({ reached: true });
    expect(e.worstRace.level).toBeGreaterThanOrEqual(10);
  });

  it("throws naming the segment and zone mask when no race applies", () => {
    expect(() => buildFaction(worldWith(RACE_B, [RACE_A]), { beamWidth: 4, branching: 3 }, data)).toThrow(/start \(zone mask 4\) has no race/);
    expect(() => buildFaction(worldWith(RACE_A, []), { beamWidth: 4, branching: 3 }, data)).toThrow(/start \(zone mask 1\) has no race/);
    expect(() => buildFaction({ ...worldWith(RACE_A, []), startZones: [] }, { beamWidth: 4, branching: 3 }, data)).toThrow(/trunk has no race/);
  });
});
