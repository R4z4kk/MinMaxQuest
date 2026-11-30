import { beforeAll, describe, expect, it } from "vitest";
import type { WorldPos } from "../src/core/geometry";
import { setLocale } from "../src/core/l10n";
import { loadCharDb } from "../src/core/storage";
import type { QuestInfo } from "../src/data/questRepository";
import { CHOKE_ADVANCE_YARDS, createEngine, describeTarget, pullIndex, sameKey, type PlayerSnapshot } from "../src/game/engine";
import type { ViaStep } from "../src/travel/passages";
import { lostXp } from "../src/quests/followUps";
import type { Target } from "../src/targets/completion";
import type { TravelHop } from "../src/travel/graph";

const at = (x: number, y = 0): WorldPos => ({ continent: 0, x, y });

function quest(id: number, over: Partial<QuestInfo> = {}): QuestInfo {
  return {
    id, name: `Q${id}`, level: 10, requiredLevel: 1, requiredMaxLevel: null, races: 0, classes: 0,
    preGroup: [], preSingle: [], exclusiveTo: [], nextInChain: null, children: [],
    starterNpcs: [], starterObjects: [], starterItems: [], finisherNpcs: [], finisherObjects: [],
    objectives: [], baseXp: 1000, hasUnsupportedRequirement: false, repeatable: false, seasonal: false, clothDonation: false, isElite: false, zoneAreaId: null,
    ...over,
  };
}

function target(questId: number, over: Partial<Target> = {}): Target {
  return {
    questId, kind: "accept", objectiveIndex: null, pos: at(questId * 10), cluster: null, otherSpots: 0, seconds: questId, penaltySec: 0,
    questLevel: 10, trivial: false, elite: false, zoneAreaId: null, route: null, ...over,
  };
}

function step(index: number, label: string): Target {
  return target(0, { questId: null, kind: "route", pos: at(index * 100), seconds: index, route: { index, type: "grind", label } });
}

function snapshot(): PlayerSnapshot {
  return {
    pos: at(0),
    state: { level: 10, raceMask: 1, classMask: 1, completed: new Set(), inLog: new Set() },
    log: new Map(),
    greenRange: 5,
    faction: "A",
    hearth: { ready: false, pos: null },
    maxLevel: 60,
    xpIntoLevel: 0,
  };
}

function setup(initial: Target[], quests: QuestInfo[] = []) {
  const world = {
    clock: 0,
    snap: snapshot() as PlayerSnapshot | null,
    list: initial,
    hop: null as TravelHop | null,
    completionCalls: 0,
    route: null as Target[] | null,
    routeCalls: 0,
    changes: 0,
    taxi: false,
    ms: 0,
    msStep: 0,
    via: (() => null) as (from: WorldPos, goal: WorldPos) => { pos: WorldPos; rest: number; region: number }[] | null,
    viaCalls: [] as { from: WorldPos; goal: WorldPos }[],
    // Regions split at x = 100 and x = 200, as the chokepoint tests lay them out.
    region: (pos: WorldPos): number | null => (pos.x < 100 ? 0 : pos.x < 200 ? 1 : 2),
    pull: pullIndex as (pos: WorldPos, via: ViaStep[], goal: WorldPos) => number,
    skipAhead: ((_pos, _via, _goal, index) => index) as (pos: WorldPos, via: ViaStep[], goal: WorldPos, index: number) => number,
    walkEachRegion: false,
    tickAim: (() => false) as (pos: WorldPos, goal: WorldPos | null) => boolean,
    aimGoals: [] as (WorldPos | null)[],
  };
  const byId = new Map(quests.map((q) => [q.id, q]));
  const db = loadCharDb(null);
  const engine = createEngine(
    {
      now: () => world.clock,
      readPlayer: () => world.snap,
      readPosition: () => world.snap?.pos ?? null,
      completion: () => {
        world.completionCalls++;
        return world.list;
      },
      route: () => {
        world.routeCalls++;
        return world.route;
      },
      firstHop: () => world.hop,
      getQuest: (id) => byId.get(id) ?? null,
      allQuests: () => quests,
      onTargets: () => {},
      onTaxi: () => world.taxi,
      clockMs: () => (world.ms += world.msStep),
      walkVia: (from, goal) => {
        world.viaCalls.push({ from, goal });
        return world.via(from, goal);
      },
      regionAt: (pos) => world.region(pos),
      pull: (pos, via, goal) => world.pull(pos, via, goal),
      skipAhead: (pos, via, goal, index) => world.skipAhead(pos, via, goal, index),
      walkEachRegion: () => world.walkEachRegion,
      tickAim: (pos, goal) => {
        world.aimGoals.push(goal);
        return world.tickAim(pos, goal);
      },
    },
    db,
  );
  engine.onChange(() => world.changes++);
  return { engine, db, world };
}

beforeAll(() => setLocale("enUS"));

describe("refreshTargets", () => {
  it("runs completion at most once per 2 s without force", () => {
    const { engine, world } = setup([target(1)]);
    engine.refreshTargets(false);
    world.clock = 1.9;
    engine.refreshTargets(false);
    expect(world.completionCalls).toBe(1);
    world.clock = 2;
    if (world.snap != null) world.snap.pos = at(20);
    engine.refreshTargets(false);
    expect(world.completionCalls).toBe(2);
  });

  it("skips an unforced refresh while the player stays within 10 yards", () => {
    const { engine, world } = setup([target(1)]);
    engine.refreshTargets(false);
    world.clock = 5;
    if (world.snap != null) world.snap.pos = at(9);
    engine.refreshTargets(false);
    expect(world.completionCalls).toBe(1);
    if (world.snap != null) world.snap.pos = at(11);
    engine.refreshTargets(false);
    expect(world.completionCalls).toBe(2);
    world.clock = 5.1;
    engine.refreshTargets(true);
    expect(world.completionCalls).toBe(3);
  });

  it("skips unforced refreshes on a taxi but still runs forced ones", () => {
    const { engine, world } = setup([target(1)]);
    engine.refreshTargets(false);
    world.taxi = true;
    world.clock = 5;
    if (world.snap != null) world.snap.pos = at(500);
    engine.refreshTargets(false);
    expect(world.completionCalls).toBe(1);
    engine.refreshTargets(true);
    expect(world.completionCalls).toBe(2);
  });

  it("measures the first and the last full refresh", () => {
    const { engine, world } = setup([target(1)]);
    expect(engine.profile()).toEqual({ first: null, last: null });
    world.msStep = 4;
    engine.refreshTargets(true);
    world.msStep = 1;
    engine.refreshTargets(true);
    expect(engine.profile()).toEqual({ first: 4, last: 1 });
  });

  it("bypasses the throttle when forced", () => {
    const { engine, world } = setup([target(1)]);
    engine.refreshTargets(false);
    world.clock = 0.1;
    engine.refreshTargets(true);
    expect(world.completionCalls).toBe(2);
  });

  it("refreshTargets with null player position keeps previous list", () => {
    const { engine, world } = setup([target(1), target(2)]);
    engine.refreshTargets(true);
    world.snap = { ...snapshot(), pos: null };
    world.list = [target(3)];
    engine.refreshTargets(true);
    expect(engine.targets().map((t) => t.questId)).toEqual([1, 2]);
    expect(world.completionCalls).toBe(1);
  });

  it("keeps the previous list when the player cannot be read", () => {
    const { engine, world } = setup([target(1)]);
    engine.refreshTargets(true);
    world.snap = null;
    engine.refreshTargets(true);
    expect(engine.targets().map((t) => t.questId)).toEqual([1]);
  });

  it("excludes skipped quests", () => {
    const { engine, db } = setup([target(1), target(2)]);
    db.skippedQuests.push(1);
    engine.refreshTargets(true);
    expect(engine.targets().map((t) => t.questId)).toEqual([2]);
    expect(engine.current()?.questId).toBe(2);
  });

  it("notifies only when the list or current target changes", () => {
    const { engine, world } = setup([target(1)]);
    engine.refreshTargets(true);
    engine.refreshTargets(true);
    expect(world.changes).toBe(1);
    world.list = [target(1, { seconds: 50 })];
    engine.refreshTargets(true);
    expect(world.changes).toBe(2);
  });
});

describe("pin", () => {
  it("notifies listeners on pin and unpin even when the current target is unchanged", () => {
    const { engine, world } = setup([target(1)]);
    engine.refreshTargets(true);
    const before = world.changes;
    engine.pin(1);
    expect(world.changes).toBe(before + 1);
    engine.pin(null);
    expect(world.changes).toBe(before + 2);
  });

  it("notifies listeners when skipping clears the pin", () => {
    const { engine, world } = setup([target(1), target(2)], [quest(1), quest(2)]);
    engine.refreshTargets(true);
    engine.pin(2);
    const before = world.changes;
    engine.skip(2, false);
    expect(world.changes).toBeGreaterThan(before);
  });

  it("recomputes the targets on pin and unpin so filters can let the pinned quest through", () => {
    const { engine, world } = setup([target(1)]);
    engine.refreshTargets(true);
    world.list = [target(1), target(7)];
    engine.pin(7);
    expect(world.completionCalls).toBe(2);
    expect(engine.current()?.questId).toBe(7);
    engine.pin(null);
    expect(world.completionCalls).toBe(3);
  });

  it("makes current the best target of the pinned quest", () => {
    const { engine, db } = setup([target(1), target(7, { seconds: 2 }), target(7, { seconds: 3, kind: "turnin" })]);
    engine.refreshTargets(true);
    engine.pin(7);
    expect(db.pinnedQuestId).toBe(7);
    expect(engine.current()).toMatchObject({ questId: 7, seconds: 2 });
  });

  it("falls back to the first target but keeps the pin when the quest has none", () => {
    const { engine, db } = setup([target(1), target(2)]);
    engine.refreshTargets(true);
    engine.pin(9);
    expect(engine.current()?.questId).toBe(1);
    expect(db.pinnedQuestId).toBe(9);
  });

  it("is cleared once the pinned quest is turned in", () => {
    const { engine, db, world } = setup([target(1), target(7)]);
    engine.refreshTargets(true);
    engine.pin(7);
    world.snap?.state.completed.add(7);
    world.list = [target(1)];
    engine.refreshTargets(true);
    expect(db.pinnedQuestId).toBeNull();
    expect(engine.current()?.questId).toBe(1);
  });
});

describe("skip", () => {
  it("skips directly when the quest has no follow-ups", () => {
    const { engine, db } = setup([target(1), target(2)], [quest(1), quest(2)]);
    engine.refreshTargets(true);
    const result = engine.skip(1, false);
    expect(result.needsConfirm).toBe(false);
    expect(db.skippedQuests).toEqual([1]);
    expect(engine.targets().map((t) => t.questId)).toEqual([2]);
  });

  it("asks for confirmation when follow-ups would be lost", () => {
    const quests = [quest(1, { nextInChain: 2 }), quest(2, { level: 12 })];
    const { engine, db } = setup([target(1)], quests);
    engine.refreshTargets(true);
    const result = engine.skip(1, false);
    expect(result.needsConfirm).toBe(true);
    expect(result.followUps.map((q) => q.id)).toEqual([2]);
    expect(result.lost).toEqual(lostXp(quests, 10, 60));
    expect(db.skippedQuests).toEqual([]);
    expect(engine.skip(1, true).needsConfirm).toBe(false);
    expect(db.skippedQuests).toEqual([1]);
  });

  it("reports the lost XP as unknown without a player snapshot", () => {
    const { engine, world } = setup([], [quest(1, { nextInChain: 2 }), quest(2)]);
    world.snap = null;
    const result = engine.skip(1, false);
    expect(result.needsConfirm).toBe(true);
    expect(result.lost).toBeNull();
  });

  it("clears the pin of a skipped quest", () => {
    const { engine, db } = setup([target(1)], [quest(1)]);
    engine.pin(1);
    engine.skip(1, false);
    expect(db.pinnedQuestId).toBeNull();
  });
});

describe("unskip", () => {
  it("re-activates one skipped quest or all of them", () => {
    const { engine, db } = setup([target(1), target(2), target(3)], [quest(1), quest(2), quest(3)]);
    engine.refreshTargets(true);
    engine.skip(1, false);
    engine.skip(2, false);
    expect(engine.skipped()).toEqual([1, 2]);
    expect(engine.unskip(1)).toBe(true);
    expect(engine.unskip(1)).toBe(false);
    expect(engine.targets().map((t) => t.questId)).toEqual([1, 3]);
    expect(engine.unskipAll()).toBe(1);
    expect(db.skippedQuests).toEqual([]);
    expect(engine.targets().map((t) => t.questId)).toEqual([1, 2, 3]);
  });
});

describe("arrowTarget", () => {
  it("is null without targets", () => {
    const { engine } = setup([]);
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toBeNull();
  });

  it("shows only the quest name for an objective, other labels keep the objective number", () => {
    const objective = target(1, { kind: "objective", objectiveIndex: 1, pos: at(10) });
    const { engine } = setup([objective], [quest(1, { name: "Wolves" })]);
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(10), label: "Wolves", restYards: 0 });
    expect(describeTarget(objective, quest(1, { name: "Wolves" }))).toBe("Wolves · objective 1");
  });

  it("points at the target with the quest name and kind", () => {
    const { engine } = setup([target(1)], [quest(1, { name: "Wolves" })]);
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(10), label: "Wolves · pick up", restYards: 0 });
  });

  it("points at the flight master or the boat when the route starts with one", () => {
    const { engine, world } = setup([target(1)], [quest(1)]);
    world.hop = { kind: "taxi", pos: at(500), taxiNodeId: 2 };
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(500), label: "Go to the flight master", restYards: 0 });
    world.hop = { kind: "boat", pos: at(600), taxiNodeId: null };
    world.clock = 5;
    world.list = [target(1, { seconds: 9 })];
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(600), label: "Take the boat", restYards: 0 });
  });

  it("points at the portal when the route starts with one", () => {
    const { engine, world } = setup([target(1)], [quest(1)]);
    world.hop = { kind: "portal", pos: at(700), taxiNodeId: null };
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(700), label: "Take the portal", restYards: 0 });
  });

  it("asks to use the hearthstone when the route starts with it", () => {
    const { engine, world } = setup([target(1)], [quest(1)]);
    world.hop = { kind: "hearth", pos: at(0), taxiNodeId: null };
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(0), label: "Use Hearthstone", restYards: 0 });
  });

  it("aims a purchase at the nearest auctioneer instead of looping through them", () => {
    const cluster = { center: at(15), points: [at(25), at(10), at(18)] };
    const buy = target(1, { kind: "objective", objectiveIndex: 2, pos: at(15), cluster, obtain: { how: "buy", item: "Runecloth", count: 30 } });
    const { engine, world } = setup([buy], [quest(1)]);
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(10), label: "Q1 · Buy Runecloth ×30 at the Auction House", restYards: 0 });
    if (world.snap != null) world.snap.pos = at(11);
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(at(10));
    if (world.snap != null) world.snap.pos = at(19);
    world.clock = 3;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(at(18));
  });

  it("cycles through the kill loop within 25 yards", () => {
    const points = [at(100), at(40)];
    const cluster = { center: at(70), points };
    const objective = target(1, { kind: "objective", objectiveIndex: 2, pos: at(70), cluster });
    const { engine, world } = setup([objective], [quest(1, { name: "Boars" })]);
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(40), label: "Boars", restYards: 0 });
    if (world.snap != null) world.snap.pos = at(30);
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(at(100));
  });

  it("exposes the current waypoint and restarts the loop when the waypoint list changes", () => {
    const first = target(1, { kind: "objective", objectiveIndex: 2, pos: at(70), cluster: { center: at(70), points: [at(100), at(40)] } });
    const { engine, world } = setup([first], [quest(1)]);
    engine.refreshTargets(true);
    expect(engine.waypoint()).toEqual(at(40));
    if (world.snap != null) world.snap.pos = at(30);
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(engine.waypoint()).toEqual(at(100));
    world.list = [target(1, { kind: "objective", objectiveIndex: 2, pos: at(70), cluster: { center: at(70), points: [at(100), at(40), at(60)] } })];
    world.clock = 3;
    engine.refreshTargets(true);
    expect(engine.waypoint()).toEqual(at(40));
  });

  it("keeps the same object while nothing changes", () => {
    const { engine, world } = setup([target(1)], [quest(1)]);
    engine.refreshTargets(true);
    const first = engine.arrowTarget();
    world.list = [target(1)];
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toBe(first);
  });
});

describe("arrow through chokepoints", () => {
  const c1 = at(100, 50);
  const c2 = at(200, 50);
  const far = (): Target => target(1, { pos: at(300) });
  const twoChokes = () => [{ pos: c1, rest: 300, region: 1 }, { pos: c2, rest: 120, region: 2 }];
  const moveTo = (world: { snap: PlayerSnapshot | null }, pos: WorldPos) => {
    if (world.snap != null) world.snap.pos = pos;
  };

  it("aims at the first chokepoint and shows the yards left on the whole walk", () => {
    const { engine, world } = setup([far()], [quest(1, { name: "Wolves" })]);
    world.via = twoChokes;
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: c1, label: "Wolves · pick up", restYards: 300 });
    expect(world.viaCalls).toEqual([{ from: at(0), goal: at(300) }]);
  });

  it("moves to the next chokepoint within 15 yd without waiting for a refresh", () => {
    expect(CHOKE_ADVANCE_YARDS).toBe(15);
    const { engine, world } = setup([far()], [quest(1)]);
    world.via = twoChokes;
    engine.refreshTargets(true);
    moveTo(world, at(100, 36));
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(world.completionCalls).toBe(1);
    expect(world.viaCalls).toHaveLength(1);
    expect(engine.arrowTarget()).toMatchObject({ pos: c2, restYards: 120 });
    moveTo(world, at(200, 36));
    world.clock = 1;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()).toMatchObject({ pos: at(300), restYards: 0 });
  });

  it("skips the chokepoints already within 15 yd on a refresh", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    world.via = twoChokes;
    moveTo(world, at(100, 40));
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toMatchObject({ pos: c2, restYards: 120 });
  });

  it("waits within 15 yd of a chokepoint until the player stands in the region it enters", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    world.via = twoChokes;
    engine.refreshTargets(true);
    moveTo(world, at(99, 40));
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(c1);
    moveTo(world, at(101, 40));
    world.clock = 1;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(c2);
  });

  it("passes a chokepoint whose far side never shows on the region map once the player walks away from it", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    world.region = () => 0;
    world.via = twoChokes;
    engine.refreshTargets(true);
    moveTo(world, at(100, 40));
    world.clock = 0.5;
    engine.refreshTargets(false);
    moveTo(world, at(100, 45));
    world.clock = 0.7;
    engine.refreshTargets(false);
    world.clock = 0.9;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(c1);
    moveTo(world, at(110, 45));
    world.clock = 1.1;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(c2);
    moveTo(world, at(118, 40));
    world.clock = 3;
    engine.refreshTargets(true);
    expect(world.viaCalls).toHaveLength(2);
    expect(engine.arrowTarget()?.pos).not.toEqual(c1);
  });

  it("does not aim back at a crossed chokepoint the refreshed walk still lists", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    world.via = twoChokes;
    engine.refreshTargets(true);
    moveTo(world, at(100, 36));
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(c2);
    world.via = () => [{ pos: c1, rest: 290, region: 1 }, { pos: c2, rest: 120, region: 2 }];
    moveTo(world, at(120, 10));
    world.clock = 3;
    engine.refreshTargets(true);
    expect(world.viaCalls).toHaveLength(2);
    expect(engine.arrowTarget()).toMatchObject({ pos: c2, restYards: 120 });
    world.region = () => 0;
    moveTo(world, at(110, 30));
    world.clock = 6;
    engine.refreshTargets(true);
    expect(engine.arrowTarget()?.pos).not.toEqual(c1);
  });

  it("aims at a crossed chokepoint again once the player is a cell deep back in the region before it", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    world.via = twoChokes;
    engine.refreshTargets(true);
    moveTo(world, at(100, 36));
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(c2);
    moveTo(world, at(60, 50));
    world.clock = 3;
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toMatchObject({ pos: c1, restYards: 300 });
  });

  it("forgets the crossed chokepoints when the goal changes", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    world.via = twoChokes;
    engine.refreshTargets(true);
    moveTo(world, at(100, 36));
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(c2);
    world.list = [target(1, { pos: at(310) })];
    moveTo(world, at(120, 10));
    world.clock = 3;
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toMatchObject({ pos: c1, restYards: 300 });
  });

  it("skipAhead moves to the next turn in sight, one per tick, never back", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    world.via = twoChokes;
    world.skipAhead = (_pos, via, _goal, index) => Math.min(index + 1, via.length);
    engine.refreshTargets(true);
    expect(engine.arrowTarget()?.pos).toEqual(c1);
    moveTo(world, at(50, 0));
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(c2);
    world.clock = 1;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()).toMatchObject({ pos: at(300), restYards: 0 });
    world.clock = 1.5;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(at(300));
  });

  it("light deps keep today's aims", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    world.via = twoChokes;
    engine.refreshTargets(true);
    moveTo(world, at(50, 0));
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()?.pos).toEqual(c1);
  });

  it("re-fetches the walk on the tick the aim's field reaches the player, aiming at its first turn", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    const turn = at(40, 30);
    let ready = false;
    world.via = () => (ready ? [{ pos: turn, rest: 280, region: 0 }] : []);
    world.tickAim = () => ready;
    world.pull = () => 0;
    engine.refreshTargets(true);
    expect(engine.arrowTarget()?.pos).toEqual(at(300));
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(world.viaCalls).toHaveLength(1);
    ready = true;
    world.clock = 1;
    engine.refreshTargets(false);
    expect(world.viaCalls).toHaveLength(2);
    expect(engine.arrowTarget()).toMatchObject({ pos: turn, restYards: 280 });
    expect(world.aimGoals).toEqual([at(300), at(300)]);
  });

  it("ticks the aim with no goal once the arrow is cleared", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    engine.refreshTargets(true);
    world.list = [];
    world.clock = 2;
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toBeNull();
    world.clock = 2.5;
    engine.refreshTargets(false);
    expect(world.aimGoals).toEqual([null]);
  });

  describe("walkEachRegion", () => {
    const enter = () => {
      const { engine, world } = setup([far()], [quest(1)]);
      world.via = twoChokes;
      engine.refreshTargets(true);
      moveTo(world, at(101, 40));
      world.clock = 0.5;
      engine.refreshTargets(false);
      return { engine, world };
    };

    it("re-fetches the walk once after entering a new region", () => {
      const { engine, world } = setup([far()], [quest(1)]);
      world.walkEachRegion = true;
      world.pull = () => 0;
      world.via = (from) => (from.x < 100 ? twoChokes() : [{ pos: c2, rest: 120, region: 2 }, { pos: at(210, 50), rest: 100, region: 2 }]);
      engine.refreshTargets(true);
      moveTo(world, at(101, 40));
      world.clock = 0.5;
      engine.refreshTargets(false);
      expect(world.viaCalls).toHaveLength(2);
      expect(engine.arrowTarget()).toMatchObject({ pos: c2, restYards: 120 });
      moveTo(world, at(102, 40));
      world.clock = 1;
      engine.refreshTargets(false);
      expect(world.viaCalls).toHaveLength(2);
    });

    it("never re-fetches on a tick when false", () => {
      const { world } = enter();
      expect(world.viaCalls).toHaveLength(1);
    });
  });

  it("routes the walk to the flight master through chokepoints", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    world.hop = { kind: "taxi", pos: at(500), taxiNodeId: 2 };
    world.via = () => [{ pos: c1, rest: 600, region: 1 }];
    engine.refreshTargets(true);
    expect(world.viaCalls).toEqual([{ from: at(0), goal: at(500) }]);
    expect(engine.arrowTarget()).toEqual({ pos: c1, label: "Go to the flight master", restYards: 600 });
  });

  it("keeps today's arrow when walkVia is null or empty", () => {
    const { engine, world } = setup([far()], [quest(1, { name: "Wolves" })]);
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(300), label: "Wolves · pick up", restYards: 0 });
    world.via = () => [];
    world.list = [target(1, { pos: at(300), seconds: 9 })];
    world.clock = 3;
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(300), label: "Wolves · pick up", restYards: 0 });
  });

  it("aims at the next loop point once the loop advances and refetches the walk on the next refresh", () => {
    const cluster = { center: at(70), points: [at(100), at(40)] };
    const objective = target(1, { kind: "objective", objectiveIndex: 2, pos: at(70), cluster });
    const { engine, world } = setup([objective], [quest(1)]);
    world.via = (_from, goal) => [{ pos: at(goal.x, 60), rest: 80, region: 1 }];
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toMatchObject({ pos: at(40, 60), restYards: 80 });
    moveTo(world, at(30));
    world.clock = 0.5;
    engine.refreshTargets(false);
    expect(world.viaCalls).toHaveLength(1);
    expect(engine.arrowTarget()).toMatchObject({ pos: at(100), restYards: 0 });
    expect(engine.waypoint()).toEqual(at(100));
    world.clock = 3;
    engine.refreshTargets(true);
    expect(world.viaCalls[1]).toEqual({ from: at(30), goal: at(100) });
    expect(engine.arrowTarget()).toMatchObject({ pos: at(100, 60), restYards: 80 });
    expect(engine.waypoint()).toEqual(at(100));
  });

  it("redraws when only the yards left change", () => {
    const { engine, world } = setup([far()], [quest(1)]);
    world.via = () => [{ pos: c1, rest: 300, region: 1 }];
    engine.refreshTargets(true);
    const first = engine.arrowTarget();
    world.via = () => [{ pos: c1, rest: 310, region: 1 }];
    world.clock = 3;
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).not.toBe(first);
    expect(engine.arrowTarget()?.restYards).toBe(310);
  });
});

describe("arrow pulled past chokepoints the straight line clears", () => {
  const c0 = at(150, 40);
  const c1 = at(300, 120);
  const c2 = at(600, -100);
  const goal = at(1000);
  const run = (via: { pos: WorldPos; rest: number; region: number }[]) => {
    const { engine, world } = setup([target(1, { pos: goal })], [quest(1)]);
    world.via = () => via;
    engine.refreshTargets(true);
    return engine.arrowTarget();
  };

  it("aims at the goal across an open plain", () => {
    expect(run([{ pos: c1, rest: 700, region: 1 }, { pos: c2, rest: 420, region: 2 }])).toMatchObject({ pos: goal, restYards: 0 });
  });

  it("keeps a real pass as the aim", () => {
    expect(run([{ pos: c1, rest: 1400, region: 1 }, { pos: c2, rest: 900, region: 2 }])).toMatchObject({ pos: c1, restYards: 1400 });
  });

  it("stops at the last chokepoint before a real detour", () => {
    expect(run([{ pos: c0, rest: 1500, region: 1 }, { pos: c1, rest: 1320, region: 2 }, { pos: c2, rest: 900, region: 3 }])).toMatchObject({ pos: c1, restYards: 1320 });
  });
});

describe("zoneProgress", () => {
  it("is null before the first read and counts completed zone quests after", () => {
    const quests = [quest(1, { zoneAreaId: 12 }), quest(2, { zoneAreaId: 12 }), quest(3, { zoneAreaId: 40 })];
    const { engine, world } = setup([], quests);
    expect(engine.zoneProgress(12)).toBeNull();
    world.snap?.state.completed.add(1);
    engine.refreshTargets(true);
    expect(engine.zoneProgress(12)).toEqual({ done: 1, total: 2 });
  });
});

describe("snapshot", () => {
  it("is null before the first read and returns the last snapshot after", () => {
    const { engine, world } = setup([]);
    expect(engine.snapshot()).toBeNull();
    engine.refreshTargets(true);
    expect(engine.snapshot()).toBe(world.snap);
  });
});

describe("route source", () => {
  it("uses the route in quest mode and completion in completion mode", () => {
    const { engine, db, world } = setup([target(1)], [quest(1)]);
    world.route = [step(4, "Grind to level 3"), target(2, { route: { index: 5, type: "accept", label: "" } })];
    engine.refreshTargets(true);
    expect(world.routeCalls).toBe(1);
    expect(world.completionCalls).toBe(0);
    expect(engine.current()?.route?.index).toBe(4);
    db.activeMode = "completion";
    engine.refreshTargets(true);
    expect(world.routeCalls).toBe(1);
    expect(engine.current()?.questId).toBe(1);
  });

  it("falls back to completion while the routes are unavailable", () => {
    const { engine, world } = setup([target(1)]);
    engine.refreshTargets(true);
    expect(world.routeCalls).toBe(1);
    expect(engine.current()?.questId).toBe(1);
  });

  it("lets a pinned quest win in quest mode with its completion target", () => {
    const { engine, world } = setup([target(1), target(7, { kind: "turnin" })], [quest(1), quest(7)]);
    world.route = [step(4, "Grind to level 3")];
    engine.pin(7);
    expect(engine.current()).toMatchObject({ questId: 7, kind: "turnin" });
    expect(engine.targets().map((t) => t.route?.index)).toEqual([4]);
    engine.pin(null);
    expect(engine.current()?.route?.index).toBe(4);
  });

  it("records a skipped non-quest step without confirmation and refreshes", () => {
    const { engine, db, world } = setup([], []);
    world.route = [step(4, "Grind to level 3")];
    engine.refreshTargets(true);
    world.route = [step(6, "Grind to level 4")];
    engine.skipStep(4);
    expect(db.route.skippedSteps).toEqual([4]);
    expect(engine.current()?.route?.index).toBe(6);
    engine.skipStep(4);
    expect(db.route.skippedSteps).toEqual([4]);
  });

  it("labels a non-quest target with its route label", () => {
    const { engine, world } = setup([], []);
    world.route = [step(4, "Grind to level 3")];
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(400), label: "Grind to level 3", restYards: 0 });
  });

  it("tells two route steps apart", () => {
    expect(sameKey(step(4, "a"), step(5, "a"))).toBe(false);
    expect(sameKey(step(4, "a"), step(4, "a"))).toBe(true);
  });
});

describe("positionless targets", () => {
  it("are listed but the arrow moves on to the next target when not pinned", () => {
    const craft = target(1, { kind: "objective", objectiveIndex: 1, pos: null, seconds: Infinity, obtain: { how: "craft", item: "Gromsblood", count: 4 } });
    const { engine } = setup([target(2), craft], [quest(1), quest(2)]);
    engine.refreshTargets(true);
    expect(engine.targets()).toHaveLength(2);
    expect(engine.current()?.questId).toBe(2);
    expect(engine.arrowTarget()?.pos).toEqual(at(20));
  });

  it("stay current when pinned: the arrow shows their label without a direction", () => {
    const craft = target(1, { kind: "objective", objectiveIndex: 1, pos: null, seconds: Infinity, obtain: { how: "craft", item: "Gromsblood", count: 4 } });
    const { engine } = setup([target(2), craft], [quest(1), quest(2)]);
    engine.pin(1);
    expect(engine.current()?.questId).toBe(1);
    expect(engine.arrowTarget()).toEqual({ pos: null, label: "Q1 · Craft Gromsblood ×4", restYards: 0 });
    engine.pin(null);
    expect(engine.current()?.questId).toBe(2);
  });
});
