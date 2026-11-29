import { entryBlock } from "../access/blocks";
import { entryQuests, findEntry, forFaction } from "../access/chains";
import { distance, type WorldPos } from "../core/geometry";
import { currentLocale, t } from "../core/l10n";
import { reportOnce } from "../core/report";
import type { CharDb } from "../core/storage";
import type { QuestInfo } from "../data/questRepository";
import { describeTarget, questLabel, type PlayerSnapshot } from "../game/engine";
import { isFriendlyTo, type StarterLoot } from "../game/positions";
import { travelSpeed, walkBetween } from "../game/routing";
import type { ObtainPlan, PlanFor } from "../game/professions";
import { isAvailable, QUEST_LOG_SIZE } from "../quests/availability";
import { clusterKey, onTheWayCluster, targetObtain, type CompletionInput, type Target, type TargetKind } from "../targets/completion";
import { nearbyClusters, nearestCluster, pickCluster, type SpawnCluster } from "../targets/spawns";
import { unusedClusters, usedSpotKey } from "../targets/usedSpots";
import type { TaxiLeg } from "../travel/graph";
import { follow, type FollowView } from "./follow";
import type { EmittedStep, StepType } from "./format";
import { chainBlock, insertBlocks, type InsertBlock, type PlaceFor } from "./insert";
import { advance, resyncIndex, type ObjectiveCount, type ProgressContext, type RouteCursor } from "./progress";
import { composeRoute, decodeReturnBlock, readRoutes, variantKey, type FactionRoutes, type RouteOptions } from "./routeData";

export interface FollowerDeps {
  db: CharDb;
  faction(): "A" | "H" | null;
  quest(id: number): QuestInfo | null;
  toWorld(uiMapId: number, x: number, y: number): WorldPos | null;
  place: PlaceFor;
  positionsFor: CompletionInput["positionsFor"];
  // Null when the player position is unknown.
  timeTo(snap: PlayerSnapshot): ((p: WorldPos) => number) | null;
  inCombat(): boolean;
  taxiNodes: { id: number; name: string; pos: WorldPos; faction: "A" | "H" | "AH" }[];
  // Profession items are retargeted in game: the routes are built without the player's skills.
  planFor?: PlanFor;
  starterLoot?: StarterLoot;
}

export interface RouteView extends FollowView {
  total: number;
  startIndex: number;
  currentText: string | null;
  targetText: string | null;
  nextTexts: string[];
  currentType: StepType | null;
  nextTypes: StepType[];
  // 0 stands for "no quest": a nil inside a Lua array would end iteration.
  nextQuestIds: number[];
  currentQuestId: number | null;
  currentIndex: number | null;
  currentProgress: ObjectiveCount | null;
  nextDistance: number | null;
}

export interface RouteFollower {
  // Null while the routes are unavailable (missing, invalid or the wanted variant undecodable): the engine uses completion.
  targets(snap: PlayerSnapshot): Target[] | null;
  view(): RouteView | null;
  resync(): void;
  hearthBound(): void;
  taxiLeg(target: Target): TaxiLeg | null;
  // Where a fly step leads: the first later step that is not travel.
  flyGoal(target: Target): WorldPos | null;
  unavailable(): string | null;
  returnDungeons(): number[];
  routesBuild(): string | null;
}

const QUEST_KIND: Partial<Record<EmittedStep["type"], TargetKind>> = { accept: "accept", complete: "objective", turnin: "turnin" };
// Done only while the player stands near them, so once passed they are kept as skipped.
const TRAVEL_STEPS: Partial<Record<EmittedStep["type"], boolean>> = { fly: true, hearth: true, setHearth: true, getFlightPath: true };

export function createRouteFollower(deps: FollowerDeps): RouteFollower {
  const { db } = deps;
  const quest = (id: number): QuestInfo | null => deps.quest(id);
  const toWorld = (uiMapId: number, x: number, y: number): WorldPos | null => deps.toWorld(uiMapId, x, y);
  let routes: FactionRoutes | null = null;
  let segmentEndLevel = 0;
  let unavailable: string | null = null;
  let builtKey = "";
  let failedKey = "";
  let failedMessage = "";
  let steps: EmittedStep[] = [];
  let baseIndex = new Map<EmittedStep, number>();
  let hearthSteps: number[] = [];
  let cursor: RouteCursor | null = null;
  let followed: FollowView | null = null;
  let lastSnap: PlayerSnapshot | null = null;
  let hearthBoundWhileCurrent = false;
  let lastCurrent = -1;
  let taxiById: Map<number, { name: string; pos: WorldPos }> | null = null;
  // Targets of the last refresh by step index: their labels follow the in-game retargeting.
  let built = new Map<number, Target>();

  const load = (): FactionRoutes | null => {
    if (routes != null || unavailable != null) return routes;
    const faction = deps.faction();
    if (faction == null) return null;
    const result = readRoutes(faction);
    if (!result.ok) {
      unavailable = result.message;
      return null;
    }
    const end = result.routes.meta.constants.segmentEndLevel;
    if (end == null) {
      unavailable = "meta.constants.segmentEndLevel missing";
      return null;
    }
    routes = result.routes;
    segmentEndLevel = end;
    return routes;
  };

  const options = (): RouteOptions => ({ elites: db.routeElites, dungeons: db.routeDungeons, minLevelGap: db.minLevelGap });

  const wantedKey = (): string =>
    `${variantKey(options())}|${db.trackedChains.join(",")}|${db.dungeonReturns.join(",")}|${db.route.startIndex}`;

  const taxiNode = (id: number): { name: string; pos: WorldPos } | null => {
    if (taxiById == null) {
      taxiById = new Map();
      for (const node of deps.taxiNodes) taxiById.set(node.id, node);
    }
    return taxiById.get(id) ?? null;
  };

  const taxiName = (id: number | null): string => {
    if (id == null) return "?";
    return db.taxiNames[id] ?? taxiNode(id)?.name ?? `#${id}`;
  };

  const stepText = (s: EmittedStep): string => {
    switch (s.type) {
      case "accept":
      case "complete":
      case "turnin": {
        const id = s.questId ?? 0;
        const action = s.type === "accept" ? t("targetAccept") : s.type === "turnin" ? t("targetTurnin") : `${t("targetObjective")} ${s.objectiveIndex ?? ""}`;
        return `${questLabel(id, deps.quest(id))} · ${action}`;
      }
      case "fly":
        return t("routeFly").replace("{name}", taxiName(s.taxiNodeId ?? null));
      case "hearth":
        return t("routeHearth");
      case "setHearth":
        return t("routeSetHearth");
      case "getFlightPath":
        return t("routeFlightPath");
      case "grind":
        return t("routeGrind").replace("{n}", String(s.targetLevel));
      case "dungeon":
        return t("routeDungeon");
    }
  };

  const chainBlocks = (r: FactionRoutes, base: EmittedStep[], raceMask: number): InsertBlock[] => {
    const present = new Set<number>();
    for (const s of base) if (s.questId != null) present.add(s.questId);
    const blocks: InsertBlock[] = [];
    const faction = r.faction;
    for (const id of db.trackedChains) {
      const entry = findEntry(id);
      if (entry == null) {
        reportOnce(`routeChain:${id}`, t("routeChainUnknown").replace("{id}", id));
        continue;
      }
      if (!forFaction(entry, faction) || entryBlock(entry.id) != null) continue;
      const { block, unplaceable } = chainBlock(entryQuests(entry, raceMask), quest, deps.place, present);
      if (unplaceable > 0) {
        reportOnce(`routeChain:${id}`, t("routeChainUnplaceable").replace("{name}", entry.name[currentLocale()]).replace("{n}", String(unplaceable)));
      }
      for (const s of block.steps) if (s.questId != null) present.add(s.questId);
      blocks.push(block);
    }
    for (const areaId of db.dungeonReturns) {
      let block: EmittedStep[];
      try {
        block = decodeReturnBlock(r, areaId);
      } catch (error) {
        reportOnce(`routeReturn:${areaId}`, `${t("routeReturnUnreadable").replace("{id}", String(areaId))} (${String(error)})`);
        continue;
      }
      let minLevel = 0;
      for (const s of block) {
        const q = s.questId == null ? null : deps.quest(s.questId);
        if (q != null && q.requiredLevel > minLevel) minLevel = q.requiredLevel;
      }
      blocks.push({ steps: block, minLevel });
    }
    return blocks;
  };

  // A list index as a base-route index: inserted steps map to the next base step.
  const toBaseIndex = (i: number, baseLength: number): number => {
    for (let j = Math.max(0, i); j < steps.length; j++) {
      const index = baseIndex.get(steps[j]);
      if (index != null) return index;
    }
    return Math.max(0, baseLength - 1);
  };

  const rebuild = (r: FactionRoutes, snap: PlayerSnapshot, key: string): boolean => {
    const variant = `${variantKey(options())}:`;
    const stored = db.route.variant;
    // Once a start segment was chosen it stays, whatever the level now.
    const keepSegment = stored != null && stored.startsWith(variant) && !stored.startsWith(`${variant}:`);
    let base: EmittedStep[];
    let stamp: string;
    try {
      const composed = composeRoute(r, options(), snap.state.raceMask, keepSegment ? 0 : snap.state.level, segmentEndLevel);
      base = composed.steps;
      stamp = `${composed.key}@${r.meta.generatedOn}`;
    } catch (error) {
      failedKey = key;
      failedMessage = String(error);
      reportOnce("routeDecode", `${t("routesMissing")} (${failedMessage})`);
      return false;
    }
    const previous = steps;
    const fresh = stored == null || stamp !== stored.split("#")[0];
    if (fresh) {
      db.route.startIndex = resyncIndex(base, snap.state.level, 0);
      db.route.skippedSteps = [];
    }
    baseIndex = new Map();
    base.forEach((s, i) => baseIndex.set(s, i));
    const list = insertBlocks(base, db.route.startIndex, chainBlocks(r, base, snap.state.raceMask), toWorld);
    const listIndex = new Map<EmittedStep, number>();
    let insertedIds = 0;
    list.forEach((s, i) => {
      listIndex.set(s, i);
      if (!baseIndex.has(s)) insertedIds += s.questId ?? 0;
    });
    // Saved travel skips are list indexes: they only hold for the same inserted steps.
    const signed = `${stamp}#${list.length}/${insertedIds}`;
    if (!fresh && previous.length > 0) {
      const kept: number[] = [];
      for (const i of db.route.skippedSteps) {
        const index = previous[i] == null ? null : listIndex.get(previous[i]);
        if (index != null) kept.push(index);
      }
      db.route.skippedSteps = kept;
    } else if (!fresh && signed !== stored) db.route.skippedSteps = [];
    db.route.variant = signed;
    hearthSteps = [];
    list.forEach((s, i) => {
      if (s.type === "hearth") hearthSteps.push(i);
    });
    steps = list;
    cursor = null;
    followed = null;
    lastCurrent = -1;
    hearthBoundWhileCurrent = false;
    builtKey = wantedKey();
    return true;
  };

  const context = (snap: PlayerSnapshot): ProgressContext => ({
    completed: snap.state.completed,
    log: snap.log,
    level: snap.state.level,
    xpIntoLevel: snap.xpIntoLevel,
    knownTaxi: new Set(db.knownTaxiNodes),
    pos: snap.pos,
    bindPos: snap.hearth.pos,
    hearthBoundWhileCurrent,
    toWorld: (uiMapId, x, y) => toWorld(uiMapId, x, y),
    taxiPos: (id) => taxiNode(id)?.pos ?? null,
  });

  const clusterCache = new Map<string, SpawnCluster[]>();

  const clustersOf = (quest: QuestInfo, objectiveIndex: number, plan: ObtainPlan | null, snap: PlayerSnapshot): SpawnCluster[] =>
    unusedClusters(
      nearbyClusters(clusterCache, clusterKey(quest.id, objectiveIndex, plan), snap.pos, () => deps.positionsFor(quest, "objective", objectiveIndex)),
      db.usedSpots[usedSpotKey(quest.id, objectiveIndex)] ?? null,
      snap.log.get(quest.id)?.counts?.[objectiveIndex - 1]?.need ?? null,
    );

  const toTarget = (
    i: number, timeTo: (p: WorldPos) => number, snap: PlayerSnapshot, others: WorldPos[], between: (a: WorldPos, b: WorldPos) => number,
  ): Target | null => {
    const s = steps[i];
    const stepPos = deps.toWorld(s.uiMapId, s.x, s.y);
    if (stepPos == null) {
      reportOnce("routeStepPlace", t("routeStepUnplaced").replace("{n}", String(i + 1)));
      return null;
    }
    const kind = QUEST_KIND[s.type] ?? "route";
    const questId = kind === "route" ? null : (s.questId ?? null);
    const quest = questId == null ? null : deps.quest(questId);
    const index = kind === "objective" ? (s.objectiveIndex ?? null) : null;
    const plan = quest == null || index == null ? null : (deps.planFor?.(quest, index) ?? null);
    const objective = plan == null ? null : (quest?.objectives.find((o) => o.index === index) ?? null);
    let obtain = targetObtain(plan, objective?.kind === "item" ? objective.required : 1, questId == null || index == null ? null : (snap.log.get(questId)?.counts?.[index - 1] ?? null));
    let pos: WorldPos | null = stepPos;
    let cluster: SpawnCluster | null = null;
    if (quest != null && index != null) {
      const clusters = clustersOf(quest, index, plan, snap);
      cluster = plan == null ? nearestCluster(clusters, stepPos) : pickCluster(clusters, timeTo);
      if (plan == null && cluster != null) {
        const chosen = onTheWayCluster(clusters, cluster, others, timeTo, between);
        if (chosen !== cluster) {
          cluster = chosen;
          pos = chosen.center;
        }
      }
      if (obtain != null && (obtain.how === "buy" || obtain.how === "bank") && (cluster == null || timeTo(cluster.center) === Infinity)) {
        const key = obtain.how === "buy" ? "noAuctioneer" : "noBanker";
        reportOnce(`${key}:${obtain.item}`, t(key).replace("{item}", obtain.item));
        obtain = null;
        cluster = null;
      } else if (plan != null) pos = cluster?.center ?? (obtain != null ? null : stepPos);
    }
    const loot = kind === "accept" && quest != null ? (deps.starterLoot?.(quest, s.npcId ?? null) ?? null) : null;
    if (quest != null && loot != null) {
      const clusters = nearbyClusters(clusterCache, `${quest.id}:starter`, snap.pos, () => loot.points);
      cluster = nearestCluster(clusters, stepPos);
      pos = cluster?.center ?? stepPos;
    }
    const seconds = pos == null ? 0 : timeTo(pos);
    const target: Target = {
      questId,
      kind,
      objectiveIndex: index,
      pos,
      cluster,
      otherSpots: 0,
      seconds: Number.isNaN(seconds) ? Infinity : seconds,
      penaltySec: 0,
      questLevel: quest?.level ?? s.targetLevel,
      trivial: false,
      elite: quest?.isElite ?? false,
      zoneAreaId: quest?.zoneAreaId ?? null,
      route: { index: i, type: s.type, label: kind === "route" ? stepText(s) : "" },
    };
    if (obtain != null) target.obtain = obtain;
    if (loot != null) target.loot = loot.item;
    return target;
  };

  const targets = (snap: PlayerSnapshot): Target[] | null => {
    const r = load();
    if (r == null) {
      if (unavailable != null) reportOnce("routeData", `${t("routesMissing")} (${unavailable})`);
      return null;
    }
    const key = wantedKey();
    if (key !== builtKey) {
      if (key === failedKey) return null;
      // Decoding waits for the end of combat; the previous route stays in use meanwhile.
      if (!deps.inCombat() && !rebuild(r, snap, key)) return null;
    }
    // Never built yet (first load in combat): completion drives the arrow meanwhile.
    if (builtKey === "") return null;
    lastSnap = snap;
    const ctx = context(snap);
    const skipped = new Set(db.route.skippedSteps);
    // Design 3.5: a hearth step on cooldown is passed; the travel graph walks or flies instead.
    if (!snap.hearth.ready) for (const i of hearthSteps) skipped.add(i);
    const startIndex = db.route.startIndex;
    const next = advance(steps, startIndex, skipped, new Set(db.skippedQuests), ctx, quest, snap.state);
    cursor = next;
    const passedFrom = lastCurrent >= 0 ? lastCurrent : startIndex;
    for (let i = Math.max(0, passedFrom); i < next.current && i < steps.length; i++) {
      if (TRAVEL_STEPS[steps[i].type] === true && !skipped.has(i) && !db.route.skippedSteps.includes(i)) db.route.skippedSteps.push(i);
    }
    if (next.current !== lastCurrent) {
      lastCurrent = next.current;
      hearthBoundWhileCurrent = false;
    }
    if (next.removed.size > 0) reportOnce("routeRemoved", t("routeStepsRemoved").replace("{n}", String(next.removed.size)));
    const timeTo = deps.timeTo(snap);
    if (timeTo == null) return [];
    const realizable = (i: number): boolean => {
      const s = steps[i];
      if (s.questId == null) return s.type !== "accept" && s.type !== "complete" && s.type !== "turnin";
      if (s.type === "complete") return snap.log.has(s.questId);
      if (s.type === "turnin") return snap.log.get(s.questId)?.complete === true;
      if (s.type !== "accept") return true;
      const q = deps.quest(s.questId);
      return q != null && isAvailable(q, snap.state) && snap.state.inLog.size < QUEST_LOG_SIZE;
    };
    const between = walkBetween(travelSpeed(snap.state.level));
    const view = follow(steps, next, ctx, timeTo, between, realizable, snap.maxLevel, quest, snap.state, startIndex, skipped);
    followed = view;
    const out: Target[] = [];
    const shown = new Map<number, Target>();
    const shownSteps = [view.target, view.current, ...view.next];
    const placeOfStep = (i: number): WorldPos | null => toWorld(steps[i].uiMapId, steps[i].x, steps[i].y);
    const add = (i: number | null): void => {
      if (i == null) return;
      const others: WorldPos[] = [];
      for (const j of shownSteps) {
        const p = j == null || j === i ? null : placeOfStep(j);
        if (p != null) others.push(p);
      }
      const target = toTarget(i, timeTo, snap, others, between);
      if (target == null) return;
      out.push(target);
      shown.set(i, target);
    };
    add(view.target);
    if (view.current !== view.target) add(view.current);
    for (const i of view.next) if (i !== view.target) add(i);
    built = shown;
    return out;
  };

  return {
    targets: (snap) => targets(snap),
    view() {
      const v = followed;
      if (v == null) return null;
      const label = (i: number): string => {
        const target = built.get(i);
        return target == null ? stepText(steps[i]) : describeTarget(target, target.questId == null ? null : quest(target.questId));
      };
      const text = (i: number | null): string | null => (i == null || steps[i] == null ? null : label(i));
      const nextTexts: string[] = [];
      const nextTypes: StepType[] = [];
      const nextQuestIds: number[] = [];
      for (const i of v.next) {
        nextTexts.push(label(i));
        nextTypes.push(steps[i].type);
        nextQuestIds.push(steps[i].questId ?? 0);
      }
      const cur = v.current == null ? null : steps[v.current];
      const progress = cur != null && cur.type === "complete" && cur.questId != null && cur.objectiveIndex != null
        ? (lastSnap?.log.get(cur.questId)?.counts?.[cur.objectiveIndex - 1] ?? null)
        : null;
      const first = v.next.length > 0 ? steps[v.next[0]] : null;
      const place = first == null ? null : toWorld(first.uiMapId, first.x, first.y);
      const from = lastSnap?.pos ?? null;
      return {
        ...v,
        total: steps.length,
        startIndex: db.route.startIndex,
        currentText: text(v.current),
        targetText: text(v.target),
        nextTexts,
        currentType: cur?.type ?? null,
        nextTypes,
        nextQuestIds,
        currentQuestId: cur?.questId ?? null,
        currentIndex: v.current,
        currentProgress: progress,
        nextDistance: place == null || from == null ? null : distance(from, place),
      };
    },
    resync() {
      const snap = lastSnap;
      if (snap == null || builtKey === "") return;
      const baseLength = baseIndex.size;
      db.route.startIndex = toBaseIndex(resyncIndex(steps, snap.state.level, 0), baseLength);
      lastCurrent = -1;
    },
    hearthBound() {
      if (cursor != null && steps[cursor.current]?.type === "setHearth") hearthBoundWhileCurrent = true;
    },
    flyGoal(target) {
      const ref = target.route;
      if (ref == null || steps[ref.index]?.type !== "fly") return null;
      for (let i = ref.index + 1; i < steps.length; i++) {
        const s = steps[i];
        if (TRAVEL_STEPS[s.type] !== true) return toWorld(s.uiMapId, s.x, s.y);
      }
      return null;
    },
    taxiLeg(target) {
      const ref = target.route;
      const s = ref == null ? null : steps[ref.index];
      if (s == null || s.type !== "fly" || s.taxiNodeId == null) return null;
      let from: number | null = null;
      let best = Infinity;
      const side = deps.faction();
      for (const node of deps.taxiNodes) {
        if (side != null && !isFriendlyTo(node.faction, side)) continue;
        const d = target.pos == null ? Infinity : distance(node.pos, target.pos);
        if (d < best) {
          best = d;
          from = node.id;
        }
      }
      return from == null ? null : { from, to: s.taxiNodeId };
    },
    unavailable: () => {
      load();
      if (unavailable != null) return unavailable;
      return failedKey !== "" && wantedKey() === failedKey ? failedMessage : null;
    },
    returnDungeons() {
      const r = load();
      if (r == null) return [];
      const ids: number[] = [];
      for (const key of Object.keys(r.returnBlocks)) ids.push(Number(key));
      return ids.sort((a, b) => a - b);
    },
    routesBuild: () => load()?.meta.build ?? null,
  };
}
