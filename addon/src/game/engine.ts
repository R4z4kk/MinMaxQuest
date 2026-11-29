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

export const REFRESH_INTERVAL_SEC = 2;
export const LOOP_ADVANCE_YARDS = 25;
export const IDLE_YARDS = 10;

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

const OBTAIN_LABEL: Record<"buy" | "craft" | "fish" | "bank", L10nKey> = { buy: "obtainBuy", craft: "obtainCraft", fish: "obtainFish", bank: "obtainBank" };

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

function sameArrow(a: ArrowTarget | null, b: ArrowTarget | null): boolean {
  if (a == null || b == null) return a === b;
  if (a.pos == null || b.pos == null) return a.label === b.label && a.pos === b.pos;
  return a.label === b.label && a.pos.continent === b.pos.continent && a.pos.x === b.pos.x && a.pos.y === b.pos.y;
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
  let aboard = false;
  const profile: RefreshProfile = { first: null, last: null };
  let arrow: ArrowTarget | null = null;
  let label = "";
  let loop: WorldPos[] | null = null;
  let loopIndex = 0;
  let loopKey = "";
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

  const showArrow = (pos: WorldPos | null, text: string): void => {
    const next = { pos, label: text };
    if (!sameArrow(arrow, next)) arrow = next;
  };

  // Runs once per refresh; ticks only advance the loop index.
  const retarget = (pos: WorldPos | null): void => {
    const target = currentTarget;
    if (target == null || (hop != null && hop.kind !== "walk")) {
      loop = null;
      loopKey = "";
      if (target == null) arrow = null;
      else if (hop?.kind === "boat" && aboard) showArrow(null, t("onBoat"));
      else if (hop != null && hop.kind !== "walk") showArrow(hop.pos, t(HOP_LABEL[hop.kind]));
      return;
    }
    label = arrowLabel(target, targetQuest(target, (id) => deps.getQuest(id)));
    const at = target.pos;
    if (at == null) {
      loop = null;
      loopKey = "";
      showArrow(null, label);
      return;
    }
    if (target.cluster == null || target.obtain?.how === "buy" || target.obtain?.how === "bank") {
      loop = null;
      loopKey = "";
      showArrow(target.cluster == null || pos == null ? at : nearestPoint(target.cluster.points, pos, at), label);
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
    showArrow(loop.length > 0 ? loop[loopIndex] : at, label);
  };

  const advanceLoop = (pos: WorldPos | null): void => {
    if (loop == null || loop.length === 0 || pos == null) return;
    const next = nextLoopIndex(loop, loopIndex, pos, LOOP_ADVANCE_YARDS);
    if (next === loopIndex) return;
    loopIndex = next;
    arrow = { pos: loop[next], label };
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

  // No client API tells a boat apart: only its speed does. Too soon or across a loading screen keeps the last verdict.
  const measureAboard = (from: WorldPos | null, since: number | null, pos: WorldPos, now: number): void => {
    if (from == null || since == null || now <= since || from.continent !== pos.continent) return;
    aboard = distance(from, pos) / (now - since) >= CONSTANTS.boatMinSpeed.value;
  };

  // Returns true when listeners were notified.
  const fullRefresh = (since: number | null, now: number): boolean => {
    const snap = deps.readPlayer();
    if (snap == null) return false;
    recordUsedSpots(db.usedSpots, snapshot?.log ?? null, snap.log, snap.pos);
    snapshot = snap;
    const pinned = db.pinnedQuestId;
    if (pinned != null && snap.state.completed.has(pinned)) db.pinnedQuestId = null;
    if (snap.pos == null) return apply(false, null);
    measureAboard(lastRunPos, since, snap.pos, now);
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
      advanceLoop(deps.readPosition());
      return false;
    }
    if (!force && lastRunPos != null) {
      const pos = deps.readPosition();
      if (pos != null && distance(pos, lastRunPos) < IDLE_YARDS) {
        advanceLoop(pos);
        return false;
      }
    }
    const since = lastRun;
    lastRun = now;
    const started = deps.clockMs();
    const notified = fullRefresh(since, now);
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
