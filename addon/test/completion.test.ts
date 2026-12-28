import { describe, expect, it } from "vitest";
import type { WorldPos } from "../src/core/geometry";
import type { QuestInfo } from "../src/data/questRepository";
import type { PlayerQuestState } from "../src/quests/availability";
import {
  selectTargets,
  zoneProgress,
  zoneTotals,
  type CompletionInput,
  type CompletionOptions,
  type TargetKind,
} from "../src/targets/completion";

const at = (x: number, y = 0): WorldPos => ({ continent: 0, x, y });

function quest(overrides: Partial<QuestInfo> = {}): QuestInfo {
  return {
    id: 100, name: "Q", level: 10, requiredLevel: 8, requiredMaxLevel: null, races: 0, classes: 0,
    preGroup: [], preSingle: [], exclusiveTo: [], nextInChain: null, children: [],
    starterNpcs: [], starterObjects: [], starterItems: [], finisherNpcs: [], finisherObjects: [],
    objectives: [], baseXp: 0, hasUnsupportedRequirement: false, repeatable: false, seasonal: false, clothDonation: false, isElite: false, zoneAreaId: null,
    ...overrides,
  };
}

const player = (overrides: Partial<PlayerQuestState> = {}): PlayerQuestState => ({
  level: 10, raceMask: 1, classMask: 1, completed: new Set(), inLog: new Set(), ...overrides,
});

const opts = (overrides: Partial<CompletionOptions> = {}): CompletionOptions => ({
  mode: "proximity", zoneAreaId: null, showTrivial: true, showElite: true, showDungeon: true, minLevelGap: null, pinnedQuestId: null, maxLevel: 60,
  ...overrides,
});

type Positions = Record<string, WorldPos[]>;

function input(quests: QuestInfo[], positions: Positions, overrides: Partial<CompletionInput> = {}): CompletionInput {
  return {
    quests,
    log: new Map(),
    player: player(),
    greenRange: 5,
    positionsFor: (q: QuestInfo, kind: TargetKind, index: number | null) => positions[`${q.id}:${kind}:${index}`] ?? [],
    timeTo: (p) => p.x,
    clusters: new Map(),
    ...overrides,
  };
}

const objective = (index: number) => ({ kind: "npc" as const, id: index, required: 1, index });
const logged = (complete: boolean, done: number[] = []) => ({ complete, objectivesDone: new Set<number>(done) });

describe("selectTargets", () => {
  it("never offers repeatable quests", () => {
    const targets = selectTargets(input([quest({ id: 1, repeatable: true })], { "1:accept:null": [at(5)] }), opts());
    expect(targets).toEqual([]);
  });

  it("drops cloth donations at max level only, and keeps one already in the log", () => {
    const cloth = quest({ id: 1, clothDonation: true });
    const positions: Positions = { "1:accept:null": [at(5)], "1:turnin:null": [at(5)] };
    expect(selectTargets(input([cloth], positions, { player: player({ level: 59 }) }), opts())).toHaveLength(1);
    expect(selectTargets(input([cloth], positions, { player: player({ level: 60 }) }), opts())).toEqual([]);
    const inLog = input([cloth], positions, { player: player({ level: 60 }), log: new Map([[1, logged(true)]]) });
    expect(selectTargets(inLog, opts()).map((t) => t.kind)).toEqual(["turnin"]);
  });

  it("sorts by seconds ascending with Infinity and NaN last", () => {
    const quests = [quest({ id: 1 }), quest({ id: 2 }), quest({ id: 3 }), quest({ id: 4 })];
    const positions: Positions = {
      "1:accept:null": [at(50)],
      "2:accept:null": [at(Infinity)],
      "3:accept:null": [at(10)],
      "4:accept:null": [at(NaN)],
    };
    const targets = selectTargets(input(quests, positions), opts());
    expect(targets.map((t) => t.questId)).toEqual([3, 1, 2, 4]);
    expect(targets[3].seconds).toBe(Infinity);
  });

  it("breaks ties by quest id then objective index", () => {
    const quests = [quest({ id: 2 }), quest({ id: 1, objectives: [objective(2), objective(1)] })];
    const positions: Positions = {
      "2:accept:null": [at(5)],
      "1:objective:1": [at(5)],
      "1:objective:2": [at(5)],
    };
    const targets = selectTargets(input(quests, positions, { log: new Map([[1, logged(false)]]) }), opts());
    expect(targets.map((t) => [t.questId, t.objectiveIndex])).toEqual([[1, 1], [1, 2], [2, null]]);
  });

  it("yields a turnin for a complete quest at the nearest finisher", () => {
    const positions: Positions = { "1:turnin:null": [at(90), at(30)] };
    const targets = selectTargets(input([quest({ id: 1 })], positions, { log: new Map([[1, logged(true)]]) }), opts());
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ kind: "turnin", objectiveIndex: null, cluster: null, seconds: 30 });
    expect(targets[0].pos).toEqual(at(30));
  });

  it("yields one objective target per unfinished objective at the picked cluster center", () => {
    const q = quest({ id: 1, objectives: [objective(1), objective(2), objective(3)] });
    const positions: Positions = {
      "1:objective:1": [at(500), at(510), at(20), at(30)],
      "1:objective:3": [at(70)],
    };
    const targets = selectTargets(input([q], positions, { log: new Map([[1, logged(false, [2])]]) }), opts());
    expect(targets.map((t) => [t.kind, t.objectiveIndex, t.seconds])).toEqual([
      ["objective", 1, 25],
      ["objective", 3, 70],
    ]);
    expect(targets[0].cluster?.points).toHaveLength(2);
    expect(targets[0].pos).toEqual(at(25));
  });

  it("extends the picked cluster with every spawn within 250 yards, not the farther ones", () => {
    const q = quest({ id: 1, objectives: [objective(1)] });
    const positions: Positions = { "1:objective:1": [at(0), at(150), at(200), at(600)] };
    const targets = selectTargets(input([q], positions, { log: new Map([[1, logged(false)]]) }), opts());
    expect(targets[0].pos).toEqual(at(0));
    expect(targets[0].cluster?.points).toEqual([at(0), at(150), at(200)]);
  });

  it("counts the other clusters as otherSpots, and none for accept and turnin", () => {
    const q = quest({ id: 1, objectives: [objective(1)] });
    const spots = { "1:objective:1": [at(10), at(500), at(1000)] };
    const [objectiveTarget] = selectTargets(input([q], spots, { log: new Map([[1, logged(false)]]) }), opts());
    expect(objectiveTarget.otherSpots).toBe(2);
    const [accept] = selectTargets(input([quest({ id: 2 })], { "2:accept:null": [at(10), at(500)] }), opts());
    expect(accept.otherSpots).toBe(0);
    const turnin = selectTargets(
      input([quest({ id: 3 })], { "3:turnin:null": [at(10), at(500)] }, { log: new Map([[3, logged(true)]]) }),
      opts(),
    );
    expect(turnin[0].otherSpots).toBe(0);
  });

  it("objective without positions is excluded", () => {
    const q = quest({ id: 1, objectives: [objective(1)] });
    expect(selectTargets(input([q], {}, { log: new Map([[1, logged(false)]]) }), opts())).toEqual([]);
  });

  it("excludes an accept quest without starter positions", () => {
    expect(selectTargets(input([quest()], {}), opts())).toEqual([]);
  });

  it("omits blocked quests", () => {
    const q = quest({ id: 1, preGroup: [9] });
    expect(selectTargets(input([q], { "1:accept:null": [at(1)] }), opts())).toEqual([]);
  });

  it("does not offer accept for a quest already in the log", () => {
    const targets = selectTargets(
      input([quest({ id: 1 })], { "1:accept:null": [at(1)] }, { log: new Map([[1, logged(false)]]) }),
      opts(),
    );
    expect(targets).toEqual([]);
  });

  it("filters trivial quests when showTrivial is false", () => {
    const grey = quest({ id: 1, level: 2, requiredLevel: 1 });
    const positions: Positions = { "1:accept:null": [at(1)] };
    expect(selectTargets(input([grey], positions), opts({ showTrivial: false }))).toEqual([]);
    expect(selectTargets(input([grey], positions), opts({ showTrivial: true }))[0].trivial).toBe(true);
  });

  it("filters elite quests when showElite is false", () => {
    const elite = quest({ id: 1, isElite: true });
    const positions: Positions = { "1:accept:null": [at(1)] };
    expect(selectTargets(input([elite], positions), opts({ showElite: false }))).toEqual([]);
    expect(selectTargets(input([elite], positions), opts())[0].elite).toBe(true);
  });

  it("filters dungeon quests when showDungeon is false", () => {
    const dungeon = quest({ id: 1, zoneAreaId: 1581 });
    const outdoor = quest({ id: 2, zoneAreaId: 12 });
    const positions: Positions = { "1:accept:null": [at(1)], "2:accept:null": [at(2)] };
    const scoped = input([dungeon, outdoor], positions, { isDungeonArea: (areaId) => areaId === 1581 });
    expect(selectTargets(scoped, opts({ showDungeon: false })).map((target) => target.questId)).toEqual([2]);
    expect(selectTargets(scoped, opts()).map((target) => target.questId).sort()).toEqual([1, 2]);
  });

  it("applies minLevelGap to accept targets only", () => {
    const fresh = quest({ id: 1, level: 15 });
    const done = quest({ id: 2, level: 15 });
    const positions: Positions = { "1:accept:null": [at(1)], "2:turnin:null": [at(2)] };
    const targets = selectTargets(
      input([fresh, done], positions, { log: new Map([[2, logged(true)]]), player: player({ level: 15 }) }),
      opts({ minLevelGap: 2 }),
    );
    expect(targets.map((t) => t.questId)).toEqual([2]);
  });

  it("proximity keeps only quests whose zone map is in the nearby set", () => {
    const quests = [quest({ id: 1, zoneAreaId: 10 }), quest({ id: 2, zoneAreaId: 20 }), quest({ id: 3, zoneAreaId: null }), quest({ id: 4, zoneAreaId: 30 })];
    const positions = { "1:accept:null": [at(1)], "2:accept:null": [at(2)], "3:accept:null": [at(3)], "4:accept:null": [at(4)] };
    const maps: Record<number, number> = { 10: 100, 20: 200 };
    const scoped = input(quests, positions, { uiMapOf: (areaId) => maps[areaId] ?? null });
    const near = selectTargets(scoped, opts({ nearbyMaps: new Set([100]) }));
    expect(near.map((t) => t.questId)).toEqual([1]);
    expect(selectTargets(scoped, opts({ nearbyMaps: new Set<number>() }))).toEqual([]);
    expect(selectTargets(scoped, opts({ mode: "zone", zoneAreaId: 20, nearbyMaps: new Set([100]) })).map((t) => t.questId)).toEqual([2]);
    expect(selectTargets(scoped, opts()).map((t) => t.questId)).toEqual([1, 2, 3, 4]);
  });

  it("zone mode keeps only targets of the chosen zone", () => {
    const a = quest({ id: 1, zoneAreaId: 10 });
    const b = quest({ id: 2, zoneAreaId: 20 });
    const c = quest({ id: 3, zoneAreaId: null });
    const positions: Positions = { "1:accept:null": [at(5)], "2:accept:null": [at(1)], "3:accept:null": [at(2)] };
    const zone = selectTargets(input([a, b, c], positions), opts({ mode: "zone", zoneAreaId: 10 }));
    expect(zone.map((t) => t.questId)).toEqual([1]);
    const all = selectTargets(input([a, b, c], positions), opts({ zoneAreaId: 10 }));
    expect(all.map((t) => t.questId)).toEqual([2, 3, 1]);
  });
});

describe("selectTargets log mode", () => {
  const positions: Positions = {
    "1:accept:null": [at(1)], "2:turnin:null": [at(2)], "3:objective:1": [at(3)], "3:objective:2": [at(4)],
    "4:accept:null": [at(5)], "5:objective:1": [at(6)],
  };
  const logMode = opts({ mode: "log" });

  it("targets only logged quests, never accepts", () => {
    const quests = [quest({ id: 1 }), quest({ id: 2 }), quest({ id: 3, objectives: [objective(1), objective(2)] }), quest({ id: 4 })];
    const log = new Map([[2, logged(true)], [3, logged(false, [2])]]);
    const targets = selectTargets(input(quests, positions, { log }), logMode);
    expect(targets.map((t) => [t.questId, t.kind])).toEqual([[2, "turnin"], [3, "objective"]]);
  });

  it("ignores grey, elite and zone filters", () => {
    const q = quest({ id: 5, level: 1, isElite: true, zoneAreaId: 40, objectives: [objective(1)] });
    const log = new Map([[5, logged(false)]]);
    const strict = opts({ mode: "log", showTrivial: false, showElite: false, zoneAreaId: 10 });
    const targets = selectTargets(input([q], positions, { log, player: player({ level: 30 }) }), strict);
    expect(targets.map((t) => t.questId)).toEqual([5]);
  });

  describe("without dungeons", () => {
    const inside = (x: number): WorldPos => ({ ...at(x), entrance: true });
    const noDungeon = opts({ mode: "log", showDungeon: false });
    const isDungeonArea = (areaId: number) => areaId === 1581;

    it("drops the objectives of dungeon quests but keeps their turn-ins", () => {
      const quests = [
        quest({ id: 2, zoneAreaId: 1581 }),
        quest({ id: 3, zoneAreaId: 1581, objectives: [objective(1), objective(2)] }),
        quest({ id: 5, zoneAreaId: 40, objectives: [objective(1)] }),
      ];
      const log = new Map([[2, logged(true)], [3, logged(false)], [5, logged(false)]]);
      const scoped = input(quests, positions, { log, isDungeonArea });
      expect(selectTargets(scoped, noDungeon).map((t) => [t.questId, t.kind])).toEqual([[2, "turnin"], [5, "objective"]]);
      expect(selectTargets(scoped, logMode).map((t) => t.questId)).toEqual([2, 3, 3, 5]);
      expect(selectTargets(scoped, { ...noDungeon, pinnedQuestId: 3 }).map((t) => t.questId)).toEqual([2, 3, 3, 5]);
    });

    it("drops the places found only inside an instance, whatever the quest's zone", () => {
      const quests = [quest({ id: 2 }), quest({ id: 3, zoneAreaId: 40, objectives: [objective(1), objective(2)] })];
      const spots: Positions = { "2:turnin:null": [inside(2)], "3:objective:1": [inside(3)], "3:objective:2": [inside(4), at(900)] };
      const log = new Map([[2, logged(true)], [3, logged(false)]]);
      const scoped = input(quests, spots, { log, isDungeonArea });
      expect(selectTargets(scoped, noDungeon).map((t) => [t.questId, t.objectiveIndex, t.pos?.x])).toEqual([[3, 2, 900]]);
      expect(selectTargets(scoped, logMode).map((t) => t.pos?.x)).toEqual([2, 3, 4]);
      expect(selectTargets(scoped, { ...noDungeon, pinnedQuestId: 3 }).map((t) => t.pos?.x)).toEqual([3, 4]);
    });
  });

  it("returns nothing for an empty log", () => {
    expect(selectTargets(input([quest({ id: 1 })], positions), logMode)).toEqual([]);
  });
});

describe("selectTargets edge cases", () => {
  it("keeps the pinned quest through the grey, elite and zone filters", () => {
    const pinned = quest({ id: 1, level: 1, isElite: true, zoneAreaId: 40 });
    const other = quest({ id: 2, level: 1, isElite: true, zoneAreaId: 40 });
    const positions: Positions = { "1:accept:null": [at(5)], "2:accept:null": [at(6)] };
    const strict = opts({ showTrivial: false, showElite: false, mode: "zone", zoneAreaId: 10, pinnedQuestId: 1 });
    expect(selectTargets(input([pinned, other], positions, { player: player({ level: 30 }) }), strict).map((t) => t.questId)).toEqual([1]);
  });

  it("zone mode without a zone returns nothing", () => {
    const q = quest({ id: 1, zoneAreaId: null });
    expect(selectTargets(input([q], { "1:accept:null": [at(1)] }), opts({ mode: "zone", zoneAreaId: null }))).toEqual([]);
  });

  it("accept uses the nearest starter", () => {
    const targets = selectTargets(input([quest({ id: 1 })], { "1:accept:null": [at(80), at(15), at(40)] }), opts());
    expect(targets[0].pos).toEqual(at(15));
  });

  it("objective picks the finite cluster over a NaN-time one", () => {
    const q = quest({ id: 1, objectives: [objective(1)] });
    const positions: Positions = { "1:objective:1": [at(1000), at(30)] };
    const timeTo = (p: WorldPos): number => (p.x === 1000 ? NaN : p.x);
    const targets = selectTargets(input([q], positions, { log: new Map([[1, logged(false)]]), timeTo }), opts());
    expect(targets[0].pos).toEqual(at(30));
    expect(targets[0].seconds).toBe(30);
  });

  it("reuses the clusters of an objective across refreshes", () => {
    let reads = 0;
    const q = quest({ id: 1, objectives: [objective(1)] });
    const spawns = [at(10), at(20)];
    const cached = input([q], {}, {
      log: new Map([[1, logged(false)]]),
      positionsFor: () => (reads++, spawns),
    });
    const [first] = selectTargets(cached, opts());
    const [second] = selectTargets({ ...cached, timeTo: (p) => p.x + 1 }, opts());
    expect(reads).toBe(1);
    expect(second.cluster).toBe(first.cluster);
    expect(second.seconds).toBe(first.seconds + 1);
  });

  it("calls timeTo once per position", () => {
    let calls = 0;
    selectTargets(input([quest({ id: 1 })], { "1:accept:null": [at(5), at(9)] }, { timeTo: (p) => (calls++, p.x) }), opts());
    expect(calls).toBe(2);
  });
});

describe("zoneProgress", () => {
  it("counts completed over zone quests the race and class can take", () => {
    const quests = [
      quest({ id: 1, zoneAreaId: 10 }),
      quest({ id: 2, zoneAreaId: 10 }),
      quest({ id: 3, zoneAreaId: 10, races: 2 }),
      quest({ id: 4, zoneAreaId: 10, classes: 4 }),
      quest({ id: 5, zoneAreaId: 20 }),
    ];
    const p = player({ raceMask: 1, classMask: 1 });
    expect(zoneProgress(quests, new Set([1, 5]), 10, p)).toEqual({ done: 1, total: 2 });
  });
});

describe("zoneTotals", () => {
  it("counts every zone in one pass with the zoneProgress rules", () => {
    const quests = [
      quest({ id: 1, zoneAreaId: 10 }),
      quest({ id: 2, zoneAreaId: 10 }),
      quest({ id: 3, zoneAreaId: 10, races: 2 }),
      quest({ id: 5, zoneAreaId: 20 }),
      quest({ id: 6, zoneAreaId: null }),
    ];
    const totals = zoneTotals(quests, new Set([1, 5]), player());
    expect([...totals.entries()]).toEqual([
      [10, { done: 1, total: 2 }],
      [20, { done: 1, total: 1 }],
    ]);
  });

  it("only counts quests Completion can suggest, so a zone can reach 100%", () => {
    const quests = [
      quest({ id: 1, zoneAreaId: 10 }),
      quest({ id: 2, zoneAreaId: 10, repeatable: true }),
      quest({ id: 3, zoneAreaId: 10, hasUnsupportedRequirement: true }),
      quest({ id: 4, zoneAreaId: 10, exclusiveTo: [5] }),
      quest({ id: 5, zoneAreaId: 10, exclusiveTo: [4] }),
      quest({ id: 6, zoneAreaId: 10, requiredLevel: 50 }),
    ];
    expect(zoneTotals(quests, new Set([1, 2, 5]), player()).get(10)).toEqual({ done: 2, total: 3 });
    expect(zoneTotals(quests, new Set(), player()).get(10)).toEqual({ done: 0, total: 4 });
  });
});

describe("selectTargets on-the-way cluster", () => {
  const xy = (x: number, y: number): WorldPos => ({ continent: 0, x, y });
  const yards = (a: WorldPos, b: WorldPos): number => Math.hypot(a.x - b.x, a.y - b.y);
  const fromOrigin = (p: WorldPos): number => yards(p, xy(0, 0));
  const mobs = quest({ id: 1, objectives: [objective(1)] });
  const escort = quest({ id: 2 });
  const run = (spawns: WorldPos[], others: Positions, between: CompletionInput["between"] | null = yards) =>
    selectTargets(
      input([mobs, escort], { "1:objective:1": spawns, ...others }, {
        log: new Map([[1, logged(false)]]),
        timeTo: fromOrigin,
        ...(between == null ? {} : { between }),
      }),
      opts(),
    ).find((t) => t.questId === 1);

  it("farms the cluster on the way to another target when it is at most a minute farther", () => {
    const target = run([xy(0, 30), xy(80, 0)], { "2:accept:null": [xy(100, 0)] });
    expect(target?.pos).toEqual(xy(80, 0));
    expect(target?.seconds).toBe(80);
  });

  it("keeps the nearest cluster when the one on the way is more than a minute farther", () => {
    expect(run([xy(0, 20), xy(85, 0)], { "2:accept:null": [xy(100, 0)] })?.pos).toEqual(xy(0, 20));
  });

  it("keeps the nearest cluster without another target, or without a walking estimate", () => {
    expect(run([xy(0, 30), xy(80, 0)], {})?.pos).toEqual(xy(0, 30));
    expect(run([xy(0, 30), xy(80, 0)], { "2:accept:null": [xy(100, 0)] }, null)?.pos).toEqual(xy(0, 30));
  });

  it("keeps the nearest cluster when it is on the way already", () => {
    expect(run([xy(15, 5), xy(80, 0)], { "2:accept:null": [xy(100, 0)] })?.pos).toEqual(xy(15, 5));
  });

  it("ignores a target that cannot be reached", () => {
    const target = selectTargets(
      input([mobs, escort], { "1:objective:1": [xy(0, 30), xy(80, 0)], "2:accept:null": [xy(100, 0)] }, {
        log: new Map([[1, logged(false)]]),
        timeTo: (p) => (p.x === 100 ? Infinity : fromOrigin(p)),
        between: yards,
      }),
      opts(),
    ).find((t) => t.questId === 1);
    expect(target?.pos).toEqual(xy(0, 30));
  });

  // QuestieDB v1.1.6, Hillsbrad Foothills (3200 x 2133.33 yards, wago UiMapAssignment 1424): Syndicate Watchman (2261)
  // for WANTED: Syndicate Personnel (549), Drull's Locked ball and chain (1721) for The Rescue (498) inside Durnholde Keep.
  it("sends a Horde player south of Tarren Mill to the Durnholde watchmen next to The Rescue, not to the nearer camp", () => {
    const hillsbrad = (x: number, y: number): WorldPos => xy((x * 3200) / 100, (y * 2133.333) / 100);
    const watchmen = [
      [82.9, 44.42], [78.8, 47.58], [81.74, 47.53], [81.76, 44.62], [83.82, 40.9], [82.88, 40.33], [75.73, 44.05], [74.37, 40.5],
      [75.15, 37.95], [74.77, 39.11], [65.78, 48.49], [67.05, 46.24], [67.07, 47.7], [67.2, 50.21], [67.6, 47.59], [77.25, 39.01],
      [81.65, 39.8], [82.07, 39.63], [79.37, 46.8], [79.21, 40.19], [77.84, 40.37], [77.91, 41.35], [78.31, 41.36], [79.61, 39.37],
      [79.55, 40.06], [79.83, 40.76], [75.36, 39.7], [80.41, 40.72], [79.75, 44.57], [78.75, 45.24], [79.54, 45.55], [78.19, 44.45],
      [75.97, 41.48], [76.39, 41.16], [76.23, 40.83], [76.67, 42.74], [75.23, 42.07], [76.74, 44.19], [76.66, 46.77], [76.36, 46.41],
      [77.16, 45.25], [78.18, 43.19], [78.14, 46.5], [79.71, 43.17], [81.16, 41.95], [81.68, 41.27], [80.75, 43.81], [80.6, 46.02],
      [81.92, 44.6], [82.68, 41.52], [82.01, 43.22], [80.11, 45.43],
    ].map(([x, y]) => hillsbrad(x, y));
    const player = hillsbrad(65, 38);
    const ball = hillsbrad(75.33, 41.5);
    const run7 = (p: WorldPos): number => yards(player, p) / 7;
    const rescue = quest({ id: 498, objectives: [{ kind: "object", id: 1721, required: 1, index: 1 }] });
    const wanted = quest({ id: 549, objectives: [objective(1)] });
    const pick = (between: CompletionInput["between"] | null) =>
      selectTargets(
        input([wanted, rescue], { "549:objective:1": watchmen, "498:objective:1": [ball] }, {
          log: new Map([[498, logged(false)], [549, logged(false)]]),
          timeTo: run7,
          ...(between == null ? {} : { between }),
        }),
        opts(),
      ).find((t) => t.questId === 549);
    const camp = pick(null);
    expect(camp?.pos != null && yards(camp.pos, hillsbrad(67.3, 46.9)) < 30).toBe(true);
    const keep = pick((a, b) => (yards(a, b) * 1.25) / 7);
    expect(keep?.pos != null && yards(keep.pos, ball) < 100).toBe(true);
    expect((keep?.seconds ?? Infinity) - (camp?.seconds ?? 0)).toBeLessThan(60);
  });
});

describe("selectTargets pickup first", () => {
  const xy = (x: number, y: number): WorldPos => ({ continent: 0, x, y });
  const yards = (a: WorldPos, b: WorldPos): number => Math.hypot(a.x - b.x, a.y - b.y);
  const there = quest({ id: 1, objectives: [objective(1)] });
  const sameArea = quest({ id: 3, objectives: [objective(1)] });
  const order = (giver: WorldPos, spawns: WorldPos[], overrides: Partial<CompletionInput> = {}, zone: Positions = { "1:objective:1": [xy(100, 0)] }) =>
    selectTargets(
      input([there, sameArea], { ...zone, "3:accept:null": [giver], "3:objective:1": spawns }, {
        log: new Map([[1, logged(false)]]),
        timeTo: (p) => yards(p, xy(0, 0)),
        between: yards,
        ...overrides,
      }),
      opts(),
    ).map((t) => [t.questId, t.kind]);

  it("picks up a quest whose objectives are in the area first when it costs at most a minute", () => {
    expect(order(xy(110, 20), [xy(110, 0)])).toEqual([[3, "accept"], [1, "objective"]]);
  });

  it("does the same before a turn-in", () => {
    const log = new Map([[1, logged(true)]]);
    expect(order(xy(110, 20), [xy(110, 0)], { log }, { "1:turnin:null": [xy(100, 0)] })).toEqual([[3, "accept"], [1, "turnin"]]);
  });

  it("goes to the area first when the pickup costs more than a minute", () => {
    expect(order(xy(100, 70), [xy(110, 0)])).toEqual([[1, "objective"], [3, "accept"]]);
  });

  it("goes to the area first when the quest's objectives are elsewhere", () => {
    expect(order(xy(110, 20), [xy(500, 0)])).toEqual([[1, "objective"], [3, "accept"]]);
  });

  it("goes to the area first with a full quest log or without a walking estimate", () => {
    const inLog = new Set(Array.from({ length: 20 }, (_, i) => 1000 + i));
    expect(order(xy(110, 20), [xy(110, 0)], { player: player({ inLog }) })).toEqual([[1, "objective"], [3, "accept"]]);
    const noWalk = selectTargets(
      input([there, sameArea], { "1:objective:1": [xy(100, 0)], "3:accept:null": [xy(110, 20)], "3:objective:1": [xy(110, 0)] }, {
        log: new Map([[1, logged(false)]]),
        timeTo: (p) => yards(p, xy(0, 0)),
      }),
      opts(),
    );
    expect(noWalk.map((t) => t.questId)).toEqual([1, 3]);
  });
});
