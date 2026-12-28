import { distance, type WorldPos } from "../core/geometry";
import { PROFESSIONS, type ProfessionData } from "../data/generated/professions";
import type { AreaPoint, QuestInfo, QuestRepository } from "../data/questRepository";
import type { PlaceFor } from "../route/insert";
import type { CompletionInput } from "../targets/completion";
import type { PlanFor } from "./professions";

export type AreaToWorld = (point: AreaPoint) => WorldPos | null;

const PERCENT = 100;

// GetWorldPosFromMapPos returns (continentId, vec) with vec.x = world north and vec.y = world west, like UnitPosition.
// x and y are map percents, as in QuestieDB spawns and route steps.
export function uiMapToWorld(uiMapId: number, x: number, y: number): WorldPos | null {
  const [continent, vec] = C_Map.GetWorldPosFromMapPos(uiMapId, CreateVector2D(x / PERCENT, y / PERCENT));
  if (continent == null || vec == null || !Number.isFinite(vec.x) || !Number.isFinite(vec.y)) return null;
  return { continent, x: vec.x, y: vec.y };
}

export interface MapPoint {
  uiMapId: number;
  x: number;
  y: number;
}

function inUnitRange(value: number): boolean {
  return value >= 0 && value <= 1;
}

export function worldToMap(pos: WorldPos): MapPoint | null {
  const toMap = C_Map.GetMapPosFromWorldPos;
  if (toMap == null) return null;
  const world = CreateVector2D(pos.x, pos.y);
  const [uiMapId, point] = toMap(pos.continent, world);
  if (uiMapId != null && point != null) return { uiMapId, x: point.x, y: point.y };
  const best = C_Map.GetBestMapForUnit("player");
  if (best == null) return null;
  const [, local] = toMap(pos.continent, world, best);
  if (local == null || !inUnitRange(local.x) || !inUnitRange(local.y)) return null;
  return { uiMapId: best, x: local.x, y: local.y };
}

export function mapToWorld(repo: QuestRepository): AreaToWorld {
  return (point) => {
    const uiMapId = repo.uiMapIdForArea(point.areaId);
    return uiMapId == null ? null : uiMapToWorld(uiMapId, point.x, point.y);
  };
}

// As Questie DistanceUtils.GetNearestFinisherOrStarter with IsFriendlyToPlayer: nil friendlyToFaction counts as friendly.
export function isFriendlyTo(read: "A" | "H" | "AH" | null, side: "A" | "H"): boolean {
  return read == null || read === "AH" || read === side;
}

const FRIENDLY = "friendly";
const HOSTILE = "hostile";

function friendlyAuctioneers(auctioneers: ProfessionData["auctioneers"], side: "A" | "H" | null): number[] {
  const out: number[] = [];
  for (const a of auctioneers) if (side == null || isFriendlyTo(a.faction, side)) out.push(a.npcId);
  return out;
}

// Auctioneers to buy, bankers to withdraw.
function serviceNpcs(how: "buy" | "bank", services: Pick<ProfessionData, "auctioneers" | "bankers">, side: "A" | "H" | null): number[] {
  return friendlyAuctioneers(how === "buy" ? services.auctioneers : services.bankers, side);
}

// Spawn of the quest's starter, objective source or finisher for route insertion: the one nearest to the
// player (a battleground quest's finisher stands in every capital), else the first convertible one.
export function createPlaceFor(
  repo: QuestRepository,
  faction: () => "A" | "H" | null,
  near: () => WorldPos | null,
  toWorld: (uiMapId: number, x: number, y: number) => WorldPos | null = uiMapToWorld,
  planFor: PlanFor | null = null,
  services: Pick<ProfessionData, "auctioneers" | "bankers"> = PROFESSIONS,
): PlaceFor {
  const first = (points: AreaPoint[]): { uiMapId: number; x: number; y: number } | null => {
    const from = near();
    let best: { uiMapId: number; x: number; y: number } | null = null;
    let bestYards = Infinity;
    for (const point of points) {
      const uiMapId = repo.uiMapIdForArea(point.areaId);
      const pos = uiMapId == null ? null : toWorld(uiMapId, point.x, point.y);
      if (uiMapId == null || pos == null) continue;
      if (from == null) return { uiMapId, x: point.x, y: point.y };
      const yards = distance(from, pos);
      if (best == null || yards < bestYards) {
        best = { uiMapId, x: point.x, y: point.y };
        bestYards = yards;
      }
    }
    return best;
  };
  const from = (npcs: number[], objects: number[], friendlyOnly: boolean): { uiMapId: number; x: number; y: number } | null => {
    const side = faction();
    for (const id of npcs) {
      if (friendlyOnly && side != null && !isFriendlyTo(repo.npcFriendlyTo(id), side)) continue;
      const place = first(repo.npcSpawns(id));
      if (place != null) return place;
    }
    for (const id of objects) {
      const place = first(repo.objectSpawns(id));
      if (place != null) return place;
    }
    return null;
  };
  return (q, kind, objectiveIndex) => {
    if (kind === "accept") return from(q.starterNpcs, q.starterObjects, true);
    if (kind === "turnin") return from(q.finisherNpcs, q.finisherObjects, true);
    const objective = q.objectives.find((o) => o.index === objectiveIndex);
    if (objective == null) return null;
    if (objective.kind === "npc") return from([objective.id, ...(objective.altIds ?? [])], [], false);
    if (objective.kind === "object") return from([], [objective.id], false);
    if (objective.kind !== "item") return null;
    const plan = planFor?.(q, objective.index) ?? null;
    if (plan == null) {
      const sources = repo.itemSources(objective.id);
      return from(sources.npcs, sources.objects, false);
    }
    if (plan.how === "gather") return from(plan.npcs, plan.objects, false);
    if (plan.how !== "buy" && plan.how !== "bank") return "anywhere";
    const points: AreaPoint[] = [];
    for (const id of serviceNpcs(plan.how, services, faction())) for (const point of repo.npcSpawns(id)) points.push(point);
    return first(points);
  };
}

export function createPositions(
  repo: QuestRepository,
  toWorld: AreaToWorld,
  faction: () => "A" | "H" | null,
  planFor: PlanFor | null = null,
  services: Pick<ProfessionData, "auctioneers" | "bankers"> = PROFESSIONS,
): CompletionInput["positionsFor"] {
  const friendly: Record<number, string> = {};
  const npcPoints: Record<number, WorldPos[]> = {};
  const objectPoints: Record<number, WorldPos[]> = {};
  const itemSources: Record<number, { npcs: number[]; objects: number[] }> = {};

  const convert = (points: AreaPoint[]): WorldPos[] => {
    const out: WorldPos[] = [];
    for (const point of points) {
      const pos = toWorld(point);
      if (pos != null) out.push(pos);
    }
    return out;
  };

  // No outdoor spawn: the entrances of its dungeon, as Questie does.
  const cached = (cache: Record<number, WorldPos[]>, kind: "npc" | "object", id: number, read: (id: number) => AreaPoint[]): WorldPos[] => {
    let points = cache[id];
    if (points == null) {
      points = convert(read(id));
      if (points.length === 0) {
        points = convert(repo.instanceEntrances(kind, id));
        for (const point of points) point.entrance = true;
      }
      cache[id] = points;
    }
    return points;
  };

  const collect = (npcs: number[], objects: number[]): WorldPos[] => {
    const out: WorldPos[] = [];
    for (const id of npcs) for (const pos of cached(npcPoints, "npc", id, (n) => repo.npcSpawns(n))) out.push(pos);
    for (const id of objects) for (const pos of cached(objectPoints, "object", id, (o) => repo.objectSpawns(o))) out.push(pos);
    return out;
  };

  const friendlyNpcs = (npcs: number[]): number[] => {
    const side = faction();
    if (side == null) return npcs;
    return npcs.filter((id) => {
      let to = friendly[id];
      if (to == null) {
        to = isFriendlyTo(repo.npcFriendlyTo(id), side) ? FRIENDLY : HOSTILE;
        friendly[id] = to;
      }
      return to !== HOSTILE;
    });
  };

  return (q, kind, objectiveIndex) => {
    if (kind === "accept") return collect(friendlyNpcs(q.starterNpcs), q.starterObjects);
    if (kind === "turnin") return collect(friendlyNpcs(q.finisherNpcs), q.finisherObjects);
    const objective = q.objectives.find((o) => o.index === objectiveIndex);
    if (objective == null) return [];
    if (objective.kind === "npc") return collect([objective.id, ...(objective.altIds ?? [])], []);
    if (objective.kind === "object") return collect([], [objective.id]);
    if (objective.kind !== "item") return [];
    const plan = planFor?.(q, objective.index) ?? null;
    if (plan != null) {
      if (plan.how === "gather") return collect(plan.npcs, plan.objects);
      return plan.how === "buy" || plan.how === "bank" ? collect(serviceNpcs(plan.how, services, faction()), []) : [];
    }
    let sources = itemSources[objective.id];
    if (sources == null) {
      sources = repo.itemSources(objective.id);
      itemSources[objective.id] = sources;
    }
    return collect(sources.npcs, sources.objects);
  };
}

// Quest started by a looted item: the item to loot and where its sources spawn.
export type StarterLoot = (q: QuestInfo, npcId: number | null) => { item: string; points: WorldPos[] } | null;

export function createStarterLoot(repo: QuestRepository, toWorld: AreaToWorld, itemName: (itemId: number) => string | null): StarterLoot {
  return (q, npcId) => {
    if (q.starterNpcs.length + q.starterObjects.length > 0 || q.starterItems.length === 0) return null;
    let itemId = q.starterItems[0];
    let sources = repo.itemSources(itemId);
    if (npcId != null) {
      for (const id of q.starterItems) {
        const found = repo.itemSources(id);
        if (found.npcs.includes(npcId)) {
          itemId = id;
          sources = found;
          break;
        }
      }
    }
    const points: WorldPos[] = [];
    for (const id of sources.npcs) for (const p of repo.npcSpawns(id)) {
      const pos = toWorld(p);
      if (pos != null) points.push(pos);
    }
    for (const id of sources.objects) for (const p of repo.objectSpawns(id)) {
      const pos = toWorld(p);
      if (pos != null) points.push(pos);
    }
    return { item: itemName(itemId) ?? `#${itemId}`, points };
  };
}
