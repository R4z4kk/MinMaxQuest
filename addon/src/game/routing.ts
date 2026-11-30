import { CONSTANTS } from "../core/constants";
import type { WorldPos } from "../core/geometry";
import { reportOnce } from "../core/report";
import type { CharDb } from "../core/storage";
import { PASSAGES } from "../data/generated/passages";
import { TRAVEL, type TravelData } from "../data/generated/travel";
import type { QuestInfo, QuestRepository } from "../data/questRepository";
import { selectTargets, type CompletionInput, type Target } from "../targets/completion";
import type { SpawnCluster } from "../targets/spawns";
import {
  buildGraph,
  detourHop,
  firstHop,
  hearthPenaltyOf,
  solveFrom,
  taxiDestination,
  travelTime,
  type Detour,
  type TaxiLeg,
  type TravelContext,
  type TravelGraph,
  type TravelHop,
  type TravelPlan,
} from "../travel/graph";
import { createPassages, turnSteps, type Passages, type RegionWalk, type TargetField, type ViaStep } from "../travel/passages";
import type { PreciseData } from "../travel/preciseData";
import { createRegionWalk } from "../travel/regionWalk";
import { pullIndex, type EngineDeps, type PlayerSnapshot } from "./engine";
import type { PlanFor } from "./professions";

export interface NearbyScope {
  maps(): Set<number>;
  zoneOf(uiMapId: number): number | null;
}

export interface Routing {
  completion(snap: PlayerSnapshot): Target[];
  // Solves the travel graph from the snapshot (shared with completion and firstHop); null without a position.
  timeTo(snap: PlayerSnapshot): ((p: WorldPos) => number) | null;
  firstHop(target: Target): TravelHop | null;
  // Best non-walking first hop with our time for the target and the player position it was solved from.
  detour(target: Target): { from: WorldPos; walkSeconds: number; detour: Detour | null } | null;
  taxiLeg(target: Target): TaxiLeg | null;
  taxiLegTo(pos: WorldPos): TaxiLeg | null;
  // Chokepoints on the walk to goal (see PassageField.via); null without passages, a region or a route. Precise: the
  // turns of from's region come from the aim's target field once it reaches from (see tickAim).
  walkVia(from: WorldPos, goal: WorldPos): ViaStep[] | null;
  // Passage region under pos; null without passages or a region.
  regionAt(pos: WorldPos): number | null;
  // True only while a precise RegionWalk is in use (not when its passages failed to build).
  preciseActive(): boolean;
  pull: EngineDeps["pull"];
  skipAhead: EngineDeps["skipAhead"];
  tickAim: EngineDeps["tickAim"];
  quests(): QuestInfo[];
}

// Cells the arrow's target field settles per tick (0.5 s). Of 1000, 500 and 250, the largest whose grow reliably takes
// at most 2 ms in median and 8 ms at worst over the panel's regions: 1000 gave 3.1 / 8.7 ms, 500 a median of 1.8 to
// 2.2 ms (one run of six over budget), 250 0.9 / 6.1 to 6.6 ms; measured 2026-11-30 in addon/test/preciseLua.test.ts
// with MAX_TARGET_CELLS 8000.
export const AIM_GROW_CELLS = 250;

export function travelSpeed(level: number): number {
  if (level >= CONSTANTS.epicMountLevel.value) return CONSTANTS.epicMountSpeed.value;
  if (level >= CONSTANTS.mountLevel.value) return CONSTANTS.mountSpeed.value;
  return CONSTANTS.runSpeed.value;
}

let realPassages: Passages | null = null;
// walk is null when the precise data could not build one: its passages are then the light ones.
let precisePassages: { data: PreciseData; walk: RegionWalk | null; passages: Passages } | null = null;

function lightPassages(): Passages {
  if (realPassages == null) realPassages = createPassages(PASSAGES, TRAVEL.walkPlaces);
  return realPassages;
}

function preciseFor(precise: PreciseData): { walk: RegionWalk | null; passages: Passages } {
  if (precisePassages != null && precisePassages.data === precise) return precisePassages;
  const light = lightPassages();
  try {
    const walk = createRegionWalk(PASSAGES, precise);
    precisePassages = { data: precise, walk, passages: createPassages(PASSAGES, TRAVEL.walkPlaces, walk) };
  } catch (error) {
    reportOnce("precise", String(error));
    precisePassages = { data: precise, walk: null, passages: light };
  }
  return precisePassages;
}

// The passages are baked against TRAVEL's walk places: other travel data gets none.
export function passagesFor(data: TravelData, precise: PreciseData | null = null): Passages | null {
  if (data !== TRAVEL) return null;
  return precise == null ? lightPassages() : preciseFor(precise).passages;
}

function isFinitePos(pos: WorldPos): boolean {
  return Number.isFinite(pos.x) && Number.isFinite(pos.y);
}

function samePos(a: WorldPos, b: WorldPos): boolean {
  return a.continent === b.continent && a.x === b.x && a.y === b.y;
}

export function graphKey(ctx: TravelContext, knownTaxiNodes: number[], precise: boolean): string {
  const hearth = ctx.hearth.pos;
  const hearthKey = hearth == null ? "none" : `${hearth.continent}:${hearth.x}:${hearth.y}`;
  return `${ctx.faction}|${hearthKey}|${knownTaxiNodes.join(",")}|${precise ? "precise" : "light"}`;
}

// Precise aims stop at the first step leaving the player's region (the first choke), or the goal (via.length).
function sightBound(origin: number | null, via: ViaStep[]): number {
  for (let k = 0; k < via.length; k++) if (via[k].region !== origin) return k;
  return via.length;
}

function aimAt(via: ViaStep[], goal: WorldPos, k: number): WorldPos {
  return k < via.length ? via[k].pos : goal;
}

function posKey(pos: WorldPos): string {
  return `${pos.continent}:${pos.x}:${pos.y}`;
}

// Target field of the arrow's aim (the goal in the player's region, else the first choke) for the walk to goal;
// reached once a walk or a tick found pos's cell settled.
interface Aim {
  key: string;
  goal: string;
  region: number;
  walk: RegionWalk;
  field: TargetField;
  complete: boolean;
  reached: boolean;
}

export function createRouting(
  repo: QuestRepository,
  db: CharDb,
  positionsFor: CompletionInput["positionsFor"],
  data: TravelData = TRAVEL,
  nearby: NearbyScope | null = null,
  planFor: PlanFor | null = null,
  precise: () => PreciseData | null = () => null,
): Routing {
  let quests: QuestInfo[] | null = null;
  let graph: TravelGraph | null = null;
  let builtFor = "";
  let solved: { plan: TravelPlan; graph: TravelGraph; ctx: TravelContext; snap: PlayerSnapshot } | null = null;
  const clusters = new Map<string, SpawnCluster[]>();
  let aim: Aim | null = null;

  const activePrecise = (): PreciseData | null => (data === TRAVEL ? precise() : null);

  const preciseWalk = (): RegionWalk | null => {
    const current = activePrecise();
    return current == null ? null : preciseFor(current).walk;
  };

  const regionAt = (pos: WorldPos): number | null => {
    const passages = passagesFor(data);
    return passages == null || !isFinitePos(pos) ? null : passages.regionAt(pos);
  };

  // The aim for this walk: last when its target, region and walk match, else a new one; null without one.
  const aimFor = (last: Aim | null, walk: RegionWalk, from: WorldPos, goal: WorldPos, via: ViaStep[]): Aim | null => {
    const region = regionAt(from);
    if (region == null) return null;
    const choke = sightBound(region, via);
    const toGoal = regionAt(goal) === region;
    if (!toGoal && choke === via.length) return null;
    const key = posKey(toGoal ? goal : via[choke].pos);
    if (last != null && last.key === key && last.region === region && last.walk === walk) {
      last.goal = posKey(goal);
      return last;
    }
    const field = walk.toward(toGoal ? goal : via[choke].pos, region);
    return field == null ? null : { key, goal: posKey(goal), region, walk, field, complete: false, reached: false };
  };

  // Precise: the turns of from's region come from the aim's target field once from's cell is settled in it.
  const alongAim = (last: Aim | null, walk: RegionWalk, from: WorldPos, goal: WorldPos, via: ViaStep[]): ViaStep[] => {
    const current = aimFor(last, walk, from, goal, via);
    aim = current;
    if (current == null) return via;
    const region = current.region;
    const choke = sightBound(region, via);
    const toGoal = choke === via.length;
    const target = toGoal ? goal : via[choke].pos;
    const turns = current.field.pathFrom(from);
    if (turns == null) return via;
    current.reached = true;
    const rest = toGoal ? 0 : via[choke].rest;
    return turnSteps(turns, target, rest, region, PASSAGES.source.walkScale).concat(toGoal ? [] : via.slice(choke));
  };

  const allQuests = (): QuestInfo[] => {
    if (quests == null) {
      const loaded: QuestInfo[] = [];
      for (const id of repo.allIds()) {
        const quest = repo.get(id);
        if (quest != null) loaded.push(quest);
      }
      quests = loaded;
    }
    return quests;
  };

  // One solve per snapshot, whichever source asks first.
  const solve = (snap: PlayerSnapshot): { plan: TravelPlan; graph: TravelGraph; ctx: TravelContext; snap: PlayerSnapshot } | null => {
    if (snap.pos == null) return null;
    if (solved != null && solved.snap === snap) return solved;
    const ctx: TravelContext = {
      speed: travelSpeed(snap.state.level),
      knownTaxiNodes: new Set(db.knownTaxiNodes),
      faction: snap.faction,
      hearth: snap.hearth,
      hearthPenaltySec: (db.activeMode === "completion" ? CONSTANTS.completionHearthPenaltySec : CONSTANTS.hearthPenaltySec).value,
    };
    const current = activePrecise();
    const key = graphKey(ctx, db.knownTaxiNodes, current != null);
    if (graph == null || key !== builtFor) {
      graph = buildGraph(data, ctx, passagesFor(data, current));
      builtFor = key;
    }
    solved = { plan: solveFrom(graph, snap.pos, ctx), graph, ctx, snap };
    return solved;
  };

  const taxiLegTo = (pos: WorldPos): TaxiLeg | null => {
    if (solved == null) return null;
    const { plan, graph: solvedGraph, ctx } = solved;
    const hop = firstHop(plan, solvedGraph, pos, ctx);
    if (hop == null || hop.kind !== "taxi" || hop.taxiNodeId == null) return null;
    const to = taxiDestination(plan, solvedGraph, pos, ctx);
    return to == null ? null : { from: hop.taxiNodeId, to };
  };

  return {
    quests: () => allQuests(),
    timeTo(snap) {
      const current = solve(snap);
      return current == null ? null : (p) => travelTime(current.plan, current.graph, p, current.ctx);
    },
    completion(snap) {
      const current = solve(snap);
      if (current == null) return [];
      const { mode, zoneAreaId, showTrivial, showElite } = db.completion;
      return selectTargets(
        {
          quests: allQuests(),
          log: snap.log,
          player: snap.state,
          greenRange: snap.greenRange,
          positionsFor,
          timeTo: (p) => travelTime(current.plan, current.graph, p, current.ctx),
          clusters,
          usedSpots: db.usedSpots,
          origin: snap.pos,
          uiMapOf: (areaId) => {
            const uiMapId = repo.uiMapIdForArea(areaId);
            return uiMapId == null || nearby == null ? uiMapId : nearby.zoneOf(uiMapId);
          },
          penaltyOf: (p) => hearthPenaltyOf(current.plan, current.graph, p, current.ctx),
          ...(planFor != null ? { planFor } : {}),
        },
        {
          mode, zoneAreaId, showTrivial, showElite, minLevelGap: db.minLevelGap, pinnedQuestId: db.pinnedQuestId, maxLevel: snap.maxLevel,
          ...(mode === "proximity" && nearby != null ? { nearbyMaps: nearby.maps() } : {}),
        },
      );
    },
    firstHop(target) {
      if (solved == null || target.pos == null) return null;
      return firstHop(solved.plan, solved.graph, target.pos, solved.ctx);
    },
    detour(target) {
      if (solved == null || solved.snap.pos == null || target.pos == null) return null;
      const walkSeconds = travelTime(solved.plan, solved.graph, target.pos, solved.ctx);
      return { from: solved.snap.pos, walkSeconds, detour: detourHop(solved.plan, solved.graph, target.pos, solved.ctx) };
    },
    taxiLeg(target) {
      return target.pos == null ? null : taxiLegTo(target.pos);
    },
    taxiLegTo: (pos) => taxiLegTo(pos),
    walkVia(from, goal) {
      const passages = passagesFor(data, activePrecise());
      // Any walk without an aim drops the last one: nothing grows a field the arrow no longer follows.
      const last = aim;
      aim = null;
      if (passages == null || !isFinitePos(from) || !isFinitePos(goal)) return null;
      const origin = solved?.snap.pos ?? null;
      const field = solved != null && origin != null && samePos(origin, from) ? solved.plan.originField : passages.fromPoint(from);
      const via = field == null ? null : field.via(goal);
      const walk = preciseWalk();
      if (via == null || walk == null) return via;
      try {
        return alongAim(last, walk, from, goal, via);
      } catch (error) {
        aim = null;
        reportOnce("precise", String(error));
        return via;
      }
    },
    regionAt: (pos) => regionAt(pos),
    preciseActive: () => preciseWalk() != null,
    // Light: pullIndex. Precise: the farthest aim in grid sight, never past the first choke (a 2D grid line could
    // cross a river under a bridge); pullIndex would pull through walls on the low rests of grid turns.
    pull(pos, via, goal) {
      const walk = preciseWalk();
      if (walk == null) return pullIndex(pos, via, goal);
      try {
        for (let k = sightBound(regionAt(pos), via); k > 0; k--) if (walk.sees(pos, aimAt(via, goal, k))) return k;
        return 0;
      } catch (error) {
        reportOnce("precise", String(error));
        return 0;
      }
    },
    // Light: false. Precise: grows the aim's field; true on the tick pos's cell is first found settled in it. A goal
    // other than the aim's walk's (a new loop point, or none once the arrow is cleared) drops the aim.
    tickAim(pos, goal) {
      const current = aim;
      if (current == null) return false;
      if (goal == null || posKey(goal) !== current.goal || preciseWalk() !== current.walk) {
        aim = null;
        return false;
      }
      try {
        if (!current.complete) current.complete = current.field.grow(AIM_GROW_CELLS);
        if (current.reached || !current.field.reaches(pos)) return false;
        current.reached = true;
        return true;
      } catch (error) {
        reportOnce("precise", String(error));
        return false;
      }
    },
    // Light: index. Precise: the next aim once it is in grid sight, within the same bound as pull.
    skipAhead(pos, via, goal, index) {
      const walk = preciseWalk();
      if (walk == null) return index;
      try {
        const next = index + 1;
        return next <= sightBound(regionAt(pos), via) && walk.sees(pos, aimAt(via, goal, next)) ? next : index;
      } catch (error) {
        reportOnce("precise", String(error));
        return index;
      }
    },
  };
}
