import { distance, type WorldPos } from "../core/geometry";
import type { QuestInfo } from "../data/questRepository";
import type { ObtainPlan, PlanFor } from "../game/professions";
import { NEXT_COUNT, OFF_ROUTE_GAIN_SECONDS, ON_THE_WAY_SECONDS } from "../route/follow";
import type { StepType } from "../route/format";
import {
  isAvailable,
  isSuggestable,
  isTrivial,
  maskAllows,
  passesMaxLevelOption,
  QUEST_LOG_SIZE,
  type PlayerQuestState,
} from "../quests/availability";
import { CLUSTER_RADIUS_YARDS, nearbyClusters, pickCluster, WAYPOINT_RADIUS_YARDS, type SpawnCluster } from "./spawns";
import { unusedClusters, usedSpotKey, type UsedSpots } from "./usedSpots";

export type TargetKind = "accept" | "objective" | "turnin" | "route";
export type QuestTargetKind = Exclude<TargetKind, "route">;

// Set for targets built from a route step; label only matters for non-quest steps.
export interface RouteRef {
  index: number;
  type: StepType;
  label: string;
}

// A profession item to buy, craft or fish instead of farming mobs (design 2026-11-28-professions).
export interface TargetObtain {
  how: Exclude<ObtainPlan["how"], "gather">;
  item: string;
  count: number;
}

export interface Target {
  // Null only for non-quest route steps.
  questId: number | null;
  kind: TargetKind;
  objectiveIndex: number | null;
  // Null for an objective done anywhere (craft, fish): listed, never shown by the arrow.
  pos: WorldPos | null;
  cluster: SpawnCluster | null;
  otherSpots: number;
  seconds: number;
  // Part of seconds that only ranks (hearthstone penalty); not shown.
  penaltySec: number;
  questLevel: number;
  trivial: boolean;
  elite: boolean;
  zoneAreaId: number | null;
  route: RouteRef | null;
  obtain?: TargetObtain;
  // Item to loot that starts the quest (accept of an item-started route step).
  loot?: string;
}

export interface CompletionOptions {
  mode: "proximity" | "zone" | "log";
  zoneAreaId: number | null;
  showTrivial: boolean;
  showElite: boolean;
  showDungeon: boolean;
  minLevelGap: number | null;
  pinnedQuestId: number | null;
  maxLevel: number;
  // Proximity only: ui maps allowed; absent means no restriction.
  nearbyMaps?: Set<number>;
}

export interface CompletionInput {
  quests: QuestInfo[];
  log: Map<number, { complete: boolean; objectivesDone: Set<number>; counts?: { have: number; need: number }[] }>;
  player: PlayerQuestState;
  greenRange: number;
  positionsFor: (q: QuestInfo, kind: QuestTargetKind, objectiveIndex: number | null) => WorldPos[];
  timeTo: (p: WorldPos) => number;
  // Walking estimate between two places; absent, clusters are picked by time alone.
  between?: (this: void, a: WorldPos, b: WorldPos) => number;
  // Spawns never change, so clusters are kept across refreshes, keyed by questId:objectiveIndex.
  clusters: Map<string, SpawnCluster[]>;
  // Player position: objectives with very many spawns only cluster the nearest ones.
  origin?: WorldPos | null;
  uiMapOf?: (zoneAreaId: number) => number | null;
  isDungeonArea?: (zoneAreaId: number) => boolean;
  penaltyOf?: (p: WorldPos) => number;
  planFor?: PlanFor;
  usedSpots?: UsedSpots;
}

export interface ZoneProgress {
  done: number;
  total: number;
}

function inNearbyMaps(q: QuestInfo, maps: Set<number>, uiMapOf: CompletionInput["uiMapOf"]): boolean {
  if (q.zoneAreaId == null || uiMapOf == null) return false;
  const uiMapId = uiMapOf(q.zoneAreaId);
  return uiMapId != null && maps.has(uiMapId);
}

export function clusterKey(questId: number, objectiveIndex: number, plan: ObtainPlan | null): string {
  return plan == null ? `${questId}:${objectiveIndex}` : `${questId}:${objectiveIndex}:${plan.key}`;
}

export function targetObtain(plan: ObtainPlan | null, required: number, count: { have: number; need: number } | null): TargetObtain | null {
  if (plan == null || plan.how === "gather") return null;
  const missing = count == null ? required : Math.max(count.need - count.have, 0);
  return { how: plan.how, item: plan.item, count: plan.banked == null ? missing : Math.min(missing, plan.banked) };
}

// Seconds added by going through cluster on the way to the cheapest of others.
function detourOf(cluster: SpawnCluster, others: WorldPos[], timeTo: (p: WorldPos) => number, between: (a: WorldPos, b: WorldPos) => number): number {
  const here = timeTo(cluster.center);
  let best = Infinity;
  for (const o of others) {
    const d = here + between(cluster.center, o) - timeTo(o);
    if (d < best) best = d;
  }
  return best;
}

// A cluster on the way to one of others beats base, unless base is on the way already or the other is over a minute farther.
export function onTheWayCluster(
  clusters: SpawnCluster[], base: SpawnCluster, others: WorldPos[], timeTo: (p: WorldPos) => number, between: (a: WorldPos, b: WorldPos) => number,
): SpawnCluster {
  const reachable = others.filter((o) => Number.isFinite(timeTo(o)));
  if (reachable.length === 0 || clusters.length < 2 || detourOf(base, reachable, timeTo, between) <= ON_THE_WAY_SECONDS) return base;
  const limit = timeTo(base.center) + OFF_ROUTE_GAIN_SECONDS;
  let best = base;
  let bestDetour = ON_THE_WAY_SECONDS;
  for (const cluster of clusters) {
    if (cluster === base || !(timeTo(cluster.center) <= limit)) continue;
    const d = detourOf(cluster, reachable, timeTo, between);
    if (d < bestDetour || (best === base && d === bestDetour)) {
      best = cluster;
      bestDetour = d;
    }
  }
  return best;
}

export function selectTargets(input: CompletionInput, opts: CompletionOptions): Target[] {
  const { log, player, greenRange, positionsFor } = input;
  const times = new Map<WorldPos, number>();
  const timeTo = (p: WorldPos): number => {
    const cached = times.get(p);
    if (cached != null) return cached;
    const raw = input.timeTo(p);
    const t = Number.isNaN(raw) ? Infinity : raw;
    times.set(p, t);
    return t;
  };
  const targets: Target[] = [];
  const choices = new Map<Target, SpawnCluster[]>();
  const accepts = new Map<Target, QuestInfo>();

  const push = (
    q: QuestInfo,
    trivial: boolean,
    kind: QuestTargetKind,
    objectiveIndex: number | null,
    pos: WorldPos | null,
    cluster: SpawnCluster | null,
    otherSpots: number,
    obtain: TargetObtain | null = null,
  ): Target => {
    const target: Target = {
      questId: q.id,
      kind,
      objectiveIndex,
      pos,
      cluster,
      otherSpots,
      seconds: pos == null ? Infinity : timeTo(pos),
      penaltySec: pos == null ? 0 : (input.penaltyOf?.(pos) ?? 0),
      questLevel: q.level,
      trivial,
      elite: q.isElite,
      zoneAreaId: q.zoneAreaId,
      route: null,
    };
    if (obtain != null) target.obtain = obtain;
    targets.push(target);
    return target;
  };

  const isDungeonQuest = (q: QuestInfo): boolean => q.zoneAreaId != null && input.isDungeonArea?.(q.zoneAreaId) === true;

  const nearest = (points: WorldPos[], outsideOnly: boolean): WorldPos | null => {
    let best: WorldPos | null = null;
    let bestTime = Infinity;
    for (const p of points) {
      if (outsideOnly && p.entrance === true) continue;
      const t = timeTo(p);
      if (best === null || t < bestTime) {
        best = p;
        bestTime = t;
      }
    }
    return best;
  };

  for (const q of input.quests) {
    const trivial = isTrivial(q, player, greenRange);
    const entry = log.get(q.id);
    const pinned = q.id === opts.pinnedQuestId;
    const noDungeon = !opts.showDungeon && !pinned;
    if (opts.mode === "log") {
      if (entry == null && !pinned) continue;
      // A complete dungeon quest stays: turning it in frees the log and the bags.
      if (noDungeon && entry?.complete !== true && isDungeonQuest(q)) continue;
    } else if (!pinned) {
      if (!opts.showElite && q.isElite) continue;
      if (noDungeon && isDungeonQuest(q)) continue;
      if (!opts.showTrivial && trivial) continue;
      if (opts.mode === "proximity" && opts.nearbyMaps != null && !inNearbyMaps(q, opts.nearbyMaps, input.uiMapOf)) continue;
      if (opts.mode === "zone" && (opts.zoneAreaId == null || q.zoneAreaId !== opts.zoneAreaId)) continue;
    }

    if (entry == null) {
      if (!isAvailable(q, player) || !passesMaxLevelOption(q, player, opts.minLevelGap)) continue;
      if (q.clothDonation && player.level >= opts.maxLevel) continue;
      const pos = nearest(positionsFor(q, "accept", null), noDungeon);
      if (pos != null) accepts.set(push(q, trivial, "accept", null, pos, null, 0), q);
    } else if (entry.complete) {
      const pos = nearest(positionsFor(q, "turnin", null), noDungeon);
      if (pos != null) push(q, trivial, "turnin", null, pos, null, 0);
    } else {
      for (const obj of q.objectives) {
        if (entry.objectivesDone.has(obj.index)) continue;
        const plan = input.planFor?.(q, obj.index) ?? null;
        const count = entry.counts?.[obj.index - 1] ?? null;
        const known = nearbyClusters(input.clusters, clusterKey(q.id, obj.index, plan), input.origin ?? null, () => positionsFor(q, "objective", obj.index));
        const clusters = unusedClusters(
          noDungeon ? known.filter((c) => c.points.some((p) => p.entrance !== true)) : known,
          input.usedSpots?.[usedSpotKey(q.id, obj.index)] ?? null,
          count?.need ?? null,
        );
        const obtain = targetObtain(plan, obj.kind === "item" ? obj.required : 1, count);
        const cluster = pickCluster(clusters, timeTo);
        if (cluster != null) {
          const target = push(q, trivial, "objective", obj.index, cluster.center, cluster, clusters.length - 1, obtain);
          if (plan == null && clusters.length > 1) choices.set(target, clusters);
        } else if (obtain != null && obtain.how !== "buy" && obtain.how !== "bank") push(q, trivial, "objective", obj.index, null, null, 0, obtain);
      }
    }
  }

  const byTime = (a: Target, b: Target): number => {
    if ((a.pos == null) !== (b.pos == null)) return a.pos == null ? 1 : -1;
    if (a.seconds !== b.seconds) return a.seconds < b.seconds ? -1 : 1;
    if (a.questId !== b.questId) return (a.questId ?? 0) - (b.questId ?? 0);
    return (a.objectiveIndex ?? 0) - (b.objectiveIndex ?? 0);
  };
  targets.sort((a, b) => byTime(a, b));
  const between = input.between;
  if (between == null) return targets;
  const nearestPlaces = targets.slice(0, NEXT_COUNT + 1);
  let moved = false;
  for (const [target, clusters] of choices) {
    if (target.cluster == null) continue;
    const others: WorldPos[] = [];
    for (const t of nearestPlaces) if (t !== target && t.pos != null && others.length < NEXT_COUNT) others.push(t.pos);
    const cluster = onTheWayCluster(clusters, target.cluster, others, timeTo, between);
    if (cluster === target.cluster) continue;
    target.cluster = cluster;
    target.pos = cluster.center;
    target.seconds = timeTo(cluster.center);
    target.penaltySec = input.penaltyOf?.(cluster.center) ?? 0;
    moved = true;
  }
  if (moved) targets.sort((a, b) => byTime(a, b));

  const area = targets.find((t) => t.pos != null);
  if (area == null || area.pos == null || (area.kind !== "objective" && area.kind !== "turnin") || player.inLog.size >= QUEST_LOG_SIZE) return targets;
  const areaPos = area.pos;
  const areaPoints = area.cluster == null ? [areaPos] : [areaPos, ...area.cluster.points];
  // Objectives of q in the area: one of their spawns within a cluster radius of the area's loop.
  const sharesArea = (q: QuestInfo): boolean => {
    for (const obj of q.objectives) {
      if (input.planFor?.(q, obj.index) != null) continue;
      const clusters = nearbyClusters(input.clusters, clusterKey(q.id, obj.index, null), input.origin ?? null, () => positionsFor(q, "objective", obj.index));
      for (const cluster of clusters) {
        if (!(distance(cluster.center, areaPos) <= 2 * WAYPOINT_RADIUS_YARDS + CLUSTER_RADIUS_YARDS)) continue;
        for (const p of cluster.points) if (areaPoints.some((a) => distance(a, p) <= CLUSTER_RADIUS_YARDS)) return true;
      }
    }
    return false;
  };
  const areaTime = timeTo(areaPos);
  let pickup: Target | null = null;
  let bestDetour = OFF_ROUTE_GAIN_SECONDS;
  for (const [target, q] of accepts) {
    if (target.pos == null || !(target.seconds <= areaTime + OFF_ROUTE_GAIN_SECONDS)) continue;
    const d = target.seconds + between(target.pos, areaPos) - areaTime;
    if (!(d <= bestDetour) || (pickup != null && d === bestDetour) || !sharesArea(q)) continue;
    pickup = target;
    bestDetour = d;
  }
  if (pickup == null || pickup === targets[0]) return targets;
  targets.splice(targets.indexOf(pickup), 1);
  targets.unshift(pickup);
  return targets;
}

type Masks = Pick<PlayerQuestState, "raceMask" | "classMask">;

// Counts what Completion can suggest at any level, so a zone can reach 100%.
export function zoneTotals(quests: QuestInfo[], completed: Set<number>, player: Masks): Map<number, ZoneProgress> {
  const totals = new Map<number, ZoneProgress>();
  for (const q of quests) {
    if (q.zoneAreaId == null || !isSuggestable(q)) continue;
    if (!maskAllows(q.races, player.raceMask) || !maskAllows(q.classes, player.classMask)) continue;
    if (!completed.has(q.id) && q.exclusiveTo.some((id) => completed.has(id))) continue;
    let zone = totals.get(q.zoneAreaId);
    if (zone == null) {
      zone = { done: 0, total: 0 };
      totals.set(q.zoneAreaId, zone);
    }
    zone.total++;
    if (completed.has(q.id)) zone.done++;
  }
  return totals;
}

export function zoneProgress(
  quests: QuestInfo[],
  completed: Set<number>,
  zoneAreaId: number,
  player: Masks,
): ZoneProgress {
  return zoneTotals(quests, completed, player).get(zoneAreaId) ?? { done: 0, total: 0 };
}
