import { describe, expect, it } from "vitest";
import type { TravelData } from "../../../addon/src/data/generated/travel";
import type { QuestieSnapshot } from "../ingest/snapshot";
import type { CmangosCounts, CmangosLoot } from "../ingest/cmangos";
import { parseInstanceTypes } from "../ingest/instances";
import { zonePercentToWorld } from "../ingest/zones";
import { BUILDER, COLLECT_QUANTILE } from "../model/constants";
import { killsForItems } from "../model/drops";
import { buildWorld } from "../model/world";
import { ELWYNN, WESTFALL, snapshot, travel, zones } from "./fixtures";

const RACES = { 1: 1, 2: 2, 3: 4, 4: 8, 5: 16, 6: 32, 7: 64, 8: 128, 95: 4294967296, 96: 8589934592 };
const NODE_PERCENT = { x: 30, y: 30 };
const YARDS_PER_Y_PERCENT = (ELWYNN.maxX - ELWYNN.minX) / 100;

const AREA_CSV = [
  "ID,AreaName_lang,ContinentID",
  "209,\"Shadowfang Keep\",33",
  "2717,\"Molten Core\",409",
  "3277,\"Warsong Gulch\",489",
  "1583,\"Blackrock Spire\",0",
].join("\n");
const MAP_CSV = [
  "ID,MapName_lang,InstanceType,AreaTableID",
  "0,\"Eastern Kingdoms\",0,0",
  "33,\"Shadowfang, Keep\",1,0",
  "409,Molten Core,2,2717",
  "489,Warsong Gulch,3,3277",
  "229,Blackrock Spire,1,1583",
].join("\n");
const INSTANCES = parseInstanceTypes(AREA_CSV, "AreaTable.csv", MAP_CSV, "Map.csv");

type Npc = QuestieSnapshot["npcs"][number];

function npc(spawns: Record<number, number[][]>, extra: Partial<Npc> = {}): Npc {
  return { name: null, spawns, rank: 0, friendlyToFaction: "A", minLevel: 5, maxLevel: 5, npcFlags: 2, ...extra };
}

function fakeCounts(rows: [number, "npcOrObject" | "item", number, number][]): CmangosCounts {
  const map = new Map(rows.map(([questId, kind, id, count]) => [`${questId}:${kind}:${id}`, count]));
  return { get: (questId, kind, id) => map.get(`${questId}:${kind}:${id}`) ?? null };
}

const COUNTS = fakeCounts([
  [8, "item", 501, 6],
  [9, "npcOrObject", -600, 2],
  [9, "item", 502, 3],
  [21, "npcOrObject", 203, 5],
]);

const NO_LOOT: CmangosLoot = { dropRate: () => null };

function quest(name: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name, questLevel: 5, requiredLevel: 5, requiredRaces: 0, requiredClasses: 0,
    startedBy: [[100]], finishedBy: [[100]], objectives: [], zoneOrSort: 12, ...extra,
  };
}

function fixture(flightMasterYards = 3): QuestieSnapshot {
  const quests: Record<number, Record<string, unknown>> = {
    1: quest("Wolves", { requiredLevel: 1, questLevel: 2, objectivesText: ["Kill 8 Kobold Vermin."], objectives: [[[200, null, 0]]] }),
    2: quest("Pelts without rate", { objectivesText: ["Bring 5 Ragged Pelts."], objectives: [null, null, [[500, null, 0]]] }),
    3: quest("Nowhere", { startedBy: [[101]] }),
    4: quest("Warrior only", { requiredClasses: 1 }),
    5: quest("Into the Keep", { zoneOrSort: 209, objectives: [[[103, null, 1]]] }),
    6: quest("Back into the Keep", { zoneOrSort: 209, preQuestSingle: [5] }),
    7: quest("For the Horde", { startedBy: [[102]] }),
    8: quest("Fangs", { objectivesText: ["Bring 4 Wolf Fangs."], objectives: [null, null, [[501, null, 0]]] }),
    9: quest("Crates", { objectivesText: ["Open the crates."], objectives: [null, [[600, null, 0]], [[502, null, 0]]] }),
    10: quest("Into the Core", { zoneOrSort: 2717 }),
    11: quest("Into the Gulch", { zoneOrSort: 3277 }),
    13: quest("Willix", { startedBy: [[104]], finishedBy: [[104]] }),
    14: quest("Core objective", { objectives: [[[105, null, 1]]] }),
    15: quest("Mixed drops", { objectivesText: ["Collect 2 Mixed Pelts."], objectives: [null, null, [[503, null, 0]]] }),
    16: quest("Coldridge", { requiredLevel: 1, startedBy: [[110]], finishedBy: [[110]], zoneOrSort: 1 }),
    17: quest("Shadowglen", { requiredLevel: 1, startedBy: [[111]], finishedBy: [[111]], zoneOrSort: 141 }),
    18: quest("Zephras", { requiredLevel: 1, startedBy: [[112]], finishedBy: [[112]], zoneOrSort: 16593 }),
    19: quest("Uncounted", { objectives: [[[200, null, 0]]] }),
    20: quest("Credit", { objectivesText: ["Slay 3 Defias Thugs."], objectives: [null, null, null, null, [[[201], 203, "Thugs slain"]]] }),
    21: quest("Credit from cmangos", { objectives: [null, null, null, null, [[[201], 203, "Thugs slain"]]] }),
    22: quest("Assumed drops", { objectivesText: ["Bring 2 Odd Trinkets."], objectives: [null, null, [[504, null, 0]]] }),
    24: quest("Escort", { triggerEnd: ["Escort the prospector", { 12: [[70, 70], [70.2, 70]] }] }),
    25: quest("Lost escort", { triggerEnd: ["Escort nobody", { 999: [[10, 10]] }] }),
    23: quest("Singular", { objectivesText: ["Bring the Crate Goods to Marshal Dughan."], objectives: [null, null, [[502, null, 0]]] }),
    92432: quest("An Alarming Request", { requiredLevel: 30, questLevel: 33 }),
  };
  const questXp: Record<number, [number, number]> = {};
  for (const id of Object.keys(quests)) questXp[Number(id)] = [5, 100];
  return snapshot({
    quests,
    questXp,
    npcs: {
      100: npc({ 12: [[48, 42]] }),
      101: npc({ 999: [[50, 50]] }),
      102: npc({ 12: [[49, 42]] }, { friendlyToFaction: "H" }),
      103: npc({ 209: [[-1, -1]] }, { rank: 1, minLevel: 20, maxLevel: 20 }),
      104: npc({ 209: [[-1, -1]] }),
      105: npc({ 2717: [[-1, -1]] }, { npcFlags: 0 }),
      106: npc({ 209: [[-1, -1]] }, { npcFlags: 0 }),
      110: npc({ 1: [[30, 70]] }),
      111: npc({ 141: [[58, 44]] }),
      112: npc({ 16593: [[47, 22]] }),
      200: npc({ 12: [[40, 50], [40.5, 50], [41, 50.5], [80, 80]] }, { name: "Kobold Vermin", minLevel: 6, maxLevel: 7, npcFlags: 0 }),
      201: npc({ 12: [[60, 50]] }, { name: "Defias Thug", minLevel: 8, maxLevel: 8, npcFlags: 0 }),
      203: npc({}, { name: "Thug Kill Credit", npcFlags: 0 }),
      300: npc({ 12: [[NODE_PERCENT.x, NODE_PERCENT.y + flightMasterYards / YARDS_PER_Y_PERCENT]] }, { npcFlags: 8 }),
      400: npc({ 12: [[44, 66]] }, { npcFlags: 128 }),
    },
    objects: { 600: { name: "Crate", spawns: { 40: [[50, 50], [50.2, 50.2]] } } },
    items: {
      500: { name: "Ragged Pelt", class: 12, npcDrops: [200], objectDrops: [] },
      501: { name: "Wolf Fang", class: 12, npcDrops: [200], objectDrops: [] },
      502: { name: "Crate Goods", class: 12, npcDrops: [], objectDrops: [600] },
      503: { name: "Mixed Pelt", class: 12, npcDrops: [106, 200], objectDrops: [] },
      504: { name: "Odd Trinket", class: 12, npcDrops: [200], objectDrops: [] },
    },
    dropRates: { 500: { 200: 0 }, 501: { 200: 35 }, 503: { 106: 50, 200: 20 } },
    areaIdToUiMapId: { 1: 1426, 12: 1429, 40: 1436, 141: 1438, 209: 310, 16593: 2521 },
    dungeons: {
      209: { name: "Shadowfang Keep", altAreaIds: [], parentZone: 40, entrances: [{ areaId: 40, x: 60, y: 60 }] },
      2717: { name: "Molten Core", altAreaIds: [], parentZone: 40, entrances: [{ areaId: 40, x: 61, y: 61 }] },
      3277: { name: "Warsong Gulch", altAreaIds: [], parentZone: 40, entrances: [{ areaId: 40, x: 62, y: 62 }] },
      5000: { name: "Nowhere Keep", altAreaIds: [], parentZone: 40, entrances: [{ areaId: 40, x: 63, y: 63 }] },
    },
    npcFlagValues: { innkeeper: 128, flightMaster: 8, auctioneer: 4096, banker: 256 },
    raceMaskById: RACES,
  });
}

function taxi(): TravelData {
  return travel({ taxiNodes: [{ id: 2, name: "Stormwind", pos: zonePercentToWorld(ELWYNN, NODE_PERCENT.x, NODE_PERCENT.y), faction: "A" }] });
}

describe("buildWorld", () => {
  const w = buildWorld(fixture(), zones(), "A", taxi(), INSTANCES, COUNTS, NO_LOOT);

  it("turns a kill objective into one kill task on the biggest cluster", () => {
    const q = w.quests.get(1)!;
    expect(q.tasks).toHaveLength(1);
    expect(q.tasks[0]).toMatchObject({ kind: "kill", objectiveIndex: 1, count: 8, mobLevel: 7, elite: false, dropChance: 1 });
    expect(q.tasks[0].cluster.loop).toHaveLength(3);
    expect(q.tasks[0].cluster.loop.every((p) => p.npcId === 200 && p.uiMapId === 1429)).toBe(true);
    expect(q.accept).toMatchObject({ uiMapId: 1429, x: 48, y: 42, npcId: 100, objectId: null });
    expect(q.accept.pos).toEqual(zonePercentToWorld(ELWYNN, 48, 42));
  });

  it("turns drops into collect tasks and object sources into use tasks", () => {
    expect(w.quests.get(8)!.tasks[0]).toMatchObject({ kind: "collect", count: 4, dropChance: 0.35, mobLevel: 7 });
    const crates = w.quests.get(9)!.tasks;
    expect(crates.map((t) => [t.kind, t.count, t.cluster.loop.length])).toEqual([["use", 2, 2], ["use", 3, 2]]);
    expect(crates[0].cluster.center.objectId).toBe(600);
  });

  it("takes counts from the objective text first and falls back to cmangos", () => {
    expect(w.quests.get(1)!.tasks[0].count).toBe(8);
    expect(w.quests.get(8)!.tasks[0].count).toBe(4);
    expect(w.quests.get(9)!.tasks.map((t) => t.count)).toEqual([2, 3]);
    expect(w.quests.get(20)!.tasks[0]).toMatchObject({ kind: "kill", count: 3 });
    expect(w.quests.get(20)!.tasks[0].cluster.center.npcId).toBe(201);
    expect(w.quests.get(21)!.tasks[0].count).toBe(5);
    expect(w.quests.get(23)!.tasks[0]).toMatchObject({ kind: "use", count: 1 });
    expect(w.countStats).toEqual({
      fromText: 6, fromTextSingular: 1, fromCmangos: 3, bothSources: 1, disagreements: 1, noCount: 1, assumedDropRate: 1,
    });
  });

  it("marks collect tasks whose drop rate is unknown and keeps a zero rate excluded", () => {
    expect(w.quests.get(22)!.tasks[0]).toMatchObject({ kind: "collect", count: 2, assumedDropChance: true, mobLevel: 7 });
    expect(w.quests.get(22)!.tasks[0].cluster.center.npcId).toBe(200);
    expect(w.quests.get(8)!.tasks[0].assumedDropChance).toBe(false);
    expect(w.quests.has(2)).toBe(false);
  });

  it("excludes a quest whose objective has no count anywhere", () => {
    expect(w.quests.has(19)).toBe(false);
    expect(w.excluded.get("noCount")).toBe(1);
  });

  it("turns an escort or explore objective into an event task at its end point", () => {
    expect(w.quests.get(24)!.tasks).toHaveLength(1);
    expect(w.quests.get(24)!.tasks[0]).toMatchObject({ kind: "event", objectiveIndex: 1, count: 1, mobLevel: 0, elite: false });
    expect(w.quests.get(24)!.tasks[0].cluster.center).toMatchObject({ uiMapId: 1429, npcId: null, objectId: null });
    expect(w.quests.has(25)).toBe(false);
  });

  it("counts each exclusion with its reason", () => {
    expect(w.quests.has(2)).toBe(false);
    expect(w.excluded.get("noDropRate")).toBe(1);
    expect(w.quests.has(3)).toBe(false);
    expect(w.excluded.get("noPosition")).toBe(2);
    expect(w.quests.has(4)).toBe(false);
    expect(w.excluded.get("class")).toBe(1);
    expect(w.quests.has(7)).toBe(false);
    expect(w.excluded.get("wrongFaction")).toBe(1);
  });

  it("excludes quests that no start can reach, on foot or by any transport", () => {
    const elwynn = (dx: number, dy: number) => zonePercentToWorld(ELWYNN, NODE_PERCENT.x + dx, NODE_PERCENT.y + dy);
    const westfall = (dx: number, dy: number) => zonePercentToWorld(WESTFALL, 50 + dx, 50 + dy);
    const walkPlaces = [elwynn(0, 0), elwynn(1, 0), elwynn(0, 1), westfall(0, 0), westfall(1, 0), westfall(0, 1)];
    const walks = [0, 1, 50, 50, 0, 2, 50, 50, 1, 2, 50, 50, 3, 4, 50, 50, 3, 5, 50, 50, 4, 5, 50, 50];
    const islands = buildWorld(fixture(), zones(), "A", { ...taxi(), walkPlaces, walks }, INSTANCES, COUNTS, NO_LOOT);
    expect(islands.quests.has(1)).toBe(true);
    expect(islands.quests.has(9)).toBe(false);
    expect(islands.quests.has(23)).toBe(false);
    expect(islands.quests.has(5)).toBe(false);
    expect(islands.dungeons.map((d) => d.areaId)).not.toContain(209);
    expect(islands.excluded.get("unreachable")).toBeGreaterThanOrEqual(3);
    expect(w.excluded.get("unreachable")).toBeUndefined();
  });

  it("marks dungeon quests, return visits and access chains", () => {
    expect(w.quests.get(5)).toMatchObject({ dungeonAreaId: 209, returnVisit: false, tasks: [] });
    expect(w.quests.get(6)).toMatchObject({ dungeonAreaId: 209, returnVisit: true });
    expect(w.quests.get(1)).toMatchObject({ dungeonAreaId: null, accessChain: false });
    expect(w.quests.get(92432)!.accessChain).toBe(true);
    expect(w.dungeons).toEqual([
      { areaId: 209, name: "Shadowfang Keep", entrance: expect.objectContaining({ uiMapId: 1436, x: 60, y: 60 }), questIds: [5, 6, 13] },
    ]);
  });

  it("joins AreaTable to Map, falling back to Map.AreaTableID for outdoor-continent rows", () => {
    expect(INSTANCES).toEqual(new Map([[209, 1], [2717, 2], [3277, 3], [1583, 1]]));
  });

  it("keeps party instances and excludes raid and battleground quests", () => {
    expect(w.quests.has(10)).toBe(false);
    expect(w.quests.has(11)).toBe(false);
    expect(w.excluded.get("raidOrBattleground")).toBe(3);
    expect(w.quests.has(14)).toBe(false);
    expect(w.dungeons.map((d) => d.areaId)).toEqual([209]);
  });

  it("throws for an unresolved instance that holds a candidate quest", () => {
    const s = fixture();
    expect(() => buildWorld(s, zones(), "A", taxi(), INSTANCES, COUNTS, NO_LOOT)).not.toThrow();
    s.quests[12] = quest("Into Nowhere", { zoneOrSort: 5000 });
    s.questXp[12] = [5, 100];
    expect(() => buildWorld(s, zones(), "A", taxi(), INSTANCES, COUNTS, NO_LOOT)).toThrow("world: dungeon 5000 (Nowhere Keep) has no instance type");
  });

  it("places sentinel in-dungeon starters at the entrance and marks the quest as a dungeon quest", () => {
    expect(w.quests.get(13)).toMatchObject({
      dungeonAreaId: 209,
      accept: { uiMapId: 1436, x: 60, y: 60, npcId: 104, objectId: null },
      turnin: { uiMapId: 1436, x: 60, y: 60, npcId: 104 },
    });
  });

  it("keeps an outdoor quest outdoors when only one drop source is inside a dungeon", () => {
    expect(w.quests.get(15)).toMatchObject({ dungeonAreaId: null });
    expect(w.quests.get(15)!.tasks[0]).toMatchObject({ kind: "collect", dropChance: 0.2 });
  });

  it("refuses a start area that has no zone map", () => {
    const rects = zones();
    rects.delete(2521);
    expect(() => buildWorld(fixture(), rects, "A", taxi(), INSTANCES, COUNTS, NO_LOOT)).toThrow("world: start zone zephras-isle (area 16593) has no zone map");
  });

  it("finds inns, taxi zones, the capital node and the start zones", () => {
    expect(w.faction).toBe("A");
    expect(w.raceMask).toBe(1 + 4 + 8 + 64 + 4294967296);
    expect(w.inns.map((i) => i.place.npcId)).toEqual([400]);
    expect(w.taxiZone).toEqual(new Map([[2, 1429]]));
    expect([...w.taxiPlaces].map(([id, p]) => [id, p.npcId, p.uiMapId])).toEqual([[2, 300, 1429]]);
    expect(w.areaUiMap.get(12)).toBe(1429);
    expect(w.capitalTaxiNode).toBe(2);
    expect(w.conversionOffsetYards).toBeCloseTo(3, 5);
    expect(w.startZones).toEqual([
      { key: "elwynn-forest", faction: "A", raceMask: 1, areaId: 12, start: w.quests.get(1)!.accept },
      { key: "dun-morogh", faction: "A", raceMask: 4 + 64, areaId: 1, start: w.quests.get(16)!.accept },
      { key: "teldrassil", faction: "A", raceMask: 8, areaId: 141, start: w.quests.get(17)!.accept },
      { key: "zephras-isle", faction: "A", raceMask: 4294967296, areaId: 16593, start: w.quests.get(18)!.accept },
    ]);
  });

  it("fails the conversion check when flight masters sit far from their nodes", () => {
    expect(() => buildWorld(fixture(100), zones(), "A", taxi(), INSTANCES, COUNTS, NO_LOOT)).toThrow(
      "world: zone conversion check failed, median offset 100.0 yd",
    );
  });

  it("leaves a node without a flight master within 100 yards unlearnable", () => {
    const at = (yards: number) => zonePercentToWorld(ELWYNN, NODE_PERCENT.x, NODE_PERCENT.y + (3 + yards) / YARDS_PER_Y_PERCENT);
    const nodes = travel({
      taxiNodes: [
        { id: 2, name: "Stormwind", pos: zonePercentToWorld(ELWYNN, NODE_PERCENT.x, NODE_PERCENT.y), faction: "A" },
        { id: 3, name: "Near", pos: at(-1), faction: "A" },
        { id: 9, name: "Far", pos: at(150), faction: "A" },
      ],
    });
    const far = buildWorld(fixture(), zones(), "A", nodes, INSTANCES, COUNTS, NO_LOOT);
    expect([...far.taxiPlaces.keys()]).toEqual([2, 3]);
    expect([...far.taxiZone.keys()]).toEqual([2, 3]);
    expect(far.unlearnableTaxiNodes).toEqual([9]);
    expect(w.unlearnableTaxiNodes).toEqual([]);
  });

  it("refuses a faction without any flight master", () => {
    const s = fixture();
    delete s.npcs[300];
    expect(() => buildWorld(s, zones(), "A", taxi(), INSTANCES, COUNTS, NO_LOOT)).toThrow(/no flight master/);
  });
});

describe("buildWorld with item-started quests", () => {
  const base = fixture();
  const s = snapshot({
    ...base,
    quests: {
      ...base.quests,
      30: quest("Nibbled Book", { requiredLevel: 0, questLevel: 2, startedBy: [[], [], [700]] }),
      31: quest("Rated twice", { startedBy: [null, null, [701]] }),
      32: quest("Unknown rate", { startedBy: [[], [], [702]] }),
      33: quest("Bottle", { startedBy: [[], [], [703]] }),
      34: quest("Deep drop", { startedBy: [[], [], [704]] }),
      35: quest("Elite drop", { startedBy: [[], [], [705]] }),
      36: quest("No starter", { startedBy: [[], [], []] }),
      37: quest("Rare drop", { startedBy: [[], [], [706]] }),
      38: quest("Lone rare", { startedBy: [[], [], [707]] }),
      39: quest("Ranked rare", { startedBy: [[], [], [708]] }),
      40: quest("Claw", { objectivesText: ["Bring the Grizzled Paw."], objectives: [null, null, [[705, null, 0]]] }),
    },
    questXp: { ...base.questXp, 30: [5, 100], 31: [5, 100], 32: [5, 100], 33: [5, 100], 34: [5, 100], 35: [5, 100], 36: [5, 100], 37: [5, 100], 38: [5, 100], 39: [5, 100], 40: [5, 100] },
    npcs: {
      ...base.npcs,
      120: npc({ 12: [[70, 70], [71, 70]] }, { name: "Old Grizzled", rank: 1, minLevel: 9, maxLevel: 9, npcFlags: 0 }),
      121: npc({ 12: [[72, 70], [20, 20]] }, { name: "Lonely Rare", minLevel: 9, maxLevel: 9, npcFlags: 0 }),
      122: npc({ 12: [[73, 70], [74, 70]] }, { name: "Ranked Rare", rank: 4, minLevel: 9, maxLevel: 9, npcFlags: 0 }),
      201: npc({ 12: [[60, 50], [60.5, 50]] }, { name: "Defias Thug", minLevel: 8, maxLevel: 8, npcFlags: 0 }),
    },
    items: {
      ...base.items,
      700: { name: "Nibbled Book", class: 12, npcDrops: [200], objectDrops: [] },
      701: { name: "Rated Note", class: 12, npcDrops: [201], objectDrops: [] },
      702: { name: "Odd Letter", class: 12, npcDrops: [201], objectDrops: [] },
      703: { name: "Bottle Note", class: 12, npcDrops: [], objectDrops: [600] },
      704: { name: "Deep Note", class: 12, npcDrops: [106], objectDrops: [] },
      705: { name: "Grizzled Paw", class: 12, npcDrops: [120], objectDrops: [] },
      706: { name: "Rare Note", class: 12, npcDrops: [200], objectDrops: [] },
      707: { name: "Lonely Fang", class: 12, npcDrops: [121], objectDrops: [] },
      708: { name: "Ranked Fang", class: 12, npcDrops: [122], objectDrops: [] },
    },
    dropRates: { ...base.dropRates, 701: { 201: 50 } },
  });
  const rates = new Map([["700:200", 0.04], ["701:201", 0.1], ["705:120", 1], ["706:200", 0.01], ["707:121", 1], ["708:122", 1]]);
  const loot: CmangosLoot = { dropRate: (itemId, npcId) => rates.get(`${itemId}:${npcId}`) ?? null };
  const w = buildWorld(s, zones(), "A", taxi(), INSTANCES, COUNTS, loot);

  it("accepts at the dropping mob with the cmangos rate", () => {
    const q = w.quests.get(30)!;
    expect(q.starter).toMatchObject({ kind: "collect", count: 1, dropChance: 0.04, assumedDropChance: false });
    expect(q.accept).toBe(q.starter!.cluster.center);
    expect(q.accept.npcId).toBe(200);
  });

  it("prefers the QuestieDB rate over cmangos", () => {
    expect(w.quests.get(31)!.starter).toMatchObject({ dropChance: 0.5 });
  });

  it("assumes the scenario rate when no source knows it", () => {
    expect(w.quests.get(32)!.starter).toMatchObject({ kind: "collect", assumedDropChance: true });
  });

  it("uses an object that holds the starter", () => {
    expect(w.quests.get(33)!.starter).toMatchObject({ kind: "use", count: 1 });
    expect(w.quests.get(33)!.accept.objectId).toBe(600);
  });

  it("excludes starters only found inside instances and quests without any starter", () => {
    expect(w.quests.has(34)).toBe(false);
    expect(w.quests.has(36)).toBe(false);
    expect(w.excluded.get("noPosition")).toBe(3);
    expect(w.excluded.get("noStarter")).toBe(1);
  });

  it("leaves starters that need more kills than the cap, or drop from a rare or a lone spawn", () => {
    expect(killsForItems(1, 0.04, COLLECT_QUANTILE)).toBeLessThanOrEqual(BUILDER.maxStarterKills.value);
    expect(killsForItems(1, 0.01, COLLECT_QUANTILE)).toBeGreaterThan(BUILDER.maxStarterKills.value);
    expect(w.quests.has(30)).toBe(true);
    for (const id of [37, 38, 39]) expect(w.quests.has(id)).toBe(false);
    expect(w.excluded.get("rareStarter")).toBe(3);
  });

  it("marks the quest elite when the dropping mob is", () => {
    expect(w.quests.get(35)!.info.isElite).toBe(true);
    expect(w.quests.get(30)!.info.isElite).toBe(false);
  });

  it("marks the quest elite when an objective item drops from an elite", () => {
    expect(w.quests.get(40)!.tasks[0]).toMatchObject({ kind: "collect", elite: true });
    expect(w.quests.get(40)!.info.isElite).toBe(true);
  });

  it("keeps NPC-started quests without a starter task and never starts a zone on a looted item", () => {
    expect(w.quests.get(1)!.starter).toBeNull();
    expect(w.startZones.find((z) => z.key === "elwynn-forest")!.start).toBe(w.quests.get(1)!.accept);
  });
});
