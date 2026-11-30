import type { ArrowTarget } from "../arrow/arrowFrame";
import { CONSTANTS } from "../core/constants";
import { distance, type WorldPos } from "../core/geometry";
import { t, type L10nKey } from "../core/l10n";
import type { CharDb } from "../core/storage";
import type { QuestInfo } from "../data/questRepository";
import type { PlayerQuestState } from "../quests/availability";
import { followUps, lostXp } from "../quests/followUps";
import { zoneProgress, type CompletionInput, type Target, type ZoneProgress } from "../targets/completion";
import { killLoop, nextLoopIndex } from "../targets/spawns";
import { recordUsedSpots } from "../targets/usedSpots";
import type { TravelHop } from "../travel/graph";
import type { ViaStep } from "../travel/passages";

export const REFRESH_INTERVAL_SEC = 2;
export const LOOP_ADVANCE_YARDS = 25;
export const IDLE_YARDS = 10;
export const CHOKE_ADVANCE_YARDS = 15;
// One passage region cell: a crossed chokepoint is aimed at again only from this deep back in the region before it.
export const CHOKE_RETURN_YARDS = 32;
const FLOAT_NOISE_YARDS = 1e-6;

export type HopKind = "taxi" | "boat" | "portal" | "hearth";

export const HOP_LABEL: Record<HopKind, L10nKey> = {
  taxi: "goFlightMaster",
  boat: "goBoat",
  portal: "takePortal",
  hearth: "useHearth",
};

export interface PlayerSnapshot {
  pos: WorldPos | null;
  state: PlayerQuestState;
  log: CompletionInput["log"];
  greenRange: number;
  faction: "A" | "H";
  hearth: { ready: boolean; pos: WorldPos | null };
  maxLevel: number;
  xpIntoLevel: number;
}

export interface EngineDeps {
  now(): number;
  readPlayer(): PlayerSnapshot | null;
  readPosition(): WorldPos | null;
  completion: (snap: PlayerSnapshot) => Target[];
  // Null while the routes are unavailable: the engine then uses completion.
  route: (snap: PlayerSnapshot) => Target[] | null;
  firstHop(target: Target): TravelHop | null;
  getQuest(id: number): QuestInfo | null;
  allQuests(): QuestInfo[];
  onTargets(list: Target[], current: Target | null): void;
  onTaxi(): boolean;
  clockMs(): number;
  // Chokepoints to cross in walking order, each with the walking yards left from it to goal; null or [] walks straight.
  walkVia(from: WorldPos, goal: WorldPos): ViaStep[] | null;
  regionAt(pos: WorldPos): number | null;
  // Index aimed at after a refresh fetched via (light: pullIndex).
  pull(pos: WorldPos, via: ViaStep[], goal: WorldPos): number;
  // On a tick, the index once the next aim is in sight (light: index).
  skipAhead(pos: WorldPos, via: ViaStep[], goal: WorldPos, index: number): number;
  // Precise: fetch the walk again once a crossed chokepoint leads into a new region (light: false). A method, read
  // at call time: TSTL has no object literal getters.
  walkEachRegion(): boolean;
  // Precise: grows the arrow's target field towards goal on a tick; true once it reaches pos, to fetch the walk again.
  // A null goal (no arrow, or an arrow without a position) drops it (light: false).
  tickAim(pos: WorldPos, goal: WorldPos | null): boolean;
}

export interface RefreshProfile {
  first: number | null;
  last: number | null;
}

export interface SkipResult {
  needsConfirm: boolean;
  followUps: QuestInfo[];
  lost: { xp: number; levelFraction: number } | null;
}

type Listener = (list: Target[], current: Target | null) => void;

export interface Engine {
  refreshTargets(force: boolean): void;
  pin(questId: number | null): void;
  current(): Target | null;
  // Travel leg taken before the current target, null when walking.
  hopKind(): HopKind | null;
  targets(): Target[];
  arrowTarget(): ArrowTarget | null;
  waypoint(): WorldPos | null;
  skip(questId: number, confirmed: boolean): SkipResult;
  skipStep(index: number): void;
  skipped(): number[];
  unskip(questId: number): boolean;
  unskipAll(): number;
  onChange(cb: Listener): void;
  zoneProgress(zoneAreaId: number): ZoneProgress | null;
  snapshot(): PlayerSnapshot | null;
  profile(): RefreshProfile;
}

const OBTAIN_LABEL: Record<"buy" | "craft" | "fish", L10nKey> = { buy: "obtainBuy", craft: "obtainCraft", fish: "obtainFish" };

function nearestPoint(points: WorldPos[], from: WorldPos, fallback: WorldPos): WorldPos {
  let best = fallback;
  let bestDist = Infinity;
  for (const p of points) {
    const d = distance(from, p);
    if (d < bestDist) {
      best = p;
      bestDist = d;
    }
  }
  return best;
}

export function targetAction(target: Target): string {
  if (target.kind === "route") return target.route?.label ?? "";
  const obtain = target.obtain;
  if (obtain != null) return t(OBTAIN_LABEL[obtain.how]).replace("{item}", obtain.item).replace("{n}", String(obtain.count));
  if (target.loot != null) return t("targetLootStarter").replace("{item}", target.loot);
  if (target.kind === "accept") return t("targetAccept");
  if (target.kind === "turnin") return t("targetTurnin");
  return `${t("targetObjective")} ${target.objectiveIndex ?? ""}`;
}

export function questLabel(questId: number, quest: QuestInfo | null): string {
  return quest == null ? `#${questId}` : quest.name;
}

export function describeTarget(target: Target, quest: QuestInfo | null): string {
  if (target.questId == null) return targetAction(target);
  return `${questLabel(target.questId, quest)} · ${targetAction(target)}`;
}

export function arrowLabel(target: Target, quest: QuestInfo | null): string {
  const plainObjective = target.kind === "objective" && target.obtain == null && target.loot == null;
  return plainObjective && target.questId != null ? questLabel(target.questId, quest) : describeTarget(target, quest);
}

export function targetName(target: Target, get: (id: number) => QuestInfo | null): string {
  return target.questId == null ? targetAction(target) : questLabel(target.questId, get(target.questId));
}

export function targetQuest(target: Target, get: (id: number) => QuestInfo | null): QuestInfo | null {
  return target.questId == null ? null : get(target.questId);
}

export function sameKey(a: Target | null, b: Target | null): boolean {
  if (a == null || b == null) return a === b;
  if (a.questId !== b.questId || a.kind !== b.kind || a.objectiveIndex !== b.objectiveIndex) return false;
  return a.kind !== "route" || a.route?.index === b.route?.index;
}

function sameTargets(a: Target[], b: Target[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!sameKey(a[i], b[i]) || Math.round(a[i].seconds) !== Math.round(b[i].seconds)) return false;
  }
  return true;
}

function samePos(a: WorldPos, b: WorldPos): boolean {
  return a.continent === b.continent && a.x === b.x && a.y === b.y;
}

function sameArrow(a: ArrowTarget | null, b: ArrowTarget | null): boolean {
  if (a == null || b == null) return a === b;
  if (a.label !== b.label || a.restYards !== b.restYards) return false;
  if (a.pos == null || b.pos == null) return a.pos === b.pos;
  return a.pos.continent === b.pos.continent && a.pos.x === b.pos.x && a.pos.y === b.pos.y;
}

// Farthest via entry (via.length is the goal) whose walk from pos costs no more than its detoured straight line.
export function pullIndex(pos: WorldPos, via: { pos: WorldPos; rest: number }[], goal: WorldPos): number {
  if (via.length === 0) return 0;
  const factor = CONSTANTS.detourFactor.value;
  const total = via[0].rest + distance(pos, via[0].pos) * factor;
  if (!Number.isFinite(total)) return 0;
  if (total <= distance(pos, goal) * factor + FLOAT_NOISE_YARDS) return via.length;
  for (let k = via.length - 1; k > 0; k--) {
    if (total - via[k].rest <= distance(pos, via[k].pos) * factor + FLOAT_NOISE_YARDS) return k;
  }
  return 0;
}

export function createEngine(deps: EngineDeps, db: CharDb): Engine {
  let list: Target[] = [];
  // Completion targets searched for the pinned quest while the route drives the list.
  let pinPool: Target[] | null = null;
  let currentTarget: Target | null = null;
  let hop: TravelHop | null = null;
  let snapshot: PlayerSnapshot | null = null;
  let lastRun: number | null = null;
  let lastRunPos: WorldPos | null = null;
  const profile: RefreshProfile = { first: null, last: null };
  let arrow: ArrowTarget | null = null;
  let label = "";
  let loop: WorldPos[] | null = null;
  let loopIndex = 0;
  let loopKey = "";
  let goal: WorldPos | null = null;
  let via: ViaStep[] = [];
  let viaIndex = 0;
  // Region the walk was fetched from, and the chokepoints crossed towards the goal with the region before each.
  let viaFrom: number | null = null;
  let crossed: { pos: WorldPos; before: number | null }[] = [];
  // Closest yards to the aimed chokepoint since the player came within CHOKE_ADVANCE_YARDS of it.
  let closest: { pos: WorldPos; yards: number } | null = null;
  const listeners: Listener[] = [];

  // Targets without a position (craft, fish) stay listed; the arrow goes to the next one unless that quest is pinned.
  const pick = (): Target | null => {
    const pinned = db.pinnedQuestId;
    if (pinned != null) {
      let positionless: Target | null = null;
      for (const target of pinPool ?? list) {
        if (target.questId !== pinned) continue;
        if (target.pos != null) return target;
        if (positionless == null) positionless = target;
      }
      if (positionless != null) return positionless;
    }
    for (const target of list) if (target.pos != null) return target;
    return null;
  };

  // Passed once the player stands within CHOKE_ADVANCE_YARDS in the region it enters, or walks away from it after
  // coming that close: the region map can miss the far side of a chokepoint.
  const passedChokes = (pos: WorldPos, from: number): number => {
    let next = from;
    const region = next < via.length ? deps.regionAt(pos) : null;
    while (next < via.length) {
      const yards = distance(pos, via[next].pos);
      const entered = yards <= CHOKE_ADVANCE_YARDS && region === via[next].region;
      const leaving = closest != null && samePos(closest.pos, via[next].pos) && yards > closest.yards + FLOAT_NOISE_YARDS;
      if (!entered && !leaving) break;
      crossed.push({ pos: via[next].pos, before: next > 0 ? via[next - 1].region : viaFrom });
      closest = null;
      next++;
    }
    if (next >= via.length) closest = null;
    else {
      const yards = distance(pos, via[next].pos);
      if (closest != null && samePos(closest.pos, via[next].pos)) closest = { pos: closest.pos, yards: Math.min(closest.yards, yards) };
      else closest = yards <= CHOKE_ADVANCE_YARDS ? { pos: via[next].pos, yards } : null;
    }
    return next;
  };

  const setGoal = (to: WorldPos | null): void => {
    if (to == null || goal == null || !samePos(to, goal)) {
      crossed = [];
      closest = null;
    }
    goal = to;
  };

  // Drops the crossed chokepoints from a fresh walk, and forgets those the player went back a cell deep behind.
  const uncrossed = (steps: ViaStep[], pos: WorldPos): ViaStep[] => {
    if (crossed.length === 0) return steps;
    const region = deps.regionAt(pos);
    crossed = crossed.filter((entry) => !(region != null && region === entry.before && distance(pos, entry.pos) > CHOKE_RETURN_YARDS));
    return steps.filter((step) => !crossed.some((entry) => samePos(entry.pos, step.pos)));
  };

  const aimed = (text: string): ArrowTarget =>
    viaIndex < via.length ? { pos: via[viaIndex].pos, label: text, restYards: via[viaIndex].rest } : { pos: goal, label: text, restYards: 0 };

  const fetchWalk = (to: WorldPos | null, pos: WorldPos | null): void => {
    const fresh = (to != null && pos != null ? deps.walkVia(pos, to) : null) ?? [];
    viaFrom = pos == null || fresh.length === 0 ? null : deps.regionAt(pos);
    via = pos == null ? fresh : uncrossed(fresh, pos);
    viaIndex = pos == null || to == null ? 0 : passedChokes(pos, deps.pull(pos, via, to));
  };

  // Fetches the walk to the goal once per refresh; ticks only advance through it.
  const showArrow = (to: WorldPos | null, text: string, pos: WorldPos | null): void => {
    setGoal(to);
    fetchWalk(to, pos);
    const next = aimed(text);
    if (!sameArrow(arrow, next)) arrow = next;
  };

  const clearArrow = (): void => {
    arrow = null;
    setGoal(null);
    via = [];
    viaIndex = 0;
  };

  // Runs once per refresh; ticks only advance the loop and chokepoint indexes.
  const retarget = (pos: WorldPos | null): void => {
    const target = currentTarget;
    if (target == null || (hop != null && hop.kind !== "walk")) {
      loop = null;
      loopKey = "";
      if (target == null) clearArrow();
      else if (hop != null && hop.kind !== "walk") showArrow(hop.pos, t(HOP_LABEL[hop.kind]), pos);
      return;
    }
    label = arrowLabel(target, targetQuest(target, (id) => deps.getQuest(id)));
    const at = target.pos;
    if (at == null) {
      loop = null;
      loopKey = "";
      showArrow(null, label, pos);
      return;
    }
    if (target.cluster == null || target.obtain?.how === "buy") {
      loop = null;
      loopKey = "";
      showArrow(target.cluster == null || pos == null ? at : nearestPoint(target.cluster.points, pos, at), label, pos);
      return;
    }
    const center = target.cluster.center;
    let sumX = 0;
    let sumY = 0;
    for (const p of target.cluster.points) {
      sumX += p.x;
      sumY += p.y;
    }
    const key = `${target.questId}:${target.objectiveIndex}:${center.continent}:${target.cluster.points.length}:${sumX}:${sumY}`;
    if (loop == null || key !== loopKey) {
      loopKey = key;
      loop = killLoop(target.cluster, pos ?? at);
      loopIndex = 0;
    } else if (pos != null) {
      loopIndex = nextLoopIndex(loop, loopIndex, pos, LOOP_ADVANCE_YARDS);
    }
    showArrow(loop.length > 0 ? loop[loopIndex] : at, label, pos);
  };

  // A new loop point drops the walk until the next refresh fetches it.
  const advance = (pos: WorldPos | null): void => {
    if (pos == null) return;
    if (arrow == null) {
      deps.tickAim(pos, null);
      return;
    }
    if (loop != null && loop.length > 0) {
      const next = nextLoopIndex(loop, loopIndex, pos, LOOP_ADVANCE_YARDS);
      if (next !== loopIndex) {
        loopIndex = next;
        setGoal(loop[next]);
        via = [];
        viaIndex = 0;
        arrow = aimed(arrow.label);
        return;
      }
    }
    if (goal == null) {
      deps.tickAim(pos, null);
      return;
    }
    if (deps.tickAim(pos, goal)) {
      fetchWalk(goal, pos);
      arrow = aimed(arrow.label);
      return;
    }
    const next = passedChokes(pos, deps.skipAhead(pos, via, goal, viaIndex));
    if (next === viaIndex) return;
    const enteredRegion = deps.walkEachRegion() && via.slice(viaIndex, next).some((step) => step.region !== viaFrom);
    viaIndex = next;
    if (enteredRegion) fetchWalk(goal, pos);
    arrow = aimed(arrow.label);
  };

  const notifyListeners = (): void => {
    for (const listener of listeners) listener(list, currentTarget);
  };

  const apply = (listChanged: boolean, pos: WorldPos | null): boolean => {
    const previous = currentTarget;
    currentTarget = pick();
    hop = currentTarget == null ? null : deps.firstHop(currentTarget);
    retarget(pos);
    if (!listChanged && sameKey(previous, currentTarget)) return false;
    deps.onTargets(list, currentTarget);
    notifyListeners();
    return true;
  };

  // Returns true when listeners were notified.
  const fullRefresh = (): boolean => {
    const snap = deps.readPlayer();
    if (snap == null) return false;
    recordUsedSpots(db.usedSpots, snapshot?.log ?? null, snap.log, snap.pos);
    snapshot = snap;
    const pinned = db.pinnedQuestId;
    if (pinned != null && snap.state.completed.has(pinned)) db.pinnedQuestId = null;
    if (snap.pos == null) return apply(false, null);
    lastRunPos = snap.pos;
    const skipped = new Set(db.skippedQuests);
    const kept = (target: Target): boolean => target.questId == null || !skipped.has(target.questId);
    const route = db.activeMode === "quest" && snap.state.level < snap.maxLevel ? deps.route(snap) : null;
    const next = (route ?? deps.completion(snap)).filter((target) => kept(target));
    pinPool = route != null && db.pinnedQuestId != null ? deps.completion(snap).filter((target) => kept(target)) : null;
    const changed = !sameTargets(list, next);
    list = next;
    return apply(changed, snap.pos);
  };

  const refreshTargets = (force: boolean): boolean => {
    if (!force && deps.onTaxi()) return false;
    const now = deps.now();
    if (!force && lastRun != null && now - lastRun < REFRESH_INTERVAL_SEC) {
      advance(deps.readPosition());
      return false;
    }
    if (!force && lastRunPos != null) {
      const pos = deps.readPosition();
      if (pos != null && distance(pos, lastRunPos) < IDLE_YARDS) {
        advance(pos);
        return false;
      }
    }
    lastRun = now;
    const started = deps.clockMs();
    const notified = fullRefresh();
    const elapsed = deps.clockMs() - started;
    profile.last = elapsed;
    if (profile.first == null) profile.first = elapsed;
    return notified;
  };

  return {
    refreshTargets: (force) => {
      refreshTargets(force);
    },
    pin(questId) {
      db.pinnedQuestId = questId;
      // Forced: the pinned quest bypasses the completion filters.
      if (!refreshTargets(true)) notifyListeners();
    },
    current: () => currentTarget,
    hopKind: () => (hop == null || hop.kind === "walk" ? null : hop.kind),
    targets: () => list,
    arrowTarget: () => arrow,
    waypoint: () => (loop != null && loop.length > 0 ? loop[loopIndex] : null),
    skip(questId, confirmed) {
      const quest = deps.getQuest(questId);
      const chain = quest == null ? [] : followUps(questId, (id) => deps.getQuest(id));
      const snap = snapshot ?? deps.readPlayer();
      const lost = snap == null || quest == null ? null : lostXp([quest, ...chain], snap.state.level, snap.maxLevel);
      if (chain.length > 0 && !confirmed) return { needsConfirm: true, followUps: chain, lost };
      if (!db.skippedQuests.includes(questId)) db.skippedQuests.push(questId);
      const wasPinned = db.pinnedQuestId === questId;
      if (wasPinned) db.pinnedQuestId = null;
      refreshTargets(true);
      if (wasPinned) notifyListeners();
      return { needsConfirm: false, followUps: chain, lost };
    },
    skipStep(index) {
      if (!db.route.skippedSteps.includes(index)) db.route.skippedSteps.push(index);
      refreshTargets(true);
    },
    skipped: () => db.skippedQuests.slice(),
    unskip(questId) {
      if (!db.skippedQuests.includes(questId)) return false;
      db.skippedQuests = db.skippedQuests.filter((id) => id !== questId);
      refreshTargets(true);
      return true;
    },
    unskipAll() {
      const count = db.skippedQuests.length;
      db.skippedQuests = [];
      if (count > 0) refreshTargets(true);
      return count;
    },
    onChange(cb) {
      listeners.push(cb);
    },
    zoneProgress(zoneAreaId) {
      if (snapshot == null) return null;
      return zoneProgress(deps.allQuests(), snapshot.state.completed, zoneAreaId, snapshot.state);
    },
    snapshot: () => snapshot,
    profile: () => profile,
  };
}
