import { beforeAll, describe, expect, it } from "vitest";
import { distance, type WorldPos } from "../src/core/geometry";
import { setLocale } from "../src/core/l10n";
import { loadCharDb } from "../src/core/storage";
import type { QuestInfo } from "../src/data/questRepository";
import { createEngine, pullIndex, type PlayerSnapshot } from "../src/game/engine";
import { selectTargets } from "../src/targets/completion";
import { objectiveClusters } from "../src/targets/spawns";
import { recordUsedSpots, unusedClusters, type UsedSpots } from "../src/targets/usedSpots";

// Eastern Plaguelands uiMap 1423 rect, vendor/shortest-path-forever/Zones.lua.
const EPL = { minX: 825, minY: -6558, maxX: 3692, maxY: -2256 };
const epl = (x: number, y: number): WorldPos => ({
  continent: 0,
  x: EPL.maxX - (y / 100) * (EPL.maxX - EPL.minX),
  y: EPL.maxY - (x / 100) * (EPL.maxY - EPL.minY),
});

// Quest 6041 "When Smokey Sings, I Get Violent": creature objective 12247 "Scourge Structure", QuestieDB v1.1.6 foreverNpcDB.lua.
const STRUCTURES = [
  epl(22.69, 29.17), epl(27.37, 23.92), epl(32.25, 13.92), epl(34.95, 31.0),
  epl(19.51, 15.93), epl(37.48, 19.79), epl(24.73, 17.85), epl(28.01, 17.75),
];
const FIRST = STRUCTURES[3];

const smokey: QuestInfo = {
  id: 6041, name: "When Smokey Sings, I Get Violent", level: 56, requiredLevel: 54, requiredMaxLevel: null, races: 0, classes: 0,
  preGroup: [], preSingle: [6026], exclusiveTo: [], nextInChain: null, children: [],
  starterNpcs: [11033], starterObjects: [], starterItems: [], finisherNpcs: [11033], finisherObjects: [],
  objectives: [{ kind: "npc", id: 12247, required: 1, index: 1 }],
  baseXp: 1000, hasUnsupportedRequirement: false, repeatable: false, seasonal: false, clothDonation: false, isElite: false, zoneAreaId: 139,
  sourceItemId: 15736, requiredSourceItems: [],
};

const logWith = (have: number, need: number): PlayerSnapshot["log"] =>
  new Map([[6041, { complete: false, objectivesDone: new Set<number>(), counts: [{ have, need }] }]]);

beforeAll(() => setLocale("enUS"));

describe("recordUsedSpots", () => {
  it("records the player position when a count goes up", () => {
    const used: UsedSpots = {};
    recordUsedSpots(used, logWith(0, 8), logWith(1, 8), FIRST);
    recordUsedSpots(used, logWith(1, 8), logWith(1, 8), STRUCTURES[0]);
    expect(used).toEqual({ "6041:1": [FIRST] });
  });

  it("records nothing without a previous log or a position", () => {
    const used: UsedSpots = {};
    recordUsedSpots(used, null, logWith(1, 8), FIRST);
    recordUsedSpots(used, logWith(0, 8), logWith(1, 8), null);
    expect(used).toEqual({});
  });

  it("forgets quests that left the log", () => {
    const used: UsedSpots = { "6041:1": [FIRST], "7:1": [FIRST] };
    recordUsedSpots(used, null, logWith(1, 8), null);
    expect(Object.keys(used)).toEqual(["6041:1"]);
  });
});

describe("unusedClusters", () => {
  it("drops the used spot of a one-shot objective", () => {
    const clusters = objectiveClusters(STRUCTURES);
    const kept = unusedClusters(clusters, [FIRST], 8);
    expect(kept.length).toBe(clusters.length - 1);
    for (const cluster of kept) {
      expect(cluster.points).not.toContain(FIRST);
      expect(cluster.points).toContainEqual(cluster.center);
    }
  });

  it("keeps a mob kill loop with more spawns than kills", () => {
    const spawns = Array.from({ length: 30 }, (_, i) => ({ continent: 0, x: (i % 6) * 20, y: Math.floor(i / 6) * 20 }));
    const clusters = objectiveClusters(spawns);
    expect(unusedClusters(clusters, [spawns[0], spawns[7]], 8)).toBe(clusters);
  });

  it("brings every spot back once all are used", () => {
    const clusters = objectiveClusters(STRUCTURES);
    expect(unusedClusters(clusters, STRUCTURES, 8)).toBe(clusters);
  });

  it("keeps everything when the count is unknown", () => {
    const clusters = objectiveClusters(STRUCTURES);
    expect(unusedClusters(clusters, [FIRST], null)).toBe(clusters);
  });
});

describe("quest 6041 in the engine", () => {
  it("moves the arrow off a destroyed structure to the next nearest one", () => {
    const db = loadCharDb(null);
    const world = { clock: 0, snap: null as PlayerSnapshot | null };
    const snapAt = (pos: WorldPos, have: number): PlayerSnapshot => ({
      pos,
      state: { level: 56, raceMask: 1, classMask: 1, completed: new Set([6026]), inLog: new Set([6041]) },
      log: logWith(have, 8),
      greenRange: 10,
      faction: "A",
      hearth: { ready: false, pos: null },
      maxLevel: 60,
      xpIntoLevel: 0,
    });
    const clusters = new Map();
    const engine = createEngine(
      {
        now: () => world.clock,
        readPlayer: () => world.snap,
        readPosition: () => world.snap?.pos ?? null,
        completion: (snap) =>
          selectTargets(
            {
              quests: [smokey],
              log: snap.log,
              player: snap.state,
              greenRange: snap.greenRange,
              positionsFor: (_q, kind) => (kind === "objective" ? STRUCTURES : []),
              timeTo: (p) => (snap.pos == null ? Infinity : distance(snap.pos, p)),
              clusters,
              usedSpots: db.usedSpots,
            },
            { mode: "log", zoneAreaId: null, showTrivial: true, showElite: true, minLevelGap: null, pinnedQuestId: null, maxLevel: 60 },
          ),
        route: () => null,
        firstHop: () => null,
        walkVia: () => null,
        regionAt: () => null,
        pull: pullIndex,
        skipAhead: (_pos, _via, _goal, index) => index,
        walkEachRegion: () => false,
        tickAim: () => false,
        getQuest: (id) => (id === smokey.id ? smokey : null),
        allQuests: () => [smokey],
        onTargets: () => {},
        onTaxi: () => false,
        clockMs: () => 0,
      },
      db,
    );
    db.activeMode = "completion";

    world.snap = snapAt(FIRST, 0);
    engine.refreshTargets(true);
    expect(engine.arrowTarget()?.pos).toBe(FIRST);

    world.snap = snapAt(FIRST, 1);
    engine.refreshTargets(true);
    const outside = { continent: 0, x: FIRST.x, y: FIRST.y + 119 };
    world.snap = snapAt(outside, 1);
    engine.refreshTargets(true);

    const others = STRUCTURES.filter((p) => p !== FIRST);
    const nearest = others.reduce((best, p) => (distance(outside, p) < distance(outside, best) ? p : best));
    expect(engine.arrowTarget()?.pos).toBe(nearest);
  });
});
