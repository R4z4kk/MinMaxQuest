import { parseCmangosLoot, parseSqlTable, type CmangosLoot } from "../route-builder/ingest/cmangos";
import { csvNumber } from "../route-builder/ingest/csv";
import { keyEntryId, type KeyDef } from "./keys";

// cmangos 1.12 gameobject types: 0 = door (data1 = lock id), 3 = chest (data1 = loot id).
const DOOR = 0;
const CHEST = 3;
// wago.tools Lock: Type_i 1 = the lock opens with the item _Index_i.
const LOCK_ITEM = 1;
const LOCK_SLOTS = 8;
const REWARD_COLUMNS = [1, 2, 3, 4].map((n) => `RewItemId${n}`).concat([1, 2, 3, 4, 5, 6].map((n) => `RewChoiceItemId${n}`));

export interface KeySources {
  itemName(item: number): string | null;
  doors(item: number): { object: number; name: string }[];
  npcLoot: CmangosLoot;
  objectGives(object: number, item: number): boolean;
  questRewards(quest: number, item: number): boolean;
}

export interface KeyCheck {
  entry: string;
  source: string;
  doors: { object: number; name: string }[];
}

function text(value: unknown, where: string): string {
  if (typeof value !== "string") throw new Error(`${where}: expected a string`);
  return value;
}

export function parseKeySources(sql: string, sqlFile: string, locks: Record<string, string>[], lockFile: string): KeySources {
  const lockItems = new Map<number, number[]>();
  locks.forEach((row, i) => {
    const id = csvNumber(row, "ID", lockFile, i + 2);
    for (let slot = 0; slot < LOCK_SLOTS; slot++) {
      if (csvNumber(row, `Type_${slot}`, lockFile, i + 2) !== LOCK_ITEM) continue;
      lockItems.set(id, [...(lockItems.get(id) ?? []), csvNumber(row, `_Index_${slot}`, lockFile, i + 2)]);
    }
  });
  const names = new Map<number, string>();
  for (const row of parseSqlTable(sql, sqlFile, "item_template", ["entry", "name"])) names.set(row.int("entry"), text(row.value("name"), row.where));
  const doors = new Map<number, { object: number; name: string }[]>();
  const chestLoot = new Map<number, number>();
  for (const row of parseSqlTable(sql, sqlFile, "gameobject_template", ["entry", "type", "name", "data1"])) {
    const object = row.int("entry");
    if (row.int("type") === CHEST) chestLoot.set(object, row.int("data1"));
    if (row.int("type") !== DOOR) continue;
    for (const item of lockItems.get(row.int("data1")) ?? []) doors.set(item, [...(doors.get(item) ?? []), { object, name: text(row.value("name"), row.where) }]);
  }
  const objectLoot = new Set<string>();
  for (const row of parseSqlTable(sql, sqlFile, "gameobject_loot_template", ["entry", "item", "mincountOrRef"])) {
    if (row.int("mincountOrRef") > 0) objectLoot.add(`${row.int("entry")}:${row.int("item")}`);
  }
  const rewards = new Set<string>();
  for (const row of parseSqlTable(sql, sqlFile, "quest_template", ["entry", ...REWARD_COLUMNS])) {
    for (const column of REWARD_COLUMNS) if (row.int(column) > 0) rewards.add(`${row.int("entry")}:${row.int(column)}`);
  }
  return {
    itemName: (item) => names.get(item) ?? null,
    doors: (item) => doors.get(item) ?? [],
    npcLoot: parseCmangosLoot(sql, sqlFile),
    objectGives: (object, item) => {
      const loot = chestLoot.get(object);
      return loot != null && objectLoot.has(`${loot}:${item}`);
    },
    questRewards: (quest, item) => rewards.has(`${quest}:${item}`),
  };
}

const PERCENT = 100;

// Throws unless the key opens a door and each item, the key included, comes from the step before it.
export function checkKeys(defs: KeyDef[], s: KeySources): KeyCheck[] {
  return defs.map((def) => {
    const where = `key ${def.item}`;
    const name = s.itemName(def.item);
    if (name !== def.name.enUS) throw new Error(`${where}: cmangos names it ${name ?? "nothing"}, not ${def.name.enUS}`);
    const doors = s.doors(def.item);
    if (doors.length === 0) throw new Error(`${where}: opens no door (cmangos gameobject_template + wago Lock)`);
    const steps = [...def.obtain, { kind: "item" as const, ref: def.item }];
    const sources = steps.flatMap((step, i) => {
      if (step.kind !== "item") return [];
      const from = steps[i - 1];
      if (from == null) throw new Error(`${where}: item ${step.ref} has no step to come from`);
      if (from.kind === "kill") {
        const rate = s.npcLoot.dropRate(step.ref, from.ref);
        if (rate == null || rate <= 0) throw new Error(`${where}: npc ${from.ref} does not drop item ${step.ref}`);
        return [`npc ${from.ref} drops ${step.ref} at ${Math.round(rate * PERCENT)}%`];
      }
      if (from.kind === "click" && s.objectGives(from.ref, step.ref)) return [`object ${from.ref} holds ${step.ref}`];
      if (from.kind === "quest" && s.questRewards(from.ref, step.ref)) return [`quest ${from.ref} rewards ${step.ref}`];
      throw new Error(`${where}: ${from.kind} ${from.ref} does not give item ${step.ref}`);
    });
    return { entry: keyEntryId(def.item), source: sources.join(", "), doors };
  });
}
