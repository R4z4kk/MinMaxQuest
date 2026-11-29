import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../src/core/l10n";
import { GROUP_FINDER, type GroupFinderData } from "../src/data/generated/groupFinder";
import type { QuestInfo } from "../src/data/questRepository";
import { dungeonProgress, groupLines, hereLines, type GroupInputs, type GroupLine, type GroupSection } from "../src/ui/groupModel";

const DEADMINES = 1581;
const MONASTERY = 796;
const WESTFALL = 40;
const NOWHERE = 9999;

const DATA: GroupFinderData = {
  source: { wagoBuild: "test", verifiedOn: "2026-11-29", expiresOn: "2026-12-27" },
  dungeonCategory: 2,
  zoneCategory: 116,
  dungeons: { [DEADMINES]: [799], [MONASTERY]: [805, 827, 828, 829] },
  zones: { [WESTFALL]: 854 },
  instances: { 36: [DEADMINES], 189: [MONASTERY] },
};

const QUESTS: Record<number, Partial<QuestInfo>> = {
  1: { name: "Red Silk Bandanas", zoneAreaId: DEADMINES, isElite: true },
  2: { name: "Oh Brother", zoneAreaId: DEADMINES, isElite: false },
  3: { name: "In the Name of the Light", zoneAreaId: MONASTERY, isElite: false },
  4: { name: "The Defias Brotherhood", zoneAreaId: WESTFALL, isElite: true },
  5: { name: "Plain", zoneAreaId: WESTFALL, isElite: false },
  6: { name: "Tagged", zoneAreaId: NOWHERE, isElite: false },
  7: { name: "Zoneless", zoneAreaId: null, isElite: true },
};
const ZONES: Record<number, string> = { [DEADMINES]: "The Deadmines", [MONASTERY]: "Scarlet Monastery", [WESTFALL]: "Westfall", [NOWHERE]: "Nowhere" };

function inputs(overrides: Partial<GroupInputs> = {}): GroupInputs {
  return {
    inLog: new Set([7, 6, 5, 4, 3, 2, 1]),
    complete: (id) => id === 2,
    getQuest: (id) => (QUESTS[id] == null ? null : ({ id, ...QUESTS[id] } as QuestInfo)),
    tagged: (id) => id === 6,
    questTitle: (id) => (id === 1 ? "Bandanas (client)" : null),
    zoneName: (areaId) => ZONES[areaId] ?? null,
    open: new Set<GroupSection>(["dungeons", "elites"]),
    here: null,
    objectives: () => [],
    ...overrides,
  };
}

function describeLine(line: GroupLine): string {
  if (line.kind === "section") return `section ${line.section} ${line.count}${line.open ? "" : " closed"}`;
  if (line.kind === "objective") return `objective ${line.objective.text}${line.objective.done ? " done" : ""}`;
  if (line.kind === "dungeon") return `dungeon${line.here ? " here" : ""} ${line.name} ${line.search.category}:${line.search.activities.join(",")} "${line.search.message}"`;
  const search = line.search == null ? "" : ` ${line.search.category}:${line.search.activities.join(",")} "${line.search.message}"`;
  return `quest ${line.quest.name}${line.quest.complete ? " done" : ""}${search}`;
}

afterEach(() => setLocale("enUS"));

describe("groupLines", () => {
  it("groups dungeon quests under their dungeon and lists group quests with their zone activity", () => {
    setLocale("enUS");
    expect(groupLines(DATA, inputs()).map(describeLine)).toEqual([
      "section dungeons 2",
      'dungeon Scarlet Monastery 2:805,827,828,829 "LFG Scarlet Monastery: In the Name of the Light"',
      "quest In the Name of the Light",
      'dungeon The Deadmines 2:799 "LFG The Deadmines: Bandanas (client), Oh Brother"',
      "quest Bandanas (client)",
      "quest Oh Brother done",
      "section elites 3",
      'quest The Defias Brotherhood 116:854 "LFG The Defias Brotherhood (Westfall)"',
      'quest Tagged 116: "LFG Tagged (Nowhere)"',
      'quest Zoneless 116: "LFG Zoneless"',
    ]);
  });

  it("keeps the counts of closed sections and leaves their rows out", () => {
    expect(groupLines(DATA, inputs({ open: new Set<GroupSection>() })).map(describeLine)).toEqual([
      "section dungeons 2 closed",
      "section elites 3 closed",
    ]);
  });

  it("writes the French message", () => {
    setLocale("frFR");
    const line = groupLines(DATA, inputs({ inLog: new Set([4]) }))[2];
    expect(line.kind === "quest" ? line.search?.message : null).toBe("Cherche groupe The Defias Brotherhood (Westfall)");
  });

  it("cuts a long message to 255 characters", () => {
    const many = new Set<number>();
    const quests: Record<number, QuestInfo> = {};
    for (let id = 1; id <= 40; id++) {
      many.add(id);
      quests[id] = { id, name: `Quest number ${id}`, zoneAreaId: DEADMINES, isElite: false } as QuestInfo;
    }
    const line = groupLines(DATA, inputs({ inLog: many, getQuest: (id) => quests[id] ?? null, questTitle: () => null }))[1];
    expect(line.kind === "dungeon" ? line.search.message.length : 0).toBe(255);
  });

  it("puts the dungeon the player is in first, with its quest objectives", () => {
    const objectives = (id: number) => (id === 1 ? [{ text: "Red Silk Bandana: 3/10", done: false }, { text: "Defias slain: 5/5", done: true }] : []);
    const lines = groupLines(DATA, inputs({ inLog: new Set([1, 3]), here: new Set([DEADMINES]), objectives }));
    expect(lines.map(describeLine)).toEqual([
      "section dungeons 2",
      'dungeon here The Deadmines 2:799 "LFG The Deadmines: Bandanas (client)"',
      "quest Bandanas (client)",
      "objective Red Silk Bandana: 3/10",
      "objective Defias slain: 5/5 done",
      'dungeon Scarlet Monastery 2:805,827,828,829 "LFG Scarlet Monastery: In the Name of the Light"',
      "quest In the Name of the Light",
      "section elites 0",
    ]);
    expect(hereLines(lines)).toEqual([
      "|cffffd100Bandanas (client)|r",
      "|cffd9d9d9  - Red Silk Bandana: 3/10|r",
      "|cff7fbf7f  - Defias slain: 5/5|r",
    ]);
  });

  it("counts the quests of the dungeon the player is in", () => {
    expect(dungeonProgress(inputs({ here: new Set([DEADMINES]) }))).toEqual({ done: 1, total: 2 });
    expect(dungeonProgress(inputs())).toEqual({ done: 0, total: 0 });
  });

  it("knows the Deadmines and Westfall in the generated data", () => {
    expect(GROUP_FINDER.instances[36]).toContain(DEADMINES);
    expect(GROUP_FINDER.dungeons[DEADMINES]).toEqual([799]);
    expect(GROUP_FINDER.dungeons[MONASTERY]).toEqual([805, 827, 828, 829]);
    expect(GROUP_FINDER.zones[WESTFALL]).toBe(854);
  });
});
