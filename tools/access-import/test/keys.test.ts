import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cmangosPath, readSqlFile } from "../../route-builder/ingest/cmangos";
import { parseCsv } from "../../route-builder/ingest/csv";
import { WAGO_DB2 } from "../../route-builder/sources";
import { checkKeys, parseKeySources } from "../keySources";
import { KEYS, keyEntry, type KeyDef } from "../keys";

function table(name: string, columns: string[], rows: string[]): string {
  return [`CREATE TABLE \`${name}\` (`, ...columns.map((c) => `  \`${c}\` int,`), ") ENGINE=InnoDB;", `INSERT INTO \`${name}\` VALUES ${rows.join(",")};`].join("\n");
}

const REWARDS = ["RewItemId1", "RewItemId2", "RewItemId3", "RewItemId4", "RewChoiceItemId1", "RewChoiceItemId2", "RewChoiceItemId3", "RewChoiceItemId4", "RewChoiceItemId5", "RewChoiceItemId6"];
const SQL = [
  table("item_template", ["entry", "name"], ["(18249,'Crescent Key')", "(10000,'Margol\\'s Horn')", "(5396,'Key to Searing Gorge')", "(18266,'Gordok Courtyard Key')"]),
  table("creature_template", ["Entry", "LootId"], ["(14354,14354)", "(5833,5833)", "(1,0)"]),
  table("creature_loot_template", ["entry", "item", "ChanceOrQuestChance", "groupid", "mincountOrRef"], ["(14354,18249,100,0,1)", "(5833,10000,-100,0,1)"]),
  table("gameobject_template", ["entry", "type", "name", "data1"], ["(177188,0,'Door',1562)", "(150137,0,'Door',84)", "(177219,0,'Gordok Courtyard Door',1563)", "(179516,3,'Fengus\\'s Chest',900)"]),
  table("gameobject_loot_template", ["entry", "item", "mincountOrRef"], ["(900,18266,1)"]),
  table("quest_template", ["entry", ...REWARDS], ["(3201,5396,0,0,0,0,0,0,0,0,0)", "(3182,0,0,0,0,0,0,0,0,0,0)"]),
].join("\n");

function lock(id: number, items: number[]): Record<string, string> {
  const row: Record<string, string> = { ID: String(id) };
  for (let i = 0; i < 8; i++) {
    row[`Type_${i}`] = i < items.length ? "1" : "0";
    row[`_Index_${i}`] = String(items[i] ?? 0);
  }
  return row;
}

const LOCKS = [lock(1562, [18249]), lock(84, [5396]), lock(1563, [18266])];
const sources = () => parseKeySources(SQL, "fixture.sql", LOCKS, "Lock.csv");

const CRESCENT: KeyDef = { item: 18249, name: { enUS: "Crescent Key", frFR: "Clé en croissant" }, faction: "AH", obtain: [{ kind: "kill", ref: 14354 }] };
const SEARING: KeyDef = {
  item: 5396,
  name: { enUS: "Key to Searing Gorge", frFR: "x" },
  faction: "A",
  obtain: [{ kind: "kill", ref: 5833 }, { kind: "item", ref: 10000 }, { kind: "quest", ref: 3201 }],
};
const COURTYARD: KeyDef = { item: 18266, name: { enUS: "Gordok Courtyard Key", frFR: "x" }, faction: "AH", obtain: [{ kind: "click", ref: 179516 }] };

describe("checkKeys", () => {
  it("accepts drop, quest-reward and chest keys and lists their doors", () => {
    expect(checkKeys([CRESCENT, SEARING, COURTYARD], sources())).toEqual([
      { entry: "key-18249", source: "npc 14354 drops 18249 at 100%", doors: [{ object: 177188, name: "Door" }] },
      { entry: "key-5396", source: "npc 5833 drops 10000 at 100%, quest 3201 rewards 5396", doors: [{ object: 150137, name: "Door" }] },
      { entry: "key-18266", source: "object 179516 holds 18266", doors: [{ object: 177219, name: "Gordok Courtyard Door" }] },
    ]);
  });

  it("fails loudly on a wrong name, a missing door or a wrong source", () => {
    const s = sources();
    expect(() => checkKeys([{ ...CRESCENT, name: { enUS: "Crescent", frFR: "x" } }], s)).toThrow(/cmangos names it Crescent Key/);
    expect(() => checkKeys([{ ...CRESCENT, item: 10000, name: { enUS: "Margol's Horn", frFR: "x" } }], s)).toThrow(/opens no door/);
    expect(() => checkKeys([{ ...CRESCENT, obtain: [{ kind: "kill", ref: 1 }] }], s)).toThrow(/npc 1 does not drop/);
    expect(() => checkKeys([{ ...SEARING, obtain: [{ kind: "quest", ref: 3182 }] }], s)).toThrow(/quest 3182 does not give/);
    expect(() => checkKeys([{ ...CRESCENT, obtain: [] }], s)).toThrow(/no step to come from/);
  });
});

describe("keyEntry", () => {
  it("chains the obtain steps, the key and an end step", () => {
    expect(keyEntry(SEARING)).toEqual({
      id: "key-5396",
      group: "key",
      faction: "A",
      levels: null,
      name: { enUS: "Key to Searing Gorge", frFR: "x" },
      steps: [
        { id: 10, kind: "kill", ref: 5833, follows: [], origin: "cmangos" },
        { id: 20, kind: "item", ref: 10000, follows: [10], origin: "cmangos" },
        { id: 30, kind: "quest", ref: 3201, follows: [20], origin: "cmangos" },
        { id: 40, kind: "item", ref: 5396, follows: [30], origin: "cmangos" },
        { id: 50, kind: "end", ref: 0, follows: [40], origin: "cmangos" },
      ],
    });
  });

  it("keeps the real list unique", () => {
    const items = KEYS.map((k) => k.item);
    expect(new Set(items).size).toBe(items.length);
    expect(items).toEqual(expect.arrayContaining([5396, 6893, 11140, 12382, 13873, 18249, 18266, 18268]));
  });
});

const LOCK_FILE = join("vendor", "wago", `Lock-${WAGO_DB2.build}.csv`);

describe("door keys on the pinned data", () => {
  it.skipIf(!existsSync(cmangosPath()))(
    "every key passes the check",
    () => {
      const s = parseKeySources(readSqlFile(cmangosPath()), cmangosPath(), parseCsv(readFileSync(LOCK_FILE, "utf8"), LOCK_FILE), LOCK_FILE);
      expect(checkKeys(KEYS, s).map((k) => k.entry)).toEqual(KEYS.map((k) => `key-${k.item}`));
    },
    120000,
  );
});
