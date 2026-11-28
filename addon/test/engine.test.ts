import { beforeAll, describe, expect, it } from "vitest";
import type { WorldPos } from "../src/core/geometry";
import { setLocale } from "../src/core/l10n";
import { loadCharDb } from "../src/core/storage";
import type { QuestInfo } from "../src/data/questRepository";
import { createEngine, describeTarget, sameKey, type PlayerSnapshot } from "../src/game/engine";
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
    expect(engine.arrowTarget()).toEqual({ pos: at(10), label: "Wolves" });
    expect(describeTarget(objective, quest(1, { name: "Wolves" }))).toBe("Wolves · objective 1");
  });

  it("points at the target with the quest name and kind", () => {
    const { engine } = setup([target(1)], [quest(1, { name: "Wolves" })]);
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(10), label: "Wolves · pick up" });
  });

  it("points at the flight master or the boat when the route starts with one", () => {
    const { engine, world } = setup([target(1)], [quest(1)]);
    world.hop = { kind: "taxi", pos: at(500), taxiNodeId: 2 };
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(500), label: "Go to the flight master" });
    world.hop = { kind: "boat", pos: at(600), taxiNodeId: null };
    world.clock = 5;
    world.list = [target(1, { seconds: 9 })];
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(600), label: "Take the boat" });
  });

  it("points at the portal when the route starts with one", () => {
    const { engine, world } = setup([target(1)], [quest(1)]);
    world.hop = { kind: "portal", pos: at(700), taxiNodeId: null };
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(700), label: "Take the portal" });
  });

  it("says the player is on the boat while moving at boat speed instead of sending them back to the dock", () => {
    const { engine, world } = setup([target(1)], [quest(1)]);
    world.hop = { kind: "boat", pos: at(0), taxiNodeId: null };
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(0), label: "Take the boat" });
    if (world.snap != null) world.snap.pos = at(60);
    world.clock = 2;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()).toEqual({ pos: null, label: "On the boat" });
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: null, label: "On the boat" });
    if (world.snap != null) world.snap.pos = at(80);
    world.clock = 4;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()).toEqual({ pos: at(0), label: "Take the boat" });
  });

  it("keeps pointing at the boat at mount speed, across a continent change and for other hops", () => {
    const { engine, world } = setup([target(1)], [quest(1)]);
    world.hop = { kind: "boat", pos: at(0), taxiNodeId: null };
    engine.refreshTargets(true);
    if (world.snap != null) world.snap.pos = at(28);
    world.clock = 2;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()).toEqual({ pos: at(0), label: "Take the boat" });
    if (world.snap != null) world.snap.pos = { continent: 1, x: 28, y: 0 };
    world.clock = 4;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()).toEqual({ pos: at(0), label: "Take the boat" });
    world.hop = { kind: "taxi", pos: at(500), taxiNodeId: 2 };
    if (world.snap != null) world.snap.pos = { continent: 1, x: 100, y: 0 };
    world.clock = 6;
    engine.refreshTargets(false);
    expect(engine.arrowTarget()).toEqual({ pos: at(500), label: "Go to the flight master" });
  });

  it("asks to use the hearthstone when the route starts with it", () => {
    const { engine, world } = setup([target(1)], [quest(1)]);
    world.hop = { kind: "hearth", pos: at(0), taxiNodeId: null };
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(0), label: "Use Hearthstone" });
  });

  it("aims a purchase at the nearest auctioneer instead of looping through them", () => {
    const cluster = { center: at(15), points: [at(25), at(10), at(18)] };
    const buy = target(1, { kind: "objective", objectiveIndex: 2, pos: at(15), cluster, obtain: { how: "buy", item: "Runecloth", count: 30 } });
    const { engine, world } = setup([buy], [quest(1)]);
    engine.refreshTargets(true);
    expect(engine.arrowTarget()).toEqual({ pos: at(10), label: "Q1 · Buy Runecloth ×30 at the Auction House" });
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
    expect(engine.arrowTarget()).toEqual({ pos: at(40), label: "Boars" });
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
    expect(engine.arrowTarget()).toEqual({ pos: at(400), label: "Grind to level 3" });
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
    expect(engine.arrowTarget()).toEqual({ pos: null, label: "Q1 · Craft Gromsblood ×4" });
    engine.pin(null);
    expect(engine.current()?.questId).toBe(2);
  });
});
