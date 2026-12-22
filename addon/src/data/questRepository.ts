import { t } from "../core/l10n";
import { reportOnce } from "../core/report";

export interface AreaPoint {
  areaId: number;
  x: number;
  y: number;
}

// "missing" holds the slot of a creature, object or item objective whose id cannot be read.
// altIds: the other creatures that credit the same objective.
export type QuestObjectiveRef =
  | { kind: "npc" | "object" | "item"; id: number; altIds?: number[]; required: number; index: number }
  | { kind: "reputation" | "spell" | "event" | "missing"; index: number };

type ObjectiveHint = keyof QuestieDBObjectiveFirst;

export interface QuestInfo {
  id: number;
  name: string;
  level: number;
  requiredLevel: number;
  requiredMaxLevel: number | null;
  races: number;
  classes: number;
  preGroup: number[];
  preSingle: number[];
  exclusiveTo: number[];
  nextInChain: number | null;
  children: number[];
  starterNpcs: number[];
  starterObjects: number[];
  // Items whose use starts the quest (looted or found).
  starterItems: number[];
  finisherNpcs: number[];
  finisherObjects: number[];
  objectives: QuestObjectiveRef[];
  baseXp: number | null;
  hasUnsupportedRequirement: boolean;
  repeatable: boolean;
  // Holiday or event quest: only there while the event runs.
  seasonal: boolean;
  // Only cloth to hand in: worth nothing at max level.
  clothDonation: boolean;
  isElite: boolean;
  zoneAreaId: number | null;
  sourceItemId: number | null;
  requiredSourceItems: number[];
}

// QuestieDB v1.1.6 questKeys specialFlags: 1 = Repeatable. Bit 2 also marks escorts, so events come from the sort.
const REPEATABLE_FLAG = 1;
// zoneOrSort of holidays and events: QuestieDB v1.1.6 src/corrections/enum/quests.lua
// (-284 Special only holds Children's Week tours on Forever, plus CLUCK!).
const EVENT_SORTS = new Set([-404, -402, -378, -376, -375, -374, -370, -369, -366, -364, -284, -41, -22, -21]);
// Linen, Wool, Silk, Mageweave, Runecloth: QuestieDB v1.1.6 data/Classic/classicItemDB.lua.
const CLOTH_ITEMS = new Set([2589, 2592, 4306, 4338, 14047]);

// Lua 5.1 has no bitwise operators.
export function hasFlag(flags: number, bit: number): boolean {
  return Math.floor(flags / bit) % 2 === 1;
}

export function isClothDonation(objectives: QuestObjectiveRef[]): boolean {
  return objectives.length > 0 && objectives.every((o) => o.kind === "item" && CLOTH_ITEMS.has(o.id));
}

export interface QuestRepository {
  get(id: number): QuestInfo | null;
  allIds(): number[];
  npcSpawns(npcId: number): AreaPoint[];
  objectSpawns(objectId: number): AreaPoint[];
  // Entrances of the dungeons where the entity spawns inside the instance.
  instanceEntrances(kind: "npc" | "object", id: number): AreaPoint[];
  itemSources(itemId: number): { npcs: number[]; objects: number[] };
  uiMapIdForArea(areaId: number): number | null;
  npcFriendlyTo(npcId: number): "A" | "H" | "AH" | null;
  npcName(npcId: number): string | null;
  objectName(objectId: number): string | null;
  itemName(itemId: number): string | null;
  lastError(): string | null;
}

export type RepoResult = { ok: true; repo: QuestRepository } | { ok: false; message: string };

const CONTRACT = 4;
const MIN_ELITE_RANK = 1;
const MAX_ELITE_RANK = 3;
const NO_RANK = -1;

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function slot(tuple: unknown, index: number): unknown {
  return tuple != null && typeof tuple === "object" ? (tuple as unknown[])[index] : null;
}

function entries(list: unknown): unknown[] {
  return list != null && typeof list === "object" ? (list as unknown[]) : [];
}

function numList(value: unknown): number[] {
  const out: number[] = [];
  for (const item of entries(value)) {
    const n = num(item);
    if (n != null) out.push(n);
  }
  return out;
}

function present<T>(value: T | null, what: string): T {
  if (value == null) throw new Error(`${what} is missing`);
  return value;
}

function decodeMap(raw: unknown, what: string): Record<string, unknown> {
  let value = raw;
  if (typeof raw === "string") {
    const [chunk, compileError] = loadstring(raw, `=${what}`);
    if (chunk == null) throw new Error(`${what} does not compile: ${compileError}`);
    value = chunk();
  }
  if (value == null || typeof value !== "object") throw new Error(`${what} is not a table`);
  return value as Record<string, unknown>;
}

// As Questie Database/Zones/zoneDB.lua ZoneDB.Initialize: decode both payloads, then apply the override on top.
function readAreaToUiMap(zones: { private: QuestieDBZonePrivate }): QuestieDBIdMap<unknown> {
  const merged: QuestieDBIdMap<unknown> = {};
  const sources = [
    decodeMap(zones.private.areaIdToUiMapId, "ZoneDB.private.areaIdToUiMapId"),
    decodeMap(zones.private.areaIdToUiMapIdOverride, "ZoneDB.private.areaIdToUiMapIdOverride"),
  ];
  for (const source of sources) for (const [key, uiMapId] of Object.entries(source)) merged[Number(key)] = uiMapId;
  return merged;
}

function readSpawns(spawns: unknown): AreaPoint[] {
  if (spawns == null || typeof spawns !== "object") return [];
  const points: AreaPoint[] = [];
  for (const [key, list] of Object.entries(spawns as QuestieDBSpawnList)) {
    const areaId = Number(key);
    if (!Number.isFinite(areaId)) continue;
    for (const coord of entries(list)) {
      const x = num(slot(coord, 0));
      const y = num(slot(coord, 1));
      if (x == null || y == null || (x === -1 && y === -1)) continue;
      points.push({ areaId, x, y });
    }
  }
  return points;
}

// QuestieDB stores in-instance spawns as [-1, -1] in the dungeon's area.
function instanceAreas(spawns: unknown): number[] {
  if (spawns == null || typeof spawns !== "object") return [];
  const areas: number[] = [];
  for (const [key, list] of Object.entries(spawns as QuestieDBSpawnList)) {
    const areaId = Number(key);
    if (Number.isFinite(areaId) && entries(list).some((c) => num(slot(c, 0)) === -1 && num(slot(c, 1)) === -1)) areas.push(areaId);
  }
  return areas;
}

// As Questie ZoneDB:GetDungeonLocation; alternative area ids share the entry, a main id always wins.
function readDungeonEntrances(dungeons: QuestieDBIdMap<QuestieDBDungeon>): Record<number, AreaPoint[]> {
  const byArea: Record<number, AreaPoint[]> = {};
  const alternatives: [number, AreaPoint[]][] = [];
  for (const [key, dungeon] of Object.entries(dungeons)) {
    const points: AreaPoint[] = [];
    for (const location of entries(slot(dungeon, 3))) {
      const areaId = num(slot(location, 0));
      const x = num(slot(location, 1));
      const y = num(slot(location, 2));
      if (areaId != null && x != null && y != null) points.push({ areaId, x, y });
    }
    byArea[Number(key)] = points;
    for (const alt of numList(slot(dungeon, 1))) alternatives.push([alt, points]);
  }
  for (const [alt, points] of alternatives) if (byArea[alt] == null) byArea[alt] = points;
  return byArea;
}

// Same order as Questie QuestieDB.GetQuest ObjectiveData, so indexes match the quest log objective rows.
function readObjectives(
  raw: unknown,
  triggerEnd: unknown,
  first: (hint: ObjectiveHint) => boolean,
  isEliteNpc: (npcId: number) => boolean,
): { refs: QuestObjectiveRef[]; elite: boolean } {
  const refs: QuestObjectiveRef[] = [];
  let elite = false;
  const add = (ref: QuestObjectiveRef, hint: ObjectiveHint | null): void => {
    if (hint != null && first(hint)) refs.unshift(ref);
    else refs.push(ref);
  };
  const tracked = (kind: "npc" | "object" | "item", id: number | null, required: number | null, hint: ObjectiveHint | null, altIds: number[] = []): void => {
    if (id == null) return add({ kind: "missing", index: 0 }, hint);
    const ref: QuestObjectiveRef = { kind, id, required: required ?? 1, index: 0 };
    if (altIds.length > 0) ref.altIds = altIds;
    add(ref, hint);
  };

  for (const entry of entries(slot(raw, 0))) {
    const id = num(slot(entry, 0));
    if (id != null && isEliteNpc(id)) elite = true;
    tracked("npc", id, num(slot(entry, 2)), null);
  }
  for (const entry of entries(slot(raw, 1))) tracked("object", num(slot(entry, 0)), num(slot(entry, 2)), "objectObjectiveFirst");
  for (const entry of entries(slot(raw, 2))) tracked("item", num(slot(entry, 0)), num(slot(entry, 2)), "itemObjectiveFirst");
  if (slot(raw, 3) != null) add({ kind: "reputation", index: 0 }, null);
  for (const entry of entries(slot(raw, 4))) {
    const credits = numList(slot(entry, 0));
    if (credits.some((credit) => isEliteNpc(credit))) elite = true;
    const id = credits.length > 0 ? credits[0] : num(slot(entry, 1));
    tracked("npc", id, num(slot(entry, 3)), "killCreditObjectiveFirst", credits.slice(1));
  }
  for (const _entry of entries(slot(raw, 5))) add({ kind: "spell", index: 0 }, "spellObjectiveFirst");
  if (triggerEnd != null) add({ kind: "event", index: 0 }, "eventObjectiveFirst");
  for (let i = 0; i < refs.length; i++) refs[i].index = i + 1;
  return { refs, elite };
}

export function isEliteRank(rank: number): boolean {
  return rank >= MIN_ELITE_RANK && rank <= MAX_ELITE_RANK;
}

function buildRepository(lib: LibQuestieDBApi): QuestRepository {
  let firstError: string | null = null;
  const failed: Record<string, true> = {};
  const record = (method: string, error: unknown): void => {
    if (failed[method] != null) return;
    failed[method] = true;
    if (firstError == null) firstError = `${method}: ${String(error)}`;
    reportOnce(`repository:${method}`, t("repositoryReadFailed").replace("{method}", method).replace("{error}", String(error)));
  };
  const safe = <T>(method: string, fallback: T, read: () => T): T => {
    try {
      return read();
    } catch (error) {
      record(method, error);
      return fallback;
    }
  };

  const xpDb = safe<QuestieDBIdMap<QuestieDBPair> | null>("QuestXP", null, () =>
    present(lib.Support.Get("QuestXP").db, "QuestXP.db"),
  );
  const areaToUiMap = safe<QuestieDBIdMap<unknown> | null>("ZoneDB", null, () =>
    readAreaToUiMap(present(lib.Support.Get("ZoneDB"), "ZoneDB")),
  );
  const hints = safe<QuestieDBObjectiveFirst | null>("ObjectiveFirst", null, () =>
    present(lib.ObjectiveFirst, "LibQuestieDB.ObjectiveFirst"),
  );
  const quests: Record<number, QuestInfo> = {};
  const missing: Record<number, true> = {};
  const ranks: Record<number, number> = {};
  // "" marks a name already read as missing.
  const npcNames: Record<number, string> = {};
  const objectNames: Record<number, string> = {};
  const itemNames: Record<number, string> = {};
  const cachedName = (method: string, cache: Record<number, string>, id: number, read: () => unknown): string | null => {
    let name = cache[id];
    if (name == null) {
      const value = safe<unknown>(method, null, read);
      name = typeof value === "string" ? value : "";
      cache[id] = name;
    }
    return name === "" ? null : name;
  };
  let ids: number[] | null = null;
  // Read on first use: the route builder never needs it.
  let entrancesRead = false;
  let entranceByArea: Record<number, AreaPoint[]> | null = null;
  const entrancesOf = (spawns: unknown): AreaPoint[] => {
    const areas = instanceAreas(spawns);
    if (areas.length === 0) return [];
    if (!entrancesRead) {
      entrancesRead = true;
      entranceByArea = safe<Record<number, AreaPoint[]> | null>("dungeons", null, () =>
        readDungeonEntrances(present(lib.Support.Get("ZoneDB").private.dungeons, "ZoneDB.private.dungeons")),
      );
    }
    const byArea = entranceByArea;
    if (byArea == null) return [];
    const out: AreaPoint[] = [];
    const seen = new Set<AreaPoint[]>();
    for (const areaId of areas) {
      const points = byArea[areaId];
      if (points == null || points.length === 0) {
        reportOnce(`dungeonEntrance:${areaId}`, t("dungeonEntranceMissing").replace("{area}", String(areaId)));
      } else if (!seen.has(points)) {
        seen.add(points);
        for (const p of points) out.push(p);
      }
    }
    return out;
  };
  const field = (id: number, name: string): unknown => lib.Quest.Get(id, name);

  const isEliteNpc = (npcId: number): boolean => {
    let rank = ranks[npcId];
    if (rank == null) {
      rank = num(lib.Npc.Get(npcId, "rank")) ?? NO_RANK;
      ranks[npcId] = rank;
    }
    return isEliteRank(rank);
  };

  const readQuest = (id: number): QuestInfo | null => {
    const name = field(id, "name");
    const level = num(field(id, "questLevel"));
    if (typeof name !== "string" || level == null) return null;

    const startedBy = field(id, "startedBy");
    const finishedBy = field(id, "finishedBy");
    const objectives = readObjectives(
      field(id, "objectives"),
      field(id, "triggerEnd"),
      (hint) => hints != null && hints[hint]?.[id] === true,
      isEliteNpc,
    );
    const nextInChain = num(field(id, "nextQuestInChain"));
    const maxLevel = num(field(id, "requiredMaxLevel"));
    const zone = num(field(id, "zoneOrSort"));
    const flags = num(field(id, "specialFlags")) ?? 0;
    const sourceItem = num(field(id, "sourceItemId"));

    return {
      id,
      name,
      level,
      requiredLevel: num(field(id, "requiredLevel")) ?? 0,
      requiredMaxLevel: maxLevel != null && maxLevel > 0 ? maxLevel : null,
      races: num(field(id, "requiredRaces")) ?? 0,
      classes: num(field(id, "requiredClasses")) ?? 0,
      preGroup: numList(field(id, "preQuestGroup")),
      preSingle: numList(field(id, "preQuestSingle")),
      exclusiveTo: numList(field(id, "exclusiveTo")),
      nextInChain: nextInChain != null && nextInChain > 0 ? nextInChain : null,
      children: numList(field(id, "childQuests")),
      starterNpcs: numList(slot(startedBy, 0)),
      starterObjects: numList(slot(startedBy, 1)),
      starterItems: numList(slot(startedBy, 2)),
      finisherNpcs: numList(slot(finishedBy, 0)),
      finisherObjects: numList(slot(finishedBy, 1)),
      objectives: objectives.refs,
      baseXp: xpDb == null ? null : num(slot(xpDb[id], 1)),
      hasUnsupportedRequirement:
        field(id, "requiredSkill") != null ||
        field(id, "requiredMinRep") != null ||
        field(id, "requiredMaxRep") != null ||
        (field(id, "requiredSpell") ?? 0) !== 0,
      repeatable: hasFlag(flags, REPEATABLE_FLAG),
      seasonal: zone != null && EVENT_SORTS.has(zone),
      clothDonation: isClothDonation(objectives.refs),
      isElite: objectives.elite,
      zoneAreaId: zone != null && zone > 0 ? zone : null,
      sourceItemId: sourceItem != null && sourceItem > 0 ? sourceItem : null,
      requiredSourceItems: numList(field(id, "requiredSourceItems")),
    };
  };

  return {
    get: (id) => {
      const cached = quests[id];
      if (cached != null) return cached;
      if (missing[id] != null) return null;
      const quest = safe<QuestInfo | null>("get", null, () => readQuest(id));
      if (quest == null) missing[id] = true;
      else quests[id] = quest;
      return quest;
    },
    allIds: () => {
      if (ids == null) ids = safe<number[]>("allIds", [], () => numList(lib.Quest.GetAllIds()));
      return ids;
    },
    npcSpawns: (npcId) => safe<AreaPoint[]>("npcSpawns", [], () => readSpawns(lib.Npc.Get(npcId, "spawns"))),
    objectSpawns: (objectId) =>
      safe<AreaPoint[]>("objectSpawns", [], () => readSpawns(lib.Object.Get(objectId, "spawns"))),
    instanceEntrances: (kind, id) =>
      safe<AreaPoint[]>("instanceEntrances", [], () =>
        entrancesOf(kind === "npc" ? lib.Npc.Get(id, "spawns") : lib.Object.Get(id, "spawns")),
      ),
    itemSources: (itemId) =>
      safe<{ npcs: number[]; objects: number[] }>("itemSources", { npcs: [], objects: [] }, () => ({
        npcs: numList(lib.Item.Get(itemId, "npcDrops")),
        objects: numList(lib.Item.Get(itemId, "objectDrops")),
      })),
    uiMapIdForArea: (areaId) =>
      areaToUiMap == null ? null : safe<number | null>("uiMapIdForArea", null, () => num(areaToUiMap[areaId])),
    npcFriendlyTo: (npcId) =>
      safe<"A" | "H" | "AH" | null>("npcFriendlyTo", null, () => {
        const value = lib.Npc.Get(npcId, "friendlyToFaction");
        return value === "A" || value === "H" || value === "AH" ? value : null;
      }),
    npcName: (npcId) => cachedName("npcName", npcNames, npcId, () => lib.Npc.Get(npcId, "name")),
    objectName: (objectId) => cachedName("objectName", objectNames, objectId, () => lib.Object.Get(objectId, "name")),
    itemName: (itemId) => cachedName("itemName", itemNames, itemId, () => lib.Item.Get(itemId, "name")),
    lastError: () => firstError,
  };
}

export function createQuestRepository(lib: LibQuestieDBApi | null): RepoResult {
  if (lib == null) return { ok: false, message: "QuestieDB is not loaded" };
  try {
    const [ok, message] = lib.RequireContract(CONTRACT);
    if (!ok) return { ok: false, message: message ?? `QuestieDB contract ${CONTRACT} is not supported` };
    return { ok: true, repo: buildRepository(lib) };
  } catch (error) {
    return { ok: false, message: `QuestieDB could not be read: ${String(error)}` };
  }
}
