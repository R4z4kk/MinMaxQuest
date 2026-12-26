import { expect, it } from "vitest";
import { entryBlock } from "../src/access/blocks";
import { entriesFor, entryQuests, visibleSteps } from "../src/access/chains";
import { SETTINGS } from "../src/ui/settings";
import { loggedIn, QUEST_MODE } from "./helpers/fakeGame";

const UI_FAKES = `
quests[100].zoneOrSort = 12
quests[101].zoneOrSort = 12
UISpecialFrames = {}
Enum = { UIMapType = { Continent = 2 } }
mapInfo = {
  [1429] = { name = "Elwynn Forest", mapType = 3, parentMapID = 1415 },
  [1415] = { name = "Eastern Kingdoms", mapType = 2, parentMapID = 947 },
}
C_Map.GetAreaInfo = function(id) if id == 12 then return "Elwynn Forest" end end
C_Map.GetBestMapForUnit = function() return 1429 end
C_Map.GetMapInfo = function(id) return mapInfo[id] end
GetBuildInfo = function() return "1.60.1", "71427", "Nov 1 2026", 16001 end
date = function() return "2026-11-27" end
`;

async function ui(setup = "", questMode = true) {
  const s = await loggedIn(UI_FAKES + setup, questMode);
  const click = (name: string) => s.run(`scripts["${name}.OnClick"](nil, "LeftButton")`);
  const texts = async () => (await s.calls()).filter((c) => c.startsWith("font|SetText|")).map((c) => c.slice(13));
  const last = async (prefix: string) => (await s.calls()).filter((c) => c.startsWith(prefix)).pop();
  const visibilityOf = async (name: string) =>
    (await s.calls()).filter((c) => c === `${name}|Show` || c === `${name}|Hide`).pop();
  const visibility = () => visibilityOf("MinMaxQuestWindow");
  return { ...s, click, texts, last, visibility, visibilityOf };
}

it("toggles the window with /mmq and opens the Quest tab by default", async () => {
  const s = await ui();
  try {
    await s.cmd("");
    expect(await s.visibility()).toBe("MinMaxQuestWindow|Show");
    expect(await s.calls()).toContain("MinMaxQuestWindow|SetSize|320|480");
    const texts = await s.texts();
    expect(texts).toContain("MinMaxQuest");
    expect(texts.slice(texts.indexOf("MinMaxQuest"), texts.indexOf("MinMaxQuest") + 4)).toEqual([
      "MinMaxQuest", "Quest", "Completion", "Access",
    ]);
    expect(texts).toContain("Routes not installed - use Completion meanwhile");
    await s.cmd("");
    expect(await s.visibility()).toBe("MinMaxQuestWindow|Hide");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("sizes the window 320 x 480 on every tab", async () => {
  for (const locale of ["enUS", "frFR"]) {
    const s = await ui(`GetLocale = function() return "${locale}" end`);
    try {
      await s.cmd("");
      for (const tab of ["completion", "access", "quest"]) {
        await s.click(`MinMaxQuestTab${tab}`);
        expect(await s.last("MinMaxQuestWindow|SetSize")).toBe("MinMaxQuestWindow|SetSize|320|480");
      }
    } finally {
      s.close();
    }
  }
});

it("titles the window in Friz Quadrata", async () => {
  for (const locale of ["enUS", "frFR"]) {
    const s = await ui(`GetLocale = function() return "${locale}" end`);
    try {
      await s.cmd("");
      expect(await s.calls()).toContain("font|SetFont|Fonts\\FRIZQT__.TTF|16|");
      expect(await s.texts()).toContain("MinMaxQuest");
    } finally {
      s.close();
    }
  }
});

it("switches the three tabs and saves the tab", async () => {
  const s = await ui();
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    expect(await s.last("MinMaxQuestWindow|SetSize")).toBe("MinMaxQuestWindow|SetSize|320|480");
    expect(await s.run("return MinMaxQuestCharDB.tab")).toBe("completion");
    const texts = await s.texts();
    expect(texts).toContain("Elwynn Forest");
    expect(texts).toContain("0 / 3");
    expect(texts).toContain("Test Quest");
    expect(texts).toContain("To pick up");
    await s.run(`scripts["MinMaxQuestCompletionFooter.OnEnter"]()`);
    const tip = (await s.calls()).filter((c) => /^GameTooltip\|(SetText|AddLine)/.test(c)).map((c) => c.split("|")[2]);
    expect(tip).toEqual(["Elwynn Forest", "0 / 3 quests · 0%", "Eastern Kingdoms · 0 / 3", "Total · 0 / 3"]);
    await s.click("MinMaxQuestTabaccess");
    expect(await s.last("MinMaxQuestWindow|SetSize")).toBe("MinMaxQuestWindow|SetSize|320|480");
    expect((await s.texts()).some((line) => line.startsWith("0 / "))).toBe(true);
    await s.click("MinMaxQuestTabquest");
    expect(await s.last("MinMaxQuestWindow|SetSize")).toBe("MinMaxQuestWindow|SetSize|320|480");
    expect(await s.run("return MinMaxQuestCharDB.tab")).toBe("quest");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("opens the skip dialog for a quest with follow-ups and skips on confirm", async () => {
  const s = await ui("quests[100].nextQuestInChain = 101");
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    await s.click("MinMaxQuestCompletionSkip");
    const texts = await s.texts();
    expect(texts).toContain("Skip this step?");
    expect(texts).toContain("· Second (level 10)");
    expect(await s.run("return #MinMaxQuestCharDB.skippedQuests")).toBe(0);
    expect(await s.run("return UISpecialFrames[1]")).toBe("MinMaxQuestSkipDialog");
    await s.click("MinMaxQuestSkipDialogConfirm");
    expect(await s.run("return MinMaxQuestCharDB.skippedQuests[1]")).toBe(100);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("paints the zone picker and skip dialog with the panel colors", async () => {
  const s = await ui("quests[100].nextQuestInChain = 101");
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    const before = (await s.calls()).length;
    await s.click("MinMaxQuestCompletionSkip");
    const opened = (await s.calls()).slice(before);
    expect(opened).toContain("font|SetFont|Fonts\\FRIZQT__.TTF|13|");
    expect(opened.some((c) => c.startsWith("font|SetTextColor|0.9450980"))).toBe(true);
    expect(opened.some((c) => c.startsWith("font|SetTextColor|0.8666666"))).toBe(true);
    expect(await s.run("return #MinMaxQuestCharDB.skippedQuests")).toBe(0);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("shows the build banner after a build override", async () => {
  const s = await ui();
  try {
    await s.cmd("debug build 1");
    await s.cmd("");
    expect(await s.texts()).toContain("Data built for build 1.60.1.71427");
  } finally {
    s.close();
  }
});

it("shows a notice instead of the tabs when QuestieDB is unusable", async () => {
  const s = await ui(`LibQuestieDB = { RequireContract = function() return false, "old" end }; ticker = function() end`);
  try {
    await s.printed();
    await s.cmd("");
    expect(await s.texts()).toContain("QuestieDB is required");
    await s.click("MinMaxQuestTabcompletion");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("switches Completion modes with sub-tabs, picks a zone, filters and unpins from the window", async () => {
  const s = await ui();
  const completion = () => s.run("local c = MinMaxQuestCharDB.completion; return { c.mode, c.zoneAreaId or 0, c.showTrivial }");
  const lit = async () => {
    const out: string[] = [];
    for (const mode of ["proximity", "zone", "log"]) {
      const on = await s.run(
        `for _, r in ipairs(layout) do if r.name == "texture" and r.parent == "MinMaxQuestCompletionTab${mode}" then return r.shown end end`,
      );
      if (on === true) out.push(mode);
    }
    return out;
  };
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    expect(await lit()).toEqual(["proximity"]);
    await s.click("MinMaxQuestCompletionTabzone");
    expect(await completion()).toEqual(["zone", 12, true]);
    expect(await lit()).toEqual(["zone"]);
    await s.click("MinMaxQuestCompletionTablog");
    expect(await completion()).toEqual(["log", 12, true]);
    expect(await lit()).toEqual(["log"]);
    expect(await s.texts()).toContain("0 / 20");
    await s.click("MinMaxQuestCompletionTabproximity");
    expect(await completion()).toEqual(["proximity", 12, true]);
    expect(await lit()).toEqual(["proximity"]);
    await s.click("MinMaxQuestGear");
    await s.click("MinMaxQuestShowGrey");
    await s.click("MinMaxQuestGear");
    expect(await completion()).toEqual(["proximity", 12, false]);
    await s.run("MinMaxQuestCharDB.completion.zoneAreaId = nil");
    await s.click("MinMaxQuestCompletionTabzone");
    await s.click("MinMaxQuestCompletionZone");
    expect(await s.texts()).toContain("Elwynn Forest");
    await s.click("MinMaxQuestZonePickerRow1");
    expect(await completion()).toEqual(["zone", 12, false]);
    await s.cmd("pin 101");
    await s.click("MinMaxQuestCompletionUnpin");
    expect(await s.run("return MinMaxQuestCharDB.pinnedQuestId == nil")).toBe(true);
    expect(await s.printed()).toBe("MinMaxQuest: pinned: [101] Second");
  } finally {
    s.close();
  }
});

const KILL_IN_LOG = "quests[100].objectives = { { { 500 } } }; logQuests = { 100 }; objectives[100] = { { finished = false, numFulfilled = 3, numRequired = 10 } }";

it("shows the current step card in every mode and the log count in the Log footer", async () => {
  const s = await ui(KILL_IN_LOG);
  const shown = async (name: string) => (await s.visibilityOf(name)) === `${name}|Show`;
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    for (const mode of ["proximity", "zone", "log"]) {
      await s.clearCalls();
      await s.click(`MinMaxQuestCompletionTab${mode}`);
      const texts = await s.texts();
      const at = texts.indexOf("Test Quest 3/10");
      expect([mode, texts[at - 1], texts[at + 1]]).toEqual([mode, "Test Quest", "<1 min"]);
      expect(await shown("MinMaxQuestCompletionSkip")).toBe(true);
      expect([mode, texts.includes("1 / 20")]).toEqual([mode, mode === "log"]);
      expect(await shown("MinMaxQuestFilterGrey")).toBe(mode !== "log");
      expect(await shown("MinMaxQuestFilterElite")).toBe(mode !== "log");
    }
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("drops the log max and says so once when the client does not give it", async () => {
  const s = await ui(`${KILL_IN_LOG}; C_QuestLog.GetMaxNumQuestsCanAccept = nil`);
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    await s.click("MinMaxQuestCompletionTablog");
    await s.click("MinMaxQuestCompletionTabproximity");
    await s.click("MinMaxQuestCompletionTablog");
    expect((await s.texts()).filter((line) => line === "1")).not.toHaveLength(0);
    expect(await s.printed()).toBe("MinMaxQuest: C_QuestLog.GetMaxNumQuestsCanAccept unavailable: quest log max hidden");
  } finally {
    s.close();
  }
});

it("shows the zone picker button only in Zone mode and has no mode cycle button", async () => {
  const s = await ui();
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    expect(await s.visibilityOf("MinMaxQuestCompletionZone")).toBe("MinMaxQuestCompletionZone|Hide");
    expect(await s.run("return scripts['MinMaxQuestCompletionMode.OnClick'] == nil")).toBe(true);
    await s.click("MinMaxQuestCompletionTabzone");
    expect(await s.visibilityOf("MinMaxQuestCompletionZone")).toBe("MinMaxQuestCompletionZone|Show");
    await s.click("MinMaxQuestCompletionTablog");
    expect(await s.visibilityOf("MinMaxQuestCompletionZone")).toBe("MinMaxQuestCompletionZone|Hide");
    await s.click("MinMaxQuestCompletionTabproximity");
    expect(await s.visibilityOf("MinMaxQuestCompletionZone")).toBe("MinMaxQuestCompletionZone|Hide");
  } finally {
    s.close();
  }
});

it("labels the Completion sub-tabs in both locales", async () => {
  for (const [locale, labels] of [["enUS", ["Proximity", "Zone", "Log"]], ["frFR", ["Proximité", "Zone", "Journal"]]] as const) {
    const s = await ui(`MinMaxQuestDB = { locale = "${locale}" }`);
    try {
      await s.cmd("");
      await s.click("MinMaxQuestTabcompletion");
      const texts = await s.texts();
      for (const label of labels) expect(texts).toContain(label);
      const calls = await s.calls();
      for (const mode of ["proximity", "zone", "log"]) expect(calls.some((c) => c.startsWith(`MinMaxQuestCompletionTab${mode}|SetSize|100`) && c.endsWith("|22"))).toBe(true);
    } finally {
      s.close();
    }
  }
});

const ALLIANCE_RAIDS = entriesFor("A").filter((entry) => entry.group === "raid");
const BLOCKED_AT = ALLIANCE_RAIDS.findIndex((entry) => entryBlock(entry.id) != null);
const ROW_POOL = 20;
// A selectable raid whose expanded block fits the row pool.
const RAID_AT = ALLIANCE_RAIDS.findIndex((entry) => entryBlock(entry.id) == null && visibleSteps(entry, 1).length < ROW_POOL - 4);
const RAID = ALLIANCE_RAIDS[RAID_AT];
const RAID_ROW = `MinMaxQuestAccessRow${2 + RAID_AT}`;
const RAID_ITEM = visibleSteps(RAID, 1).find((step) => step.kind === "item")?.ref ?? 0;
const RAID_QUEST = visibleSteps(RAID, 1).find((step) => step.kind === "quest" || step.kind === "pickUp")?.ref ?? 0;

async function accessTab(setup = "", questMode = true) {
  const s = await ui(setup, questMode);
  await s.cmd("");
  await s.click("MinMaxQuestTabaccess");
  return s;
}

it("renders Access groups as section headers with done / total for an Alliance character and no Horde-only entry", async () => {
  const s = await accessTab();
  try {
    const all = await s.texts();
    const headers = all.flatMap((line, i) => {
      const match = /^0 \/ (\d+)/.exec(line);
      return match == null ? [] : [{ label: all[i - 1], total: Number(match[1]) }];
    });
    const total = (group: string) => entriesFor("A").filter((entry) => entry.group === group).length;
    expect(headers.map((header) => header.label)).toEqual(["Raids", "Keys", "Misc"]);
    expect(headers.map((header) => header.total)).toEqual([total("raid"), total("key"), total("misc")]);
    expect(await s.texts()).not.toContain(RAID.name.enUS);
    await s.click("MinMaxQuestAccessRow1");
    const texts = await s.texts();
    expect(texts).toContain(RAID.name.enUS);
    const allianceNames = new Set(entriesFor("A").map((entry) => entry.name.enUS));
    for (const entry of entriesFor("H")) if (!allianceNames.has(entry.name.enUS)) expect(texts).not.toContain(entry.name.enUS);
    expect(await s.last("MinMaxQuestWindow|SetSize")).toBe("MinMaxQuestWindow|SetSize|320|480");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("expands an access entry with its step states and collapses it again", async () => {
  const s = await accessTab(`C_QuestLog.GetTitleForQuestID = function(id) return "Client " .. id end`);
  try {
    await s.click("MinMaxQuestAccessRow1");
    await s.clearCalls();
    await s.click(RAID_ROW);
    expect(await s.run("return MinMaxQuestCharDB.expandedChain")).toBe(RAID.id);
    const texts = await s.texts();
    expect(texts.some((line) => /Reach level \d+$/.test(line))).toBe(true);
    expect(texts.some((line) => line.endsWith(`Client ${RAID_QUEST}`))).toBe(true);
    expect(texts.filter((line) => line.startsWith("» "))).toHaveLength(1);
    expect(texts.some((line) => /^0\/\d+ steps$/.test(line))).toBe(true);
    await s.click(RAID_ROW);
    expect(await s.run("return MinMaxQuestCharDB.expandedChain == nil")).toBe(true);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("keeps a blocked Access entry unselectable and explains why in a tooltip", async () => {
  const s = await accessTab();
  const row = `MinMaxQuestAccessRow${2 + BLOCKED_AT}`;
  try {
    await s.click("MinMaxQuestAccessRow1");
    expect(await s.texts()).toContain(ALLIANCE_RAIDS[BLOCKED_AT].name.enUS);
    await s.click(row);
    expect(await s.run("return MinMaxQuestCharDB.expandedChain == nil")).toBe(true);
    expect(await pinned(s)).toBeNull();
    await s.clearCalls();
    await s.run(`scripts["${row}.OnEnter"]()`);
    expect((await s.calls()).some((call) => call.startsWith("GameTooltip|AddLine|Molten Core is not open on WoW: Forever yet."))).toBe(true);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("scrolls the access list without creating frames", async () => {
  const s = await accessTab();
  const created = async () => (await s.run("return created")) as number;
  const last = ALLIANCE_RAIDS[ALLIANCE_RAIDS.length - 1].name.enUS;
  try {
    await s.click("MinMaxQuestAccessRow1");
    await s.click("MinMaxQuestAccessRow3");
    const before = await created();
    await s.clearCalls();
    for (let i = 0; i < 20; i++) await s.run(`scripts["MinMaxQuestAccessList.OnMouseWheel"](nil, -1)`);
    expect(await s.texts()).toContain(last);
    expect(await created()).toBe(before);
    expect(await s.run(`return scripts["MinMaxQuestAccessRow${ROW_POOL + 1}.OnClick"] == nil`)).toBe(true);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("hides Track in route and the footer with quest mode off", async () => {
  const s = await accessTab(QUEST_MODE, false);
  const track = `MinMaxQuestAccessRow${2 + RAID_AT + visibleSteps(RAID, 1).length + 1}Track`;
  try {
    await s.click("MinMaxQuestAccessRow1");
    await s.click(RAID_ROW);
    expect(await s.visibilityOf(track)).toBe(`${track}|Hide`);
    const texts = await s.texts();
    expect(texts.some((line) => line.startsWith("Active mode"))).toBe(false);
  } finally {
    s.close();
  }
});

it("stores a tracked access entry and refreshes the targets", async () => {
  const s = await accessTab(QUEST_MODE);
  const reads = async () => (await s.run("return raceCalls")) as number;
  const track = `MinMaxQuestAccessRow${2 + RAID_AT + visibleSteps(RAID, 1).length + 1}Track`;
  try {
    await s.click("MinMaxQuestAccessRow1");
    await s.click(RAID_ROW);
    expect(await s.visibilityOf(track)).toBe(`${track}|Show`);
    const before = await reads();
    await s.click(track);
    expect(await s.run("return MinMaxQuestCharDB.trackedChains[1]")).toBe(RAID.id);
    expect(await reads()).toBe(before + 1);
    expect(await s.texts()).toContain("1 chain tracked");
    await s.click(track);
    expect(await s.run("return #MinMaxQuestCharDB.trackedChains")).toBe(0);
    expect(await reads()).toBe(before + 2);
  } finally {
    s.close();
  }
});

it("redraws a visible Access tab on the next tick once an item name is received", async () => {
  const s = await accessTab(`itemNames = {}; C_Item.GetItemNameByID = function(id) return itemNames[id] end`);
  const named = async () => (await s.texts()).some((line) => line.startsWith("Ancient Rune"));
  try {
    expect(await s.calls()).toContain("MinMaxQuestEvents|RegisterEvent|GET_ITEM_INFO_RECEIVED");
    await s.click("MinMaxQuestAccessRow1");
    await s.click(RAID_ROW);
    expect((await s.texts()).some((line) => line.startsWith(`#${RAID_ITEM}`))).toBe(true);
    await s.run(`itemNames[${RAID_ITEM}] = 'Ancient Rune'`);
    await s.clearCalls();
    await s.event(`"GET_ITEM_INFO_RECEIVED", ${RAID_ITEM}, true`);
    expect(await named()).toBe(false);
    await s.tick();
    expect(await named()).toBe(true);
    await s.click("MinMaxQuestTabquest");
    await s.run(`itemNames[${RAID_ITEM}] = 'Ancient Rune 2'`);
    await s.clearCalls();
    await s.event(`"GET_ITEM_INFO_RECEIVED", ${RAID_ITEM}, true`);
    await s.tick();
    expect(await named()).toBe(false);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("opens the group of a tracked entry and keeps the others collapsed", async () => {
  const s = await accessTab(`MinMaxQuestCharDB = { trackedChains = { "154" } }`);
  try {
    const texts = await s.texts();
    expect(texts).toContain("Dalaran Sewer Key");
    expect(texts).not.toContain(RAID.name.enUS);
  } finally {
    s.close();
  }
});

it("stores the route settings from the settings panel and opens Completion from the empty state", async () => {
  const s = await ui();
  try {
    await s.cmd("");
    await s.click("MinMaxQuestGear");
    await s.click("MinMaxQuestRouteElites");
    await s.click("MinMaxQuestRouteDungeons");
    await s.click("MinMaxQuestAutoFly");
    await s.click("MinMaxQuestGap2");
    expect(
      await s.run("local d = MinMaxQuestCharDB; return { d.routeElites, d.routeDungeons, d.autoFly, d.minLevelGap }"),
    ).toEqual([true, true, false, 2]);
    await s.click("MinMaxQuestGap0");
    expect(await s.run("return MinMaxQuestCharDB.minLevelGap == nil")).toBe(true);
    await s.click("MinMaxQuestOpenCompletion");
    expect(await s.run("return MinMaxQuestCharDB.tab")).toBe("completion");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("shows the Quest tab in French when French is stored on an English client", async () => {
  const s = await ui(`MinMaxQuestDB = { locale = "frFR" }`);
  try {
    await s.cmd("");
    const texts = await s.texts();
    expect(texts).toContain("Quête");
    expect(texts).not.toContain("Quest");
  } finally {
    s.close();
  }
});

it("stores the language from the settings panel and offers a reload only when it differs", async () => {
  const s = await ui();
  const reloadShown = async () => (await s.visibilityOf("MinMaxQuestReload")) === "MinMaxQuestReload|Show";
  try {
    await s.cmd("");
    await s.click("MinMaxQuestGear");
    await s.click("MinMaxQuestSettingsSectiondisplay");
    expect(await s.run("return MinMaxQuestDB.locale")).toBe("auto");
    expect(await reloadShown()).toBe(false);
    await s.click("MinMaxQuestLanguagefrFR");
    expect(await s.run("return MinMaxQuestDB.locale")).toBe("frFR");
    expect(await reloadShown()).toBe(true);
    await s.click("MinMaxQuestLanguageenUS");
    expect(await s.run("return MinMaxQuestDB.locale")).toBe("enUS");
    expect(await reloadShown()).toBe(false);
    await s.click("MinMaxQuestLanguagefrFR");
    expect(await s.run("return reloads")).toBe(0);
    await s.click("MinMaxQuestReload");
    expect(await s.run("return reloads")).toBe(1);
    await s.click("MinMaxQuestLanguageauto");
    expect(await reloadShown()).toBe(false);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("repairs an invalid stored language", async () => {
  const s = await ui(`MinMaxQuestDB = { locale = "xx" }`);
  try {
    await s.cmd("");
    expect(await s.run("return MinMaxQuestDB.locale")).toBe("auto");
    expect(await s.texts()).toContain("Quest");
  } finally {
    s.close();
  }
});

it("locks the arrow from the settings checkbox and from the slash commands", async () => {
  const s = await ui();
  const locked = () => s.run("return MinMaxQuestCharDB.arrow and MinMaxQuestCharDB.arrow.locked");
  try {
    expect(await s.run("return MinMaxQuestCharDB.arrow == nil")).toBe(true);
    await s.cmd("");
    await s.click("MinMaxQuestGear");
    await s.click("MinMaxQuestLockArrow");
    expect(await locked()).toBe(true);
    await s.click("MinMaxQuestLockArrow");
    expect(await locked()).toBe(false);
    await s.cmd("arrow lock");
    expect(await locked()).toBe(true);
    await s.click("MinMaxQuestLockArrow");
    expect(await locked()).toBe(false);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

const SETTINGS_PANEL = "MinMaxQuestSettings";
const PANEL_WIDTH = 340;
const PANEL_HEIGHT = 270;
const PANEL_FOOTER = 22;
const SIDEBAR = 96;

it("opens the settings panel left of the window with the gear and closes it with the gear, the cross or Escape", async () => {
  const s = await ui();
  const shown = async () => (await s.visibilityOf(SETTINGS_PANEL)) === `${SETTINGS_PANEL}|Show`;
  try {
    await s.cmd("");
    await s.click("MinMaxQuestGear");
    expect(await shown()).toBe(true);
    const anchor = (await s.calls()).find((c) => c.startsWith(`${SETTINGS_PANEL}|SetPoint|`)) ?? "";
    expect(anchor.startsWith(`${SETTINGS_PANEL}|SetPoint|TOPRIGHT|`)).toBe(true);
    expect(anchor.endsWith("|TOPLEFT|-4|0")).toBe(true);
    expect(await s.run(`for _, name in ipairs(UISpecialFrames) do if name == "${SETTINGS_PANEL}" then return true end end return false`)).toBe(true);
    const texts = await s.texts();
    for (const label of ["Settings", "Route", "Navigation", "Display", "Commands: /mmq help"]) expect(texts).toContain(label);
    const built = await s.run("return created");
    await s.click("MinMaxQuestGear");
    expect(await shown()).toBe(false);
    await s.click("MinMaxQuestGear");
    expect(await shown()).toBe(true);
    expect(await s.run("return created")).toBe(built);
    await s.click(`${SETTINGS_PANEL}Close`);
    expect(await shown()).toBe(false);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("opens on Completion without the Quest tab but with its filters in the settings with quest mode off", async () => {
  const s = await ui(QUEST_MODE, false);
  try {
    await s.cmd("");
    expect(await s.visibilityOf("MinMaxQuestTabquest")).toBe("MinMaxQuestTabquest|Hide");
    expect(await s.run("local d = MinMaxQuestCharDB; return d.tab .. '|' .. d.activeMode")).toBe("completion|completion");
    await s.click("MinMaxQuestTabquest");
    expect(await s.run("return MinMaxQuestCharDB.tab")).toBe("completion");
    await s.click("MinMaxQuestGear");
    expect(await s.visibilityOf("MinMaxQuestGap0")).toBe("MinMaxQuestGap0|Show");
    for (const name of ["MinMaxQuestRouteElites", "MinMaxQuestRouteDungeons", "MinMaxQuestShowGrey"]) expect(await s.visibilityOf(name)).toBe(`${name}|Show`);
  } finally {
    s.close();
  }
});

it("runs without route files and without a notice with quest mode off, also for a character saved in quest mode", async () => {
  const s = await ui(`${KILL_IN_LOG}; MinMaxQuestCharDB = { tab = "quest", activeMode = "quest" }`, false);
  try {
    await s.tick();
    await s.cmd("");
    expect(await s.texts()).toContain("Test Quest 3/10");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("keeps the footer filters and the settings in step", async () => {
  const s = await ui();
  const ticked = (name: string) =>
    s.run(`local at
for i, r in ipairs(layout) do if r.name == "${name}" then at = i end end
for i = at, #layout do if layout[i].name == "texture" and layout[i].text == "" and layout[i].parent == "anon" and not layout[i].colored then return layout[i].shown end end`);
  const filters = () => s.run("local d = MinMaxQuestCharDB; return { d.completion.showTrivial, d.routeElites }");
  const same = async (grey: boolean, elite: boolean) => {
    expect(await filters()).toEqual([grey, elite]);
    expect([await ticked("MinMaxQuestFilterGrey"), await ticked("MinMaxQuestShowGrey")]).toEqual([grey, grey]);
    expect([await ticked("MinMaxQuestFilterElite"), await ticked("MinMaxQuestRouteElites")]).toEqual([elite, elite]);
  };
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    await s.click("MinMaxQuestGear");
    await same(true, false);
    await s.click("MinMaxQuestFilterGrey");
    await s.click("MinMaxQuestFilterElite");
    await same(false, true);
    await s.click("MinMaxQuestShowGrey");
    await s.click("MinMaxQuestRouteElites");
    await same(true, false);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("shows the settings of the chosen section only", async () => {
  const s = await ui();
  const shown = async (name: string) => (await s.visibilityOf(name)) === `${name}|Show`;
  try {
    await s.cmd("");
    await s.click("MinMaxQuestGear");
    for (const name of ["MinMaxQuestRouteElites", "MinMaxQuestGap0"]) expect(await shown(name)).toBe(true);
    for (const name of ["MinMaxQuestAutoFly", "MinMaxQuestLanguageauto", "MinMaxQuestScale100"]) expect(await shown(name)).toBe(false);
    await s.click(`${SETTINGS_PANEL}Sectionnavigation`);
    for (const name of ["MinMaxQuestAutoFly", "MinMaxQuestNativeWaypoint", "MinMaxQuestLockArrow"]) expect(await shown(name)).toBe(true);
    expect(await shown("MinMaxQuestRouteElites")).toBe(false);
    await s.click(`${SETTINGS_PANEL}Sectiondisplay`);
    for (const name of ["MinMaxQuestLanguageauto", "MinMaxQuestScale100"]) expect(await shown(name)).toBe(true);
    expect(await shown("MinMaxQuestAutoFly")).toBe(false);
  } finally {
    s.close();
  }
});

it("labels the settings panel in French", async () => {
  const s = await ui(`GetLocale = function() return "frFR" end`);
  try {
    await s.cmd("");
    await s.click("MinMaxQuestGear");
    const texts = await s.texts();
    for (const label of ["Réglages", "Itinéraire", "Navigation", "Affichage", "Taille", "Langue", "Commandes : /mmq help"]) expect(texts).toContain(label);
  } finally {
    s.close();
  }
});

for (const locale of ["enUS", "frFR"] as const) {
  it(`fits every setting right of the sections and above the footer, ${locale}`, async () => {
    const s = await ui(`CHAR_WIDTH = 6
      MinMaxQuestDB = { locale = "${locale}" }`);
    try {
      await s.cmd("");
      await s.click("MinMaxQuestGear");
      const calls = await s.calls();
      const lastCall = (prefix: string) => calls.filter((c) => c.startsWith(prefix)).pop()?.split("|") ?? [];
      const inside = (what: string, x: number, y: number, width: number, height: number) => {
        expect([what, x >= SIDEBAR && x + width <= PANEL_WIDTH]).toEqual([what, true]);
        expect([what, -y + height <= PANEL_HEIGHT - PANEL_FOOTER]).toEqual([what, true]);
      };
      for (const setting of SETTINGS) {
        if (setting.kind === "choice") {
          const first = lastCall(`MinMaxQuest${setting.id}${setting.choices[0].value}|SetPoint|`);
          let x = Number(first[5]);
          for (const choice of setting.choices) {
            const name = `MinMaxQuest${setting.id}${choice.value}`;
            const width = Number(lastCall(`${name}|SetWidth|`)[2]);
            inside(name, x, Number(first[6]), width, Number(lastCall(`${name}|SetHeight|`)[2]));
            x += width + 4;
          }
          continue;
        }
        const name = `MinMaxQuest${setting.id}`;
        const point = lastCall(`${name}|SetPoint|`);
        const width = Number(setting.kind === "toggle" ? lastCall(`${name}|SetSize|`)[2] : lastCall(`${name}|SetWidth|`)[2]);
        const height = Number(setting.kind === "toggle" ? lastCall(`${name}|SetSize|`)[3] : lastCall(`${name}|SetHeight|`)[2]);
        inside(name, Number(point[5]), Number(point[6]), width, height);
      }
    } finally {
      s.close();
    }
  });
}

it("applies the stored size and changes it from the settings panel, keeping the window corner in place", async () => {
  const s = await ui(`MinMaxQuestDB = { scale = 130 }`);
  try {
    await s.cmd("");
    expect(await s.calls()).toContain("MinMaxQuestWindow|SetScale|1.3");
    await s.click("MinMaxQuestGear");
    await s.click(`${SETTINGS_PANEL}Sectiondisplay`);
    await s.click("MinMaxQuestScale150");
    expect(await s.run("return MinMaxQuestDB.scale")).toBe(150);
    expect(await s.last("MinMaxQuestWindow|SetScale|")).toBe("MinMaxQuestWindow|SetScale|1.5");
    const [x, y] = (await s.run("local w = MinMaxQuestCharDB.window; return { w.x, w.y }")) as number[];
    expect(x).toBeCloseTo((100 * 130) / 150);
    expect(y).toBeCloseTo((700 * 130) / 150);
    const point = (await s.last("MinMaxQuestWindow|SetPoint|")) ?? "";
    expect(point.split("|")[2]).toBe("TOPLEFT");
    expect(point.split("|")[4]).toBe("BOTTOMLEFT");
    expect(Number(point.split("|")[5])).toBeCloseTo(x);
    expect(await s.visibilityOf("MinMaxQuestScale150")).toBe("MinMaxQuestScale150|Show");
  } finally {
    s.close();
  }
});

it("paints the panels at the stored opacity and changes it from the settings panel", async () => {
  const s = await ui(`MinMaxQuestDB = { opacity = 75 }`);
  const bodies = async (alpha: string) => (await s.calls()).filter((c) => c === `texture|SetVertexColor|0.071|0.067|0.094|${alpha}`).length;
  try {
    await s.cmd("");
    const windowPanels = await bodies("0.75");
    expect(windowPanels).toBeGreaterThan(0);
    await s.click("MinMaxQuestGear");
    expect(await bodies("0.75")).toBe(windowPanels + 1);
    await s.click(`${SETTINGS_PANEL}Sectiondisplay`);
    await s.click("MinMaxQuestOpacity100");
    expect(await s.run("return MinMaxQuestDB.opacity")).toBe(100);
    expect(await bodies("1.0")).toBe(windowPanels + 1);
    expect(await s.visibilityOf("MinMaxQuestOpacity100")).toBe("MinMaxQuestOpacity100|Show");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("switches the background style at once, keeps it, and leaves the opacity alone", async () => {
  const s = await ui();
  const bodies = async (rgba: string) => (await s.calls()).filter((c) => c === `texture|SetVertexColor|${rgba}`).length;
  try {
    await s.cmd("");
    await s.click("MinMaxQuestGear");
    expect(await bodies("0.071|0.067|0.094|0.75")).toBeGreaterThan(0);
    expect(await bodies("0.047|0.039|0.086|0.75")).toBe(0);
    await s.click("MinMaxQuestStylelayers");
    expect(await s.run("return MinMaxQuestDB.style")).toBe("layers");
    // The window, the build banner and the settings panel.
    expect(await bodies("0.047|0.039|0.086|0.75")).toBe(3);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("opens with square panels on a client without nine-slice textures", async () => {
  const s = await ui(`local create = CreateFrame
CreateFrame = function(...)
  local frame = create(...)
  local texture = frame.CreateTexture
  rawset(frame, "CreateTexture", function(...) local t = texture(...); rawset(t, "SetTextureSliceMargins", false); return t end)
  return frame
end`);
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    await s.click("MinMaxQuestGear");
    const calls = await s.calls();
    expect(calls).toContain("texture|SetColorTexture|0.071|0.067|0.094|0.75");
    expect(calls.some((c) => c.includes("media\\ui"))).toBe(false);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("draws the text at the stored size and changes it live from the settings panel", async () => {
  const s = await ui(`MinMaxQuestDB = { fontSize = 120 }`);
  try {
    await s.cmd("");
    expect(await s.calls()).toContain("font|SetFont|Fonts\\FRIZQT__.TTF|19|");
    await s.click("MinMaxQuestGear");
    await s.click(`${SETTINGS_PANEL}Sectiondisplay`);
    await s.click("MinMaxQuestFontSize90");
    expect(await s.run("return MinMaxQuestDB.fontSize")).toBe(90);
    expect(await s.calls()).toContain("font|SetFont|Fonts\\FRIZQT__.TTF|14|");
    expect(await s.visibilityOf("MinMaxQuestFontSize90")).toBe("MinMaxQuestFontSize90|Show");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("fades the window out before hiding it and reopens it while it fades", async () => {
  const s = await ui(`FADES_RUN = true`);
  const playing = () => s.run(`local n = 0; for _, r in ipairs(layout) do if r.name == "animgroup" and r.parent == "MinMaxQuestWindow" and r.playing then n = n + 1 end end; return n`);
  try {
    await s.cmd("");
    expect(await s.last("MinMaxQuestWindow|SetAlpha|")).toBe("MinMaxQuestWindow|SetAlpha|0");
    expect(await playing()).toBe(1);
    await s.cmd("");
    expect(await s.visibility()).toBe("MinMaxQuestWindow|Show");
    expect(await s.last("MinMaxQuestWindow|SetAlpha|")).toBe("MinMaxQuestWindow|SetAlpha|1");
    await s.cmd("");
    expect(await s.visibility()).toBe("MinMaxQuestWindow|Show");
    expect(await s.run("return MinMaxQuestCharDB.hidden")).toBe(false);
    expect(await playing()).toBe(0);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

const CURSOR = `cursor = { 500, 500 }
GetCursorPosition = function() return cursor[1], cursor[2] end
UIParent.GetEffectiveScale = function() return 1 end`;

async function sizable(setup = "") {
  const s = await ui(`${CURSOR}\n${setup}`);
  // Drags the grip from (500, 500): x grows to the right, y grows upwards.
  const drag = async (x: number, y: number) => {
    await s.run(`cursor = { 500, 500 }; scripts["MinMaxQuestWindowGrip.OnMouseDown"](nil, "LeftButton")`);
    await s.run(`cursor = { ${x}, ${y} }; scripts["MinMaxQuestWindowGrip.OnUpdate"](nil, 0.01)`);
    await s.run(`scripts["MinMaxQuestWindowGrip.OnMouseUp"](nil, "LeftButton")`);
    expect(await s.run(`return scripts["MinMaxQuestWindowGrip.OnUpdate"] == nil`)).toBe(true);
  };
  const size = async () => ((await s.last("MinMaxQuestWindow|SetSize|")) ?? "").split("|").slice(2).map(Number);
  const stored = () => s.run("return { MinMaxQuestDB.width, MinMaxQuestDB.height }");
  // Completion rows on screen, header rows included.
  const rows = () =>
    s.run(`local n = 0 for _, r in ipairs(layout) do if string.match(r.name, "^MinMaxQuestCompletionLine%d+$") and r.shown then n = n + 1 end end return n`);
  return { ...s, drag, size, stored, rows };
}

it("changes only the height when the grip is dragged straight up, without touching the text", async () => {
  const s = await sizable(LONG_LIST);
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    expect(await s.rows()).toBe(13);
    await s.clearCalls();
    // A few pixels of sideways wobble are ignored.
    await s.drag(505, 600);
    expect(await s.size()).toEqual([320, 380]);
    expect(await s.stored()).toEqual([320, 380]);
    expect(await s.rows()).toBe(8);
    const calls = await s.calls();
    expect(calls.filter((c) => /\|SetScale\||\|SetFont\|/.test(c))).toEqual([]);
    expect(await s.run("return MinMaxQuestDB.scale")).toBe(100);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("changes the width and the height when the grip is dragged diagonally, both ways", async () => {
  const s = await sizable();
  try {
    await s.cmd("");
    await s.drag(600, 450);
    expect(await s.size()).toEqual([420, 530]);
    await s.drag(430, 620);
    expect(await s.size()).toEqual([350, 410]);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("keeps the window between its smallest and largest size", async () => {
  const s = await sizable();
  try {
    await s.cmd("");
    await s.drag(3000, -3000);
    expect(await s.size()).toEqual([640, 800]);
    await s.drag(-3000, 3000);
    expect(await s.size()).toEqual([260, 280]);
  } finally {
    s.close();
  }
});

it("follows the cursor at any zoom", async () => {
  const s = await sizable("MinMaxQuestDB = { scale = 150 }");
  try {
    await s.cmd("");
    await s.drag(650, 350);
    expect(await s.size()).toEqual([420, 580]);
  } finally {
    s.close();
  }
});

it("keeps the top-left corner in place while the grip is dragged", async () => {
  const s = await sizable();
  try {
    await s.cmd("");
    await s.drag(600, 400);
    const point = ((await s.last("MinMaxQuestWindow|SetPoint|")) ?? "").split("|");
    expect([point[2], point[4], point[5], point[6]]).toEqual(["TOPLEFT", "BOTTOMLEFT", "100", "700"]);
    expect(await s.run("local w = MinMaxQuestCharDB.window; return { w.x, w.y }")).toEqual([100, 700]);
  } finally {
    s.close();
  }
});

it("adds list rows when the window grows, and scrolls to the last quest once it is small", async () => {
  const s = await sizable(LONG_LIST);
  const bottom = (n: number) =>
    s.run(`for _, r in ipairs(layout) do if r.name == "font" and r.parent == "MinMaxQuestCompletionLine${n}" and string.match(r.text, "^Q%d+$") then return r.text end end`);
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    await s.drag(500, 200);
    expect(await s.rows()).toBe(28);
    const created = await s.run("return created");
    await s.drag(500, 1000);
    expect(await s.rows()).toBe(3);
    expect(await s.run("return created")).toBe(created);
    for (let i = 0; i < 30; i++) await s.run(`scripts["MinMaxQuestCompletionLine1.OnMouseWheel"](nil, -1)`);
    const last = await bottom(3);
    expect(last).toMatch(/^Q\d+$/);
    await s.run(`scripts["MinMaxQuestCompletionLine1.OnMouseWheel"](nil, -1)`);
    expect(await bottom(3)).toBe(last);
    expect(await s.rows()).toBe(3);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("opens at the stored size on every tab", async () => {
  const s = await ui("MinMaxQuestDB = { width = 400, height = 300 }");
  try {
    await s.cmd("");
    for (const tab of ["completion", "access", "group", "quest"]) {
      await s.click(`MinMaxQuestTab${tab}`);
      expect(await s.last("MinMaxQuestWindow|SetSize")).toBe("MinMaxQuestWindow|SetSize|400|300");
    }
    expect(await s.last("MinMaxQuestTabaccess|SetSize")).toMatch(/\|100(\.0)?\|24$/);
    expect(await s.last("MinMaxQuestAccessRow1|SetSize")).toBe("MinMaxQuestAccessRow1|SetSize|394|20");
    expect(await s.last("MinMaxQuestGroupRow1|SetSize")).toBe("MinMaxQuestGroupRow1|SetSize|394|20");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("leaves the zoom to the Size setting: no grip on the settings panel", async () => {
  const s = await ui();
  try {
    await s.cmd("");
    await s.click("MinMaxQuestGear");
    expect(await s.run(`return scripts["MinMaxQuestSettingsGrip.OnMouseDown"] == nil`)).toBe(true);
    await s.click("MinMaxQuestScale80");
    expect(await s.run("return MinMaxQuestDB.scale")).toBe(80);
  } finally {
    s.close();
  }
});

it("draws the Lock arrow checkbox from the arrow itself", async () => {
  const s = await ui();
  try {
    await s.cmd("arrow lock");
    await s.run("MinMaxQuestCharDB.arrow.locked = false");
    await s.clearCalls();
    await s.cmd("");
    await s.click("MinMaxQuestGear");
    await s.click("MinMaxQuestSettingsSectionnavigation");
    const marks = (await s.calls()).filter((c) => /^texture\|(Show|Hide)$/.test(c));
    expect(marks.pop()).toBe("texture|Show");
  } finally {
    s.close();
  }
});

it("creates no frame, texture or font string when the engine redraws an open tab", async () => {
  const s = await ui();
  const created = async () => (await s.run("return created")) as number;
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    const before = await created();
    const times = async () => (await s.texts()).filter((line) => line.endsWith("min")).pop();
    const first = await times();
    await s.clearCalls();
    for (const x of [1500, 1800]) {
      await s.run(`player = { ${x}, 2000 }; now = now + 3`);
      await s.tick();
    }
    expect(await s.texts()).toContain("Second");
    expect(await times()).not.toBe(first);
    expect(await created()).toBe(before);
    await s.click("MinMaxQuestTabaccess");
    const access = await created();
    await s.run("player = { 1000, 2000 }; now = now + 3");
    await s.tick();
    await s.tick();
    expect(await created()).toBe(access);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("shows expired constants in the banner", async () => {
  const s = await ui(`date = function() return "2099-01-01" end`);
  try {
    await s.cmd("");
    const banner = (await s.texts()).find((line) => line.startsWith("Expired data: "));
    expect(banner).toContain("runSpeed");
    expect(banner).toContain("XP_PER_LEVEL");
    expect(banner?.startsWith("Data built")).toBe(false);
  } finally {
    s.close();
  }
});

const TWO_ZONES = `quests[101].zoneOrSort = 14
C_QuestLog.GetAllCompletedQuestIDs = function() return { 100 } end
local areaInfo = C_Map.GetAreaInfo
C_Map.GetAreaInfo = function(id) if id == 14 then return "Durotar" end return areaInfo(id) end`;

it("opens Zone mode on the player's zone and lists it first with each zone's percent", async () => {
  const s = await ui(`${TWO_ZONES}
MinMaxQuestCharDB = { completion = { mode = "zone", zoneAreaId = 14 } }`);
  const zoneId = () => s.run("return MinMaxQuestCharDB.completion.zoneAreaId");
  try {
    expect(await zoneId()).toBe(12);
    await s.run("MinMaxQuestCharDB.completion.zoneAreaId = 14");
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    await s.click("MinMaxQuestCompletionTabproximity");
    await s.click("MinMaxQuestCompletionTabzone");
    expect(await zoneId()).toBe(12);
    await s.clearCalls();
    await s.click("MinMaxQuestCompletionZone");
    expect((await s.texts()).slice(0, 4)).toEqual(["» Elwynn Forest", "50%", "Durotar", "0%"]);
    await s.click("MinMaxQuestZonePickerRow2");
    expect(await zoneId()).toBe(14);
    await s.event(`"ZONE_CHANGED_NEW_AREA"`);
    expect(await zoneId()).toBe(12);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("opens the zone picker when the Zone sub-tab has no zone to use", async () => {
  const s = await ui("C_Map.GetBestMapForUnit = function() return nil end");
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    await s.clearCalls();
    await s.click("MinMaxQuestCompletionTabzone");
    expect(await s.run("return MinMaxQuestCharDB.completion.mode")).toBe("zone");
    expect(await s.visibilityOf("MinMaxQuestZonePicker")).toBe("MinMaxQuestZonePicker|Show");
  } finally {
    s.close();
  }
});

it("shows the accented French section label", async () => {
  const s = await ui(`GetLocale = function() return "frFR" end`);
  try {
    await s.cmd("");
    expect(await s.texts()).toContain("Étape en cours");
  } finally {
    s.close();
  }
});

it("drives the arrow from the last of the Quest and Completion tabs", async () => {
  const s = await ui(QUEST_MODE);
  const firstTarget = async () => {
    await s.printed();
    await s.cmd("targets");
    return (await s.printed()).split("\n")[0];
  };
  try {
    expect(await firstTarget()).toBe("MinMaxQuest: [33] Wolves Across the Border · pick up · <1 min");
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    expect(await s.run("return MinMaxQuestCharDB.activeMode")).toBe("completion");
    await s.tick();
    expect(await firstTarget()).toBe("MinMaxQuest: [100] Test Quest · pick up · <1 min");
    await s.click("MinMaxQuestTabaccess");
    await s.tick();
    expect(await s.run("return MinMaxQuestCharDB.activeMode")).toBe("completion");
    await s.click("MinMaxQuestTabquest");
    await s.tick();
    expect(await firstTarget()).toBe("MinMaxQuest: [33] Wolves Across the Border · pick up · <1 min");
  } finally {
    s.close();
  }
});

const ROUTE_FAKES = `${QUEST_MODE}
C_Map.GetAreaInfo = function(id) if id == 721 then return "Gnomeregan" end if id == 12 then return "Elwynn Forest" end end
`;

async function routeTab(setup = "") {
  const s = await ui(ROUTE_FAKES + setup);
  await s.cmd("");
  await s.tick();
  return s;
}

const footerOf = (texts: string[]) => texts.filter((line) => line.startsWith("Lvl ")).pop() ?? "";

it("shows the followed route in the Quest tab", async () => {
  const s = await routeTab();
  try {
    const texts = await s.texts();
    expect(texts).toContain("Current step");
    expect(texts).toContain("Next");
    expect(texts).toContain("Wolves Across the Border · pick up");
    expect(texts.filter((line) => line.includes(" · pick up") || line.includes("Fly to") || line.includes("flight")).length).toBeGreaterThan(1);
    expect(footerOf(texts)).toMatch(/^Lvl 1 · step 1\/[\d,]+ · (\d+ h|\d+ min|<1 min) left$/);
    expect(texts).not.toContain("Routes not installed - use Completion meanwhile");
  } finally {
    s.close();
  }
});

it("shows the off-route banner and clears it on Re-sync", async () => {
  const s = await routeTab();
  try {
    await s.run("UnitLevel = function() return 6 end; player = { 1500, 2000 }; now = now + 3");
    await s.event('"PLAYER_LEVEL_UP", 6');
    await s.tick();
    const banner = (await s.texts()).filter((line) => line.startsWith("Off route: level 6")).pop();
    expect(banner).toMatch(/^Off route: level 6, route expects \d+$/);
    expect(await s.visibilityOf("MinMaxQuestResync")).toBe("MinMaxQuestResync|Show");
    await s.clearCalls();
    await s.click("MinMaxQuestResync");
    // The fake world lacks most route quests, so only what Re-sync itself guarantees is checked.
    expect(await s.run("return MinMaxQuestCharDB.route.startIndex > 0")).toBe(true);
    const after = await s.texts();
    expect(Number(footerOf(after).match(/step (\d+)\//)?.[1])).toBeGreaterThan(1);
    expect(after).not.toContain(banner);
  } finally {
    s.close();
  }
});

it("stores a toggled return dungeon and changes the route length", async () => {
  const s = await routeTab();
  try {
    expect(await s.texts()).toContain("Gnomeregan");
    const total = async () => Number(footerOf(await s.texts()).match(/step [\d,]+\/([\d,]+)/)?.[1].replace(/,/g, ""));
    const before = await total();
    await s.click("MinMaxQuestDungeon721");
    expect(await s.run("return MinMaxQuestCharDB.dungeonReturns[1]")).toBe(721);
    await s.tick();
    expect(await total()).toBeGreaterThan(before);
    await s.click("MinMaxQuestDungeon721");
    expect(await s.run("return #MinMaxQuestCharDB.dungeonReturns")).toBe(0);
  } finally {
    s.close();
  }
});

it("shows Routes not installed without a routes global", async () => {
  const s = await ui();
  try {
    await s.cmd("");
    expect(await s.texts()).toContain("Routes not installed - use Completion meanwhile");
    expect(await s.run("return table.concat(routeNotices, \"|\")")).toContain("Routes not installed - use Completion meanwhile (Route data missing");
    expect(await s.visibilityOf("MinMaxQuestOpenCompletion")).not.toBe("MinMaxQuestOpenCompletion|Hide");
  } finally {
    s.close();
  }
});

it("shows Routes not installed when the variant fails to decode", async () => {
  const s = await routeTab(`MinMaxQuestRoutes.Alliance.trunk.e0d0x0 = "z;1;2"`);
  try {
    await s.run("now = now + 3");
    await s.tick();
    expect(await s.texts()).toContain("Routes not installed - use Completion meanwhile");
    expect(await s.visibilityOf("MinMaxQuestOpenCompletion")).not.toBe("MinMaxQuestOpenCompletion|Hide");
    expect(await s.visibilityOf("MinMaxQuestRouteSkip")).toBe("MinMaxQuestRouteSkip|Hide");
  } finally {
    s.close();
  }
});

it("hides the Quest tab at the maximum level and opens Completion instead", async () => {
  const s = await routeTab("UnitLevel = function() return 60 end");
  try {
    await s.run("now = now + 3");
    await s.tick();
    await s.cmd("");
    await s.cmd("");
    expect(await s.visibilityOf("MinMaxQuestTabquest")).toBe("MinMaxQuestTabquest|Hide");
    expect(await s.run("return MinMaxQuestCharDB.tab")).toBe("completion");
    expect(await s.run("return MinMaxQuestCharDB.activeMode")).toBe("completion");
    expect(await s.last("MinMaxQuestTabaccess|SetSize")).toBe("MinMaxQuestTabaccess|SetSize|106.66666666667|24");
  } finally {
    s.close();
  }
});

it("switches the open Quest tab to Completion on the ding to the maximum level", async () => {
  const s = await routeTab();
  try {
    expect(await s.run("return MinMaxQuestCharDB.tab")).toBe("quest");
    expect(await s.visibilityOf("MinMaxQuestTabquest")).toBe("MinMaxQuestTabquest|Show");
    await s.run("UnitLevel = function() return 60 end; now = now + 3");
    await s.event('"PLAYER_LEVEL_UP", 60');
    await s.tick();
    expect(await s.visibilityOf("MinMaxQuestTabquest")).toBe("MinMaxQuestTabquest|Hide");
    expect(await s.run("return MinMaxQuestCharDB.tab")).toBe("completion");
  } finally {
    s.close();
  }
});

const shownKindIcons = (s: Awaited<ReturnType<typeof routeTab>>) =>
  s.run(`local n = 0 for _, r in ipairs(layout) do if r.name == "anon" and r.width == 16 and r.height == 16 and r.shown then n = n + 1 end end return n`);

it("lights the target row and paints it with the title color", async () => {
  const s = await ui();
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    expect(await s.run(`for _, r in ipairs(layout) do if r.name == "font" and string.find(r.parent, "CompletionLine") and r.text == "Test Quest" then return r.color end end`)).toBe("0.95|0.91|0.78");
    const lit = await s.run(`local out = {}
      for i, r in ipairs(layout) do
        local n = string.match(r.name, "^MinMaxQuestCompletionLine(%d+)$")
        if n and layout[i + 1].shown then out[#out + 1] = n end
      end
      return table.concat(out, ",")`);
    expect(lit).toBe("2");
  } finally {
    s.close();
  }
});

const LONG_LIST = `
    for id = 200, 240 do quests[id] = { name = "Q" .. id, questLevel = 10, requiredLevel = 1, zoneOrSort = 12, startedBy = { { 501 } } } end
    LibQuestieDB.Quest.GetAllIds = function() local ids = { 100, 101, 102 } for id = 200, 240 do ids[#ids + 1] = id end return ids end`;

it("goes back to the top of the list when the player walks into another zone", async () => {
  const s = await ui(`${LONG_LIST}
    for id = 220, 240 do quests[id].zoneOrSort = 14 end
    local mapInfo = C_Map.GetMapInfo
    C_Map.GetMapInfo = function(id) if id == 1411 then return { name = "Durotar", mapType = 3, parentMapID = 0 } end return mapInfo(id) end`);
  const row = () =>
    s.run(`for _, r in ipairs(layout) do if r.name == "font" and r.parent == "MinMaxQuestCompletionLine2" and string.match(r.text, "^[QTS][%w ]+$") then return r.text end end`);
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    await s.click("MinMaxQuestCompletionTabzone");
    const top = await row();
    expect(top).not.toBeNull();
    await s.run(`scripts["MinMaxQuestCompletionLine1.OnMouseWheel"](nil, -1)`);
    expect(await row()).not.toBe(top);
    await s.run("C_Map.GetBestMapForUnit = function() return 1411 end");
    await s.event(`"ZONE_CHANGED_NEW_AREA"`);
    expect(await s.run("return MinMaxQuestCharDB.completion.zoneAreaId")).toBe(14);
    await s.tick();
    expect(await row()).toBe("Q220");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("updates the objective count on the card when the target stays the same", async () => {
  const s = await ui(KILL_IN_LOG);
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    expect(await s.texts()).toContain("Test Quest 3/10");
    await s.clearCalls();
    await s.run("objectives[100][1].numFulfilled = 4");
    await s.event(`"QUEST_LOG_UPDATE"`);
    await s.tick();
    expect(await s.texts()).toContain("Test Quest 4/10");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("drags the window by the Completion footer", async () => {
  const s = await ui();
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    await s.clearCalls();
    await s.run(`scripts["MinMaxQuestCompletionFooter.OnDragStart"](nil); scripts["MinMaxQuestCompletionFooter.OnDragStop"](nil)`);
    const calls = await s.calls();
    expect(calls).toContain("MinMaxQuestWindow|StartMoving");
    expect(calls).toContain("MinMaxQuestWindow|StopMovingOrSizing");
    // Line 1 is a section header, line 2 a quest.
    await s.click("MinMaxQuestCompletionTabproximity");
    const mouse = (await s.calls()).filter((c) => /^MinMaxQuestCompletionLine[12]\|EnableMouse\|/.test(c));
    expect(mouse).toContain("MinMaxQuestCompletionLine1|EnableMouse|false");
    expect(mouse).toContain("MinMaxQuestCompletionLine2|EnableMouse|true");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("scrolls the Completion list to its last quest without creating frames, and back to the top on a mode change", async () => {
  const s = await ui(LONG_LIST);
  const row = (n: number) =>
    s.run(`for _, r in ipairs(layout) do if r.name == "font" and r.parent == "MinMaxQuestCompletionLine${n}" and string.match(r.text, "^[QTS][%w ]+$") then return r.text end end`);
  const wheel = (delta: number) => s.run(`scripts["MinMaxQuestCompletionLine1.OnMouseWheel"](nil, ${delta})`);
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    const rows = await s.run(`local n = 0 for _, r in ipairs(layout) do if string.match(r.name, "^MinMaxQuestCompletionLine%d+$") then n = n + 1 end end return n`);
    const created = await s.run("return created");
    const first = await row(2);
    for (let i = 0; i < 30; i++) await wheel(-1);
    const seen = await row(rows as number);
    expect(seen).toMatch(/^Q\d+$/);
    await wheel(-1);
    expect(await row(rows as number)).toBe(seen);
    expect(await row(2)).not.toBe(first);
    expect(await s.run("return created")).toBe(created);
    await s.click("MinMaxQuestCompletionTabzone");
    expect(await row(2)).toBe(first);
    expect(await s.texts()).not.toContain("+31 more...");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("shows no kind icon when the routes are missing", async () => {
  const s = await routeTab(`MinMaxQuestRoutes.Alliance.trunk.e0d0x0 = "z;1;2"`);
  try {
    await s.run("now = now + 3");
    await s.tick();
    expect(await shownKindIcons(s)).toBe(0);
  } finally {
    s.close();
  }
});

it("shows the real active mode in the Access tab footer", async () => {
  const s = await routeTab();
  try {
    await s.click("MinMaxQuestTabcompletion");
    await s.click("MinMaxQuestTabaccess");
    expect((await s.texts()).filter((line) => line.startsWith("Active mode")).pop()).toBe("Active mode: Completion");
    await s.click("MinMaxQuestTabquest");
    await s.click("MinMaxQuestTabaccess");
    expect((await s.texts()).filter((line) => line.startsWith("Active mode")).pop()).toBe("Active mode: Quest");
  } finally {
    s.close();
  }
});

it("shows objective progress and the distance to the next step", async () => {
  const s = await routeTab(`
    logQuests = { 33 }
    C_QuestLog.GetAllCompletedQuestIDs = function() return { 5261 } end
    objectives[33] = { { finished = false, numFulfilled = 6, numRequired = 10 } }
    player = { 1500, 2000 }
  `);
  try {
    await s.event('"QUEST_ACCEPTED"');
    await s.run("now = now + 3; player = { 1600, 2000 }");
    await s.tick();
    await s.tick();
    const texts = await s.texts();
    expect(texts).toContain("6/10");
    expect(texts.some((line) => /^\d+ m$/.test(line))).toBe(true);
  } finally {
    s.close();
  }
});

it("skips the displayed step, not the arrow target, from the Quest tab", async () => {
  const s = await routeTab("quests[33].requiredLevel = 5");
  try {
    await s.run("now = now + 3");
    await s.tick();
    expect(await s.texts()).toContain("Wolves Across the Border · pick up");
    await s.printed();
    await s.cmd("targets");
    expect((await s.printed()).split("\n")[0]).not.toContain("[33]");
    const before = await s.run("return #MinMaxQuestCharDB.route.skippedSteps + #MinMaxQuestCharDB.skippedQuests");
    await s.click("MinMaxQuestRouteSkip");
    expect(await s.run("return MinMaxQuestCharDB.skippedQuests[1]")).toBe(33);
    expect(before).toBe(0);
  } finally {
    s.close();
  }
});

it("shows no progress for an objective without a required count", async () => {
  const s = await routeTab(`
    logQuests = { 33 }
    objectives[33] = { { finished = false } }
  `);
  try {
    await s.event('"QUEST_ACCEPTED"');
    await s.run("now = now + 3");
    await s.tick();
    expect(await s.texts()).not.toContain("0/0");
  } finally {
    s.close();
  }
});

it("prints route decode errors, unlike the missing route file notice", async () => {
  const s = await routeTab(`MinMaxQuestRoutes.Alliance.trunk.e0d0x0 = "z;1;2"`);
  try {
    expect(await s.printed()).toContain("Routes not installed - use Completion meanwhile (Error: Route data A e0d0x0 (trunk)");
  } finally {
    s.close();
  }
});

it("fits eleven dungeons in the fixed window", async () => {
  const s = await routeTab(`
    local text = MinMaxQuestRoutes.Alliance.returnBlocks[721]
    local blocks = {}
    for i = 1, 11 do blocks[5000 + i] = text end
    MinMaxQuestRoutes.Alliance.returnBlocks = blocks
  `);
  try {
    await s.click("MinMaxQuestSectionDungeons");
    const height = 480;
    const calls = await s.calls();
    for (let i = 1; i <= 11; i++) {
      const name = `MinMaxQuestDungeon${5000 + i}`;
      const point = calls.filter((c) => c.startsWith(`${name}|SetPoint|`)).pop()?.split("|") ?? [];
      const size = calls.filter((c) => c.startsWith(`${name}|SetSize|`)).pop()?.split("|") ?? [];
      const [x, y, width, boxHeight] = [Number(point[5]), Number(point[6]), Number(size[2]), Number(size[3])];
      expect(x + width).toBeLessThanOrEqual(320);
      expect(50 - y + boxHeight).toBeLessThanOrEqual(height);
    }
    expect(calls.some((c) => c.startsWith("MinMaxQuestWindow|SetHeight|"))).toBe(false);
  } finally {
    s.close();
  }
});

it("shows the current and next steps as sections with icons", async () => {
  const s = await routeTab();
  try {
    const calls = await s.calls();
    const texts = await s.texts();
    expect(texts).toContain("Current step");
    expect(texts).toContain("Next");
    expect(calls).toContain("texture|SetTexture|Interface\\GossipFrame\\AvailableQuestIcon");
    expect(calls.some((c) => c.startsWith("MinMaxQuestSectionDungeons|SetSize|300|"))).toBe(true);
    expect(calls.some((c) => c.startsWith("MinMaxQuestSectionOptions"))).toBe(false);
    expect(await s.visibilityOf("MinMaxQuestDungeon721")).toBe("MinMaxQuestDungeon721|Hide");
    await s.click("MinMaxQuestSectionDungeons");
    expect(await s.visibilityOf("MinMaxQuestDungeon721")).toBe("MinMaxQuestDungeon721|Show");
  } finally {
    s.close();
  }
});

for (const locale of ["enUS", "frFR"] as const) {
  it(`fits the Quest tab and its open Dungeons section in 320 x 480, ${locale}`, async () => {
    const s = await routeTab(`CHAR_WIDTH = 6
      MinMaxQuestDB = { locale = "${locale}" }
      local text = MinMaxQuestRoutes.Alliance.returnBlocks[721]
      local blocks = {}
      for i = 1, 11 do blocks[5000 + i] = text end
      MinMaxQuestRoutes.Alliance.returnBlocks = blocks`);
    const FOOTER_TOP = 9 + 11;
    const dungeons = Array.from({ length: 11 }, (_, i) => `MinMaxQuestDungeon${5001 + i}`);
    try {
      const shown = async (name: string) => (await s.visibilityOf(name)) === `${name}|Show`;
      const inside = async (what: string, x: number, y: number, width: number, height: number) => {
        expect([what, x >= 0 && x + width <= 320]).toEqual([what, true]);
        expect([what, 50 - y + height <= 480 - FOOTER_TOP]).toEqual([what, true]);
      };
      const fits = async (names: string[]) => {
        const calls = await s.calls();
        const lastCall = (prefix: string) => calls.filter((c) => c.startsWith(prefix)).pop()?.split("|") ?? [];
        for (const name of names) {
          const point = lastCall(`${name}|SetPoint|`);
          const size = lastCall(`${name}|SetSize|`);
          await inside(name, Number(point[5]), Number(point[6]), Number(size[2]), Number(size[3]));
        }
        return lastCall;
      };
      await s.click("MinMaxQuestSectionDungeons");
      expect(await shown("MinMaxQuestDungeon5001")).toBe(true);
      const lastCall = await fits(dungeons);
      const header = lastCall("MinMaxQuestSectionDungeons|SetPoint|");
      await inside("dungeons header", Number(header[5]), Number(header[6]), 300, 18);
      await s.click("MinMaxQuestSectionDungeons");
      expect(await shown("MinMaxQuestDungeon5001")).toBe(false);
    } finally {
      s.close();
    }
  });
}

// Reads every named box of the card and the footer back as [left, right] inside its parent, WIDTH px wide.
const LAYOUT_LUA = `
local byRec = {}
for _, r in ipairs(layout) do byRec[r.name] = r end
local function extent(rec, parentWidth)
  local p = rec.points[1]
  local rel = p[2].__rec
  local left, right = 0, parentWidth
  if rel.name ~= "MinMaxQuestCurrentCard" and rel.name ~= "MinMaxQuestCompletionFooter" then left, right = extent(rel, parentWidth) end
  local x = (string.find(p[3], "RIGHT") and right or left) + p[4]
  if string.find(p[1], "RIGHT") then return x - rec.width, x end
  return x, x + (rec.width or 0)
end
local out = {}
local function add(rec, width, parentWidth)
  if not rec.shown then return end
  local l, r = extent(rec, parentWidth)
  if width then r = l + width end
  out[#out + 1] = l
  out[#out + 1] = r
end
if PART == "card" then
  add(byRec.MinMaxQuestCompletionSkip, nil, WIDTH)
  add(byRec.MinMaxQuestCompletionUnpin, nil, WIDTH)
  for _, r in ipairs(layout) do
    if r.name == "texture" and r.parent == "MinMaxQuestCurrentCard" and r.height == 4 then add(r, nil, WIDTH) break end
  end
else
  local fonts = {}
  for _, r in ipairs(layout) do if r.name == "font" and r.parent == "MinMaxQuestCompletionFooter" then fonts[#fonts + 1] = r end end
  add(byRec.MinMaxQuestCompletionZone, nil, WIDTH)
  add(byRec.MinMaxQuestFilterGrey, nil, WIDTH)
  add(byRec.MinMaxQuestFilterElite, nil, WIDTH)
  add(fonts[1], nil, WIDTH)
  add(fonts[2], textWidth(fonts[2].text), WIDTH)
end
return out
`;

for (const locale of ["enUS", "frFR"] as const) {
  for (const [mode, window] of (["proximity", "zone", "log"] as const).flatMap((mode) => [260, 320, 640].map((window) => [mode, window] as const))) {
    it(`keeps the card buttons and the footer apart with a long zone name (${locale}, ${mode}, ${window} px)`, async () => {
      const s = await ui(`CHAR_WIDTH = 6; ${KILL_IN_LOG}
        C_Map.GetAreaInfo = function() return "Contreforts de Hautebrande" end
        MinMaxQuestDB = { locale = "${locale}", width = ${window} }
        MinMaxQuestCharDB = { pinnedQuestId = 100, completion = { mode = "${mode}", zoneAreaId = 12 } }`);
      try {
        await s.cmd("");
        await s.click("MinMaxQuestTabcompletion");
        for (const [part, width, count] of [["card", window - 20, 3], ["footer", window - 12, mode === "log" ? 2 : 4]] as const) {
          const flat = (await s.run(`PART = "${part}"\nWIDTH = ${width}\n${LAYOUT_LUA}`)) as number[];
          const boxes = Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i], flat[2 * i + 1]]).sort((a, b) => a[0] - b[0]);
          expect([part, boxes.length]).toEqual([part, count]);
          expect([part, boxes[0][0] >= 0, boxes[boxes.length - 1][1] <= width]).toEqual([part, true, true]);
          for (let i = 1; i < boxes.length; i++) expect([part, boxes[i - 1][1] <= boxes[i][0]]).toEqual([part, true]);
        }
      } finally {
        s.close();
      }
    });
  }
}

const SECTION_LABELS = {
  enUS: ["To turn in", "Objectives", "To pick up"],
  frFR: ["À rendre", "Objectifs", "À prendre"],
} as const;

for (const locale of ["enUS", "frFR"] as const) {
  it(`shows Completion sections with counts in ${locale} within 320 px`, async () => {
    for (const mode of ["proximity", "zone", "log"] as const) {
      const setup = `CHAR_WIDTH = 6
        MinMaxQuestDB = { locale = "${locale}" }`;
      const s = await ui(setup);
      try {
        await s.cmd("");
        await s.click("MinMaxQuestTabcompletion");
        await s.click(`MinMaxQuestCompletionTab${mode}`);
        const labels = SECTION_LABELS[locale];
        const found = (await s.run(
          `local labels = { ${labels.map((l) => JSON.stringify(l)).join(", ")} }
local out = {}
for i, r in ipairs(layout) do
  if r.name == "font" and r.shown then
    for _, label in ipairs(labels) do
      if r.text == label then
        local count = layout[i + 1]
        out[#out + 1] = label .. "|" .. count.text .. "|" .. (textWidth(label) + textWidth(count.text) + 12)
      end
    end
  end
end
return table.concat(out, ";")`,
        )) as string;
        const sections = found.split(";").filter((entry) => entry !== "");
        expect([mode, sections.length > 0]).toEqual([mode, true]);
        for (const entry of sections) {
          const [, count, width] = entry.split("|");
          expect(Number(count)).toBeGreaterThan(0);
          expect(Number(width) <= 300).toBe(true);
        }
        const texts = await s.texts();
        expect(texts).not.toContain("Nearest target");
      } finally {
        s.close();
      }
    }
  });
}

const ITEM_FAKES = `quests[100].sourceItemId = 900
quests[100].requiredSourceItems = { 901 }
bags[900] = 2
itemSpells[900] = "Use"
itemSpells[901] = "Use"`;
const SECURE_CALL = /^MinMaxQuestItem(Holder|Button)\|(SetAttribute|Show|Hide|SetPoint|ClearAllPoints|StartMoving|StopMovingOrSizing|EnableMouse)\b/;

it("shows the quest item button for the target's usable bag item, right of the arrow", async () => {
  const s = await ui(ITEM_FAKES);
  try {
    expect(await s.run(`return templates.MinMaxQuestItemButton`)).toBe("SecureActionButtonTemplate");
    expect(await s.run(`return templates.MinMaxQuestItemButtonCooldown`)).toBe("CooldownFrameTemplate");
    const calls = await s.calls();
    expect(calls).toContain("MinMaxQuestItemButton|SetAttribute|type|macro");
    expect(calls.filter((c) => c.startsWith("MinMaxQuestItemButton|SetAttribute|item|"))).toEqual([]);
    expect(calls.filter((c) => c.startsWith("MinMaxQuestItemButton|SetAttribute|macrotext|")).pop()).toBe(
      "MinMaxQuestItemButton|SetAttribute|macrotext|/use item:900",
    );
    expect(calls.filter((c) => c.startsWith("MinMaxQuestItemHolder|SetPoint|")).pop()).toMatch(/\|TOPLEFT\|.*\|BOTTOMLEFT\|160\|700$/);
    expect(await s.visibilityOf("MinMaxQuestItemHolder")).toBe("MinMaxQuestItemHolder|Show");
    expect(calls).toContain("font|SetText|2");
    await s.run("bags[900] = 0; bags[901] = 0");
    await s.event(`"BAG_UPDATE_DELAYED"`);
    expect(await s.visibilityOf("MinMaxQuestItemHolder")).toBe("MinMaxQuestItemHolder|Hide");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("defers an item change in combat until PLAYER_REGEN_ENABLED", async () => {
  const s = await ui(ITEM_FAKES);
  try {
    await s.clearCalls();
    await s.run("inCombat = true; bags[900] = 0; bags[901] = 1");
    await s.event(`"BAG_UPDATE_DELAYED"`);
    await s.cmd("arrow lock");
    expect((await s.calls()).filter((c) => SECURE_CALL.test(c))).toEqual([]);
    await s.run("inCombat = false");
    await s.event(`"PLAYER_REGEN_ENABLED"`);
    const calls = await s.calls();
    expect(calls).toContain("MinMaxQuestItemButton|SetAttribute|macrotext|/use item:901");
    expect(await s.visibilityOf("MinMaxQuestItemHolder")).toBe("MinMaxQuestItemHolder|Show");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("drags the item button by its icon only while unlocked and out of combat, and uses the item on release only", async () => {
  const s = await ui(ITEM_FAKES);
  const drag = async () => {
    await s.clearCalls();
    await s.run(`scripts["MinMaxQuestItemButton.OnDragStart"](nil); scripts["MinMaxQuestItemButton.OnDragStop"](nil)`);
    return (await s.calls()).includes("MinMaxQuestItemHolder|StartMoving");
  };
  try {
    expect(await s.calls()).toContain("MinMaxQuestItemButton|RegisterForClicks|AnyUp|AnyDown");
    expect(await s.calls()).toContain("MinMaxQuestItemButton|SetAttribute|useOnKeyDown|false");
    expect(await s.calls()).toContain("MinMaxQuestItemButton|RegisterForDrag|LeftButton");
    await s.cmd("arrow lock");
    expect(await drag()).toBe(false);
    expect(await s.run("return MinMaxQuestCharDB.itemButton == nil")).toBe(true);
    await s.cmd("arrow move");
    await s.run("inCombat = true");
    expect(await drag()).toBe(false);
    expect(await s.run("return MinMaxQuestCharDB.itemButton == nil")).toBe(true);
    await s.run("inCombat = false");
    expect(await drag()).toBe(true);
    expect(await s.run("return MinMaxQuestCharDB.itemButton.x .. ',' .. MinMaxQuestCharDB.itemButton.y")).toBe("100,700");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("places the item holder at its saved position", async () => {
  const s = await ui(`${ITEM_FAKES}
MinMaxQuestCharDB = { itemButton = { x = 300, y = 400 } }`);
  try {
    expect((await s.calls()).filter((c) => c.startsWith("MinMaxQuestItemHolder|SetPoint|")).pop()).toMatch(/\|TOPLEFT\|.*\|BOTTOMLEFT\|300\|400$/);
  } finally {
    s.close();
  }
});

it("stops dragging the item holder when combat starts and leaves it alone afterwards", async () => {
  const s = await ui(ITEM_FAKES);
  try {
    await s.cmd("arrow move");
    await s.run(`scripts["MinMaxQuestItemHolder.OnDragStart"](nil)`);
    await s.clearCalls();
    await s.run("inCombat = true");
    await s.event(`"PLAYER_REGEN_DISABLED"`);
    expect(await s.run("return MinMaxQuestCharDB.itemButton.x .. ',' .. MinMaxQuestCharDB.itemButton.y")).toBe("100,700");
    expect((await s.calls()).filter((c) => c === "MinMaxQuestItemHolder|StopMovingOrSizing")).toHaveLength(1);
    await s.clearCalls();
    await s.run(`scripts["MinMaxQuestItemHolder.OnDragStop"](nil)`);
    await s.event(`"PLAYER_REGEN_DISABLED"`);
    expect((await s.calls()).filter((c) => /^MinMaxQuestItemHolder\|/.test(c))).toEqual([]);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("clears the item icon when the item goes away and sets no attribute when the icon lookup fails", async () => {
  const s = await ui(ITEM_FAKES);
  try {
    await s.clearCalls();
    await s.run("bags[900] = 0; bags[901] = 0");
    await s.event(`"BAG_UPDATE_DELAYED"`);
    expect(await s.calls()).toContain("texture|SetTexture|nil");
    await s.run("bags[901] = 1; C_Item.GetItemIconByID = nil");
    await s.clearCalls();
    await s.event(`"BAG_UPDATE_DELAYED"`);
    expect((await s.calls()).filter((c) => c.startsWith("MinMaxQuestItemButton|SetAttribute|macrotext|"))).toEqual([]);
  } finally {
    s.close();
  }
});

const ARROW = "MinMaxQuestArrow";
const HOLDER = "MinMaxQuestItemHolder";
const WINDOW = "MinMaxQuestWindow";

it("hides and shows the window, the arrow and the item button together with /mmq", async () => {
  const s = await ui(ITEM_FAKES);
  try {
    expect(await s.visibilityOf(ARROW)).toBe(`${ARROW}|Show`);
    await s.cmd("");
    expect(await s.visibility()).toBe(`${WINDOW}|Show`);
    expect(await s.visibilityOf(ARROW)).toBe(`${ARROW}|Show`);
    expect(await s.visibilityOf(HOLDER)).toBe(`${HOLDER}|Show`);
    await s.cmd("");
    expect(await s.visibility()).toBe(`${WINDOW}|Hide`);
    expect(await s.visibilityOf(ARROW)).toBe(`${ARROW}|Hide`);
    expect(await s.visibilityOf(HOLDER)).toBe(`${HOLDER}|Hide`);
    expect(await s.run("return MinMaxQuestCharDB.hidden")).toBe(true);
    await s.tick();
    expect(await s.visibilityOf(ARROW)).toBe(`${ARROW}|Hide`);
    await s.cmd("");
    expect(await s.visibility()).toBe(`${WINDOW}|Show`);
    expect(await s.visibilityOf(ARROW)).toBe(`${ARROW}|Show`);
    expect(await s.visibilityOf(HOLDER)).toBe(`${HOLDER}|Show`);
    expect(await s.run("return MinMaxQuestCharDB.hidden")).toBe(false);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("hides everything with the eye button, keeps it hidden after a reload and /mmq brings it back", async () => {
  const s = await ui(ITEM_FAKES);
  try {
    await s.cmd("");
    expect(await s.calls()).toContain("MinMaxQuestEye|SetSize|14|14");
    expect(await s.calls()).toContain("texture|SetTexture|Interface\\AddOns\\MinMaxQuest\\media\\eye.tga");
    await s.click("MinMaxQuestEye");
    expect(await s.visibility()).toBe(`${WINDOW}|Hide`);
    expect(await s.visibilityOf(ARROW)).toBe(`${ARROW}|Hide`);
    expect(await s.visibilityOf(HOLDER)).toBe(`${HOLDER}|Hide`);
    expect(await s.run("return MinMaxQuestCharDB.hidden")).toBe(true);
  } finally {
    s.close();
  }
  const reloaded = await ui(`${ITEM_FAKES}
MinMaxQuestCharDB = { hidden = true }`);
  try {
    const calls = await reloaded.calls();
    expect(calls).not.toContain(`${ARROW}|Show`);
    expect(calls).not.toContain(`${HOLDER}|Show`);
    expect(calls).not.toContain(`${WINDOW}|Show`);
    await reloaded.cmd("");
    expect(await reloaded.visibility()).toBe(`${WINDOW}|Show`);
    expect(await reloaded.visibilityOf(ARROW)).toBe(`${ARROW}|Show`);
    expect(await reloaded.visibilityOf(HOLDER)).toBe(`${HOLDER}|Show`);
    expect(await reloaded.run("return MinMaxQuestCharDB.hidden")).toBe(false);
    expect(await reloaded.printed()).toBe("");
  } finally {
    reloaded.close();
  }
});

it("defers the item holder visibility to PLAYER_REGEN_ENABLED when hidden in combat", async () => {
  const s = await ui(ITEM_FAKES);
  try {
    await s.cmd("");
    await s.clearCalls();
    await s.run("inCombat = true");
    await s.cmd("");
    expect(await s.visibility()).toBe(`${WINDOW}|Hide`);
    expect(await s.visibilityOf(ARROW)).toBe(`${ARROW}|Hide`);
    expect((await s.calls()).filter((c) => SECURE_CALL.test(c))).toEqual([]);
    await s.run("inCombat = false");
    await s.event(`"PLAYER_REGEN_ENABLED"`);
    expect(await s.visibilityOf(HOLDER)).toBe(`${HOLDER}|Hide`);
    await s.run("inCombat = true");
    await s.clearCalls();
    await s.cmd("");
    expect((await s.calls()).filter((c) => SECURE_CALL.test(c))).toEqual([]);
    await s.run("inCombat = false");
    await s.event(`"PLAYER_REGEN_ENABLED"`);
    expect(await s.visibilityOf(HOLDER)).toBe(`${HOLDER}|Show`);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("never draws an outline or grip around the arrow", async () => {
  const s = await ui();
  const drawn = `local n = 0 for _, r in ipairs(layout) do if r.parent == "${ARROW}" and (r.colored or r.text == "::") then n = n + 1 end end return n`;
  try {
    expect(await s.run(drawn)).toBe(0);
    expect(await s.run(`return scripts["${ARROW}.OnEnter"] == nil`)).toBe(true);
    await s.run(`scripts["${ARROW}.OnDragStart"](nil)`);
    await s.run(`scripts["${ARROW}.OnDragStop"](nil)`);
    expect(await s.run(drawn)).toBe(0);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("forces the arrow and the window visible while placing the arrow", async () => {
  const s = await ui(ITEM_FAKES);
  try {
    await s.cmd("");
    await s.cmd("");
    expect(await s.run("return MinMaxQuestCharDB.hidden")).toBe(true);
    await s.cmd("arrow move");
    expect(await s.run("return MinMaxQuestCharDB.hidden")).toBe(false);
    expect(await s.visibility()).toBe(`${WINDOW}|Show`);
    expect(await s.visibilityOf(ARROW)).toBe(`${ARROW}|Show`);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("does not redraw the open window when unlocking the arrow", async () => {
  const s = await ui();
  try {
    await s.cmd("");
    await s.cmd("arrow lock");
    await s.clearCalls();
    await s.cmd("arrow move");
    expect((await s.calls()).filter((c) => c.startsWith(`${WINDOW}|SetSize`))).toEqual([]);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

const pinned = async (s: Awaited<ReturnType<typeof ui>>) => (await s.run("return MinMaxQuestCharDB.pinnedQuestId")) as number | null;

it("pins a quest by clicking its Completion line, unpins on a second click, and ignores section headers", async () => {
  const s = await ui();
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabcompletion");
    await s.click("MinMaxQuestCompletionLine1");
    expect(await pinned(s)).toBeNull();
    await s.click("MinMaxQuestCompletionLine2");
    expect([100, 101]).toContain(await pinned(s));
    expect(await s.visibilityOf("MinMaxQuestCompletionUnpin")).toBe("MinMaxQuestCompletionUnpin|Show");
    await s.click("MinMaxQuestCompletionLine2");
    expect(await pinned(s)).toBeNull();
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("pins the focus quest when an Access entry expands and unpins it on collapse", async () => {
  const s = await accessTab(`C_QuestLog.GetTitleForQuestID = function(id) return "Client " .. id end`);
  try {
    await s.click("MinMaxQuestAccessRow1");
    expect(await pinned(s)).toBeNull();
    await s.click(RAID_ROW);
    const focus = await pinned(s);
    expect(RAID.steps.filter((step) => step.kind === "quest" || step.kind === "pickUp").map((step) => step.ref)).toContain(focus);
    await s.click(RAID_ROW);
    expect(await pinned(s)).toBeNull();
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("toggles the pin of a quest step line in the Access tab", async () => {
  const s = await accessTab(`C_QuestLog.GetTitleForQuestID = function(id) return "Client " .. id end`);
  try {
    await s.click("MinMaxQuestAccessRow1");
    await s.click(RAID_ROW);
    await s.run("MinMaxQuestCharDB.pinnedQuestId = nil");
    const questAt = visibleSteps(RAID, 1).findIndex((step) => step.kind === "quest" || step.kind === "pickUp");
    const row = `MinMaxQuestAccessRow${3 + RAID_AT + questAt}`;
    await s.click(row);
    expect(await pinned(s)).toBe(visibleSteps(RAID, 1)[questAt].ref);
    await s.click(row);
    expect(await pinned(s)).toBeNull();
  } finally {
    s.close();
  }
});

it("pins the quest of a Next row, unpins on a second click and from the current step row", async () => {
  const s = await routeTab();
  try {
    const rows = ["MinMaxQuestNextRow1", "MinMaxQuestNextRow2", "MinMaxQuestNextRow3"];
    let pickedRow: string | null = null;
    for (const row of rows) {
      await s.click(row);
      if ((await pinned(s)) != null) {
        pickedRow = row;
        break;
      }
    }
    expect(pickedRow).not.toBeNull();
    await s.click(pickedRow ?? "");
    expect(await pinned(s)).toBeNull();
    await s.click(pickedRow ?? "");
    expect(await pinned(s)).not.toBeNull();
    await s.click("MinMaxQuestCurrentRow");
    expect(await pinned(s)).toBeNull();
    await s.click("MinMaxQuestCurrentRow");
    expect(await pinned(s)).toBeNull();
    expect(await s.printed()).not.toMatch(/attempt|error/i);
  } finally {
    s.close();
  }
});

const QUEST_LOG_FAKES = `
quests[100].finishedBy = { { 500 } }
objectives[100] = { { finished = true } }
logQuests = { 100 }
gamepad = false
InputUtil = { IsGamepadUIEnabled = function() return gamepad end }
opened = {}
C_QuestLog.SetSelectedQuest = function(id) table.insert(opened, "select|" .. id) end
C_Map.OpenWorldMap = function(map) table.insert(opened, "map|" .. map) end
GetQuestUiMapID = function(id) if id == 100 then return 1440 end return 0 end
`;

async function completionTab(setup = "") {
  const s = await ui(QUEST_LOG_FAKES + setup);
  await s.cmd("");
  await s.click("MinMaxQuestTabcompletion");
  const rightClick = (name: string) => s.run(`scripts["${name}.OnClick"](nil, "RightButton")`);
  const opened = async () => (await s.run(`local s = table.concat(opened, ";"); opened = {}; return s`)) as string;
  const lineQuest = () => s.run("return MinMaxQuestCharDB.pinnedQuestId") as Promise<number | null>;
  // The first line holding a quest, found by pinning it, then unpinned again.
  const questLine = async (): Promise<{ row: string; questId: number }> => {
    for (let i = 1; i <= 6; i++) {
      const row = `MinMaxQuestCompletionLine${i}`;
      await s.click(row);
      const questId = await lineQuest();
      if (questId != null) {
        await s.run("MinMaxQuestCharDB.pinnedQuestId = nil");
        return { row, questId };
      }
    }
    throw new Error("no quest line");
  };
  return { ...s, rightClick, opened, lineQuest, questLine };
}

it("listens to both mouse buttons on quest rows", async () => {
  const s = await routeTab();
  try {
    await s.click("MinMaxQuestTabcompletion");
    const calls = await s.calls();
    for (const row of ["MinMaxQuestCompletionLine1", "MinMaxQuestNextRow1", "MinMaxQuestCurrentRow"]) {
      expect(calls).toContain(`${row}|RegisterForClicks|LeftButtonUp|RightButtonUp`);
    }
  } finally {
    s.close();
  }
});

it("opens the map's quest log on a Completion line's quest with a right click and still pins with a left click", async () => {
  const s = await completionTab();
  try {
    await s.rightClick("MinMaxQuestCompletionLine1");
    expect(await s.opened()).toBe("");
    const { row, questId } = await s.questLine();
    expect([100, 101]).toContain(questId);
    await s.rightClick(row);
    expect(await s.opened()).toBe(`select|${questId};map|${questId === 100 ? 1440 : 1429}`);
    expect(await s.lineQuest()).toBeNull();
    await s.click(row);
    expect(await s.lineQuest()).toBe(questId);
    await s.run("GetQuestUiMapID = function() return 0 end");
    await s.rightClick(row);
    expect(await s.opened()).toBe(`select|${questId};map|1429`);
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("prints a chat line instead of opening the quest log for a quest outside the log, in combat or in controller mode", async () => {
  const s = await completionTab();
  try {
    const { row } = await s.questLine();
    await s.run("inCombat = true");
    await s.rightClick(row);
    expect(await s.printed()).toBe("MinMaxQuest: can't open the quest log in combat");
    await s.run("inCombat = false; gamepad = true");
    await s.rightClick(row);
    expect(await s.printed()).toBe("MinMaxQuest: open the quest log with your controller");
    await s.run("gamepad = false; logQuests = {}");
    await s.event(`"QUEST_LOG_UPDATE"`);
    await s.tick();
    const outside = await s.questLine();
    await s.rightClick(outside.row);
    expect(await s.printed()).toMatch(/^MinMaxQuest: (Test Quest|Second) is not in your quest log$/);
    expect(await s.opened()).toBe("");
  } finally {
    s.close();
  }
});

it("reports a client without the quest log APIs instead of failing", async () => {
  const s = await completionTab("C_QuestLog.SetSelectedQuest = nil; C_Map.OpenWorldMap = nil");
  try {
    const { row } = await s.questLine();
    await s.rightClick(row);
    expect(await s.printed()).toBe("MinMaxQuest: this client can't open the quest log on a quest");
    await s.click(row);
    expect([100, 101]).toContain(await s.lineQuest());
  } finally {
    s.close();
  }
});

const OVERLAY = "MinMaxQuestQuestLogButton";
const TITLES = `
named = function(name) return setmetatable({}, { __tostring = function() return name end }) end
QuestLogQuests_GetQuestButton = function(id) return named("Title" .. id) end
IsModifiedClick = function() return false end
`;

async function coveredLine(setup = "") {
  const s = await completionTab(TITLES + setup);
  const line = await s.questLine();
  await s.run(`scripts["${line.row}.OnEnter"]()`);
  const press = (mouse: string, down = false) => s.run(`scripts["${OVERLAY}.PreClick"](nil, "${mouse}", ${down})`);
  const action = async () => [await s.last(`${OVERLAY}|SetAttribute|type|`), await s.last(`${OVERLAY}|SetAttribute|clickbutton|`)];
  return { ...s, ...line, press, action };
}

it("shows a right-clicked quest's details through Blizzard's own title in the map's quest log", async () => {
  const s = await coveredLine();
  try {
    expect(await s.run(`return templates.${OVERLAY}`)).toBe("SecureActionButtonTemplate");
    const calls = await s.calls();
    expect(calls).toContain(`${OVERLAY}|SetAttribute|useOnKeyDown|false`);
    expect(calls.some((c) => c.startsWith(`${OVERLAY}|SetAllPoints|`))).toBe(true);
    await s.press("RightButton", true);
    expect(await s.opened()).toBe("");
    await s.press("RightButton");
    expect(await s.opened()).toBe(`select|${s.questId};map|${s.questId === 100 ? 1440 : 1429}`);
    expect(await s.action()).toEqual([`${OVERLAY}|SetAttribute|type|click`, `${OVERLAY}|SetAttribute|clickbutton|Title${s.questId}`]);
    await s.press("LeftButton");
    expect(await s.action()).toEqual([`${OVERLAY}|SetAttribute|type|nil`, `${OVERLAY}|SetAttribute|clickbutton|nil`]);
    expect(await s.lineQuest()).toBe(s.questId);
  } finally {
    s.close();
  }
});

it("falls back to the quest's header in Blizzard's tracker, and clicks nothing without either", async () => {
  const s = await coveredLine(`
QuestLogQuests_GetQuestButton = function() return nil end
headers = true
QuestObjectiveTracker = { GetExistingBlock = function(self, id) if headers then return { HeaderButton = named("Header" .. id) } end end }
CampaignQuestObjectiveTracker = { GetExistingBlock = function() return nil end }
`);
  try {
    await s.press("RightButton");
    expect(await s.action()).toEqual([`${OVERLAY}|SetAttribute|type|click`, `${OVERLAY}|SetAttribute|clickbutton|Header${s.questId}`]);
    await s.run("headers = false");
    await s.press("RightButton");
    expect(await s.action()).toEqual([`${OVERLAY}|SetAttribute|type|nil`, `${OVERLAY}|SetAttribute|clickbutton|nil`]);
  } finally {
    s.close();
  }
});

it("keeps the secure button off rows in combat and leaves the row's own chat line for a quest outside the log", async () => {
  const s = await completionTab(TITLES + "inCombat = true");
  try {
    const { row } = await s.questLine();
    await s.run(`scripts["${row}.OnEnter"]()`);
    expect(await s.run(`return templates.${OVERLAY} == nil`)).toBe(true);
    await s.run("inCombat = false; logQuests = {}");
    await s.event(`"QUEST_LOG_UPDATE"`);
    await s.tick();
    const outside = await s.questLine();
    await s.run(`scripts["${outside.row}.OnEnter"]()`);
    await s.run(`scripts["${OVERLAY}.PreClick"](nil, "RightButton", false)`);
    expect(await s.printed()).toMatch(/is not in your quest log$/);
    expect(await s.opened()).toBe("");
    expect(await s.last(`${OVERLAY}|SetAttribute|type|`)).toBe(`${OVERLAY}|SetAttribute|type|nil`);
  } finally {
    s.close();
  }
});

it("opens the quest log from a Next row with a right click without pinning", async () => {
  const s = await routeTab();
  try {
    await s.printed();
    let said = "";
    for (const row of ["MinMaxQuestNextRow1", "MinMaxQuestNextRow2", "MinMaxQuestNextRow3"]) {
      await s.run(`scripts["${row}.OnClick"](nil, "RightButton")`);
      said = await s.printed();
      if (said !== "") break;
    }
    expect(said).toMatch(/^MinMaxQuest: .+ is not in your quest log$/);
    expect(await pinned(s)).toBeNull();
  } finally {
    s.close();
  }
});

it("unpins the focus quest of the entry it leaves when another Access entry expands, even one without a focus quest", async () => {
  const keys = entriesFor("A").filter((entry) => entry.group === "key");
  const from = keys.findIndex((entry) => entryQuests(entry, 1).length > 0 && keys[keys.indexOf(entry) + 1] != null && entryQuests(keys[keys.indexOf(entry) + 1], 1).length === 0);
  const s = await accessTab(`C_QuestLog.GetTitleForQuestID = function(id) return "Client " .. id end`);
  try {
    await s.click("MinMaxQuestAccessRow2");
    await s.click(`MinMaxQuestAccessRow${3 + from}`);
    expect(await s.run("return MinMaxQuestCharDB.expandedChain")).toBe(keys[from].id);
    expect(await pinned(s)).not.toBeNull();
    await s.click(`MinMaxQuestAccessRow${3 + from + visibleSteps(keys[from], 1).length + 2}`);
    expect(await s.run("return MinMaxQuestCharDB.expandedChain")).toBe(keys[from + 1].id);
    expect(await pinned(s)).toBeNull();
  } finally {
    s.close();
  }
});

const GROUP_SETUP = `
quests[100].zoneOrSort = 1581
logQuests = { 100, 101 }
C_Map.GetAreaInfo = function(id) if id == 1581 then return "The Deadmines" elseif id == 12 then return "Elwynn Forest" end end
Enum.QuestTag = { Group = 1 }
C_QuestLog.GetQuestTagInfo = function(id) if id == 101 then return { tagID = 1, isElite = false } end end
searches = {}
C_LFGList = { Search = function(category, filter, preferred, languages, crossFaction, advanced, activities)
  searches[#searches + 1] = category .. ":" .. table.concat(activities, ",")
end }
chatText = nil
ChatFrame_OpenChat = function(text) chatText = text end
LFDMicroButton = {}
lfgShown = false
browseVisible = false
LFGParentFrame = { IsShown = function() return lfgShown end, BrowsingTab = { name = "BrowsingTab" } }
LFGBrowseFrame = { IsVisible = function() return browseVisible end, HookScript = function(_, event, fn) browseOnShow = fn end }
`;

it("lists dungeon and group quests in the Group tab and searches the group finder for them", async () => {
  const s = await ui(GROUP_SETUP);
  try {
    await s.cmd("");
    await s.click("MinMaxQuestTabgroup");
    expect(await s.run("return MinMaxQuestCharDB.tab")).toBe("group");
    expect(await s.run("return MinMaxQuestCharDB.activeMode")).toBe("quest");
    const texts = await s.texts();
    for (const line of ["Group", "Dungeons", "The Deadmines", "Test Quest", "Elite quests", "Second"]) expect(texts).toContain(line);

    await s.run(`scripts["MinMaxQuestGroupRow2Find.OnEnter"]()`);
    expect(await s.run(`return templates["MinMaxQuestGroupFinder"]`)).toBe("SecureActionButtonTemplate");
    expect(await s.visibilityOf("MinMaxQuestGroupFinder")).toBe("MinMaxQuestGroupFinder|Show");
    await s.run(`scripts["MinMaxQuestGroupFinder.PreClick"](nil, "LeftButton", true)`);
    expect(await s.last("MinMaxQuestGroupFinder|SetAttribute|macrotext")).toBe(
      "MinMaxQuestGroupFinder|SetAttribute|macrotext|/click LFDMicroButton\n/click MinMaxQuestGroupFinderBrowse",
    );
    await s.run(`browseVisible = true; scripts["MinMaxQuestGroupFinder.PostClick"](nil, "LeftButton", true)`);
    expect(await s.run("return #searches")).toBe(0);
    await s.run(`scripts["MinMaxQuestGroupFinder.PostClick"](nil, "LeftButton", false)`);
    expect(await s.run("return searches[1]")).toBe("2:799");

    await s.run(`lfgShown = true; browseVisible = false; scripts["MinMaxQuestGroupRow5Find.OnEnter"]()`);
    await s.run(`scripts["MinMaxQuestGroupFinder.PreClick"](nil, "LeftButton", true)`);
    expect(await s.last("MinMaxQuestGroupFinder|SetAttribute|macrotext")).toBe("MinMaxQuestGroupFinder|SetAttribute|macrotext|/click MinMaxQuestGroupFinderBrowse");
    await s.run(`scripts["MinMaxQuestGroupFinder.PostClick"](nil, "LeftButton", false)`);
    expect(await s.run("return #searches")).toBe(1);
    expect(await s.printed()).toBe("MinMaxQuest: Search sent: open the Browse tab of the group finder.");
    await s.run("browseOnShow()");
    expect(await s.run("return searches[2]")).toBe("116:853");

    await s.run(`scripts["MinMaxQuestGroupFinder.PostClick"](nil, "RightButton", false)`);
    expect(await s.run("return chatText")).toBe("LFG Second (Elwynn Forest)");

    await s.run(`inCombat = true; scripts["MinMaxQuestEvents.OnEvent"](nil, "PLAYER_REGEN_DISABLED")`);
    await s.clearCalls();
    await s.run(`scripts["MinMaxQuestGroupRow2Find.OnEnter"]()`);
    expect(await s.last("GameTooltip|SetText")).toBe("GameTooltip|SetText|Not in combat: the group finder opens out of combat.");
    expect(await s.visibilityOf("MinMaxQuestGroupFinder")).toBeUndefined();
    await s.run(`scripts["MinMaxQuestGroupRow2Find.OnClick"](nil, "LeftButton")`);
    expect(await s.run("return chatText")).toBe("LFG The Deadmines: Test Quest");
    expect(await s.printed()).toBe("");
  } finally {
    s.close();
  }
});

it("opens the Group tab inside a dungeon with its objectives and a map button instead of the group finder", async () => {
  const s = await ui(`${GROUP_SETUP}
objectives[100] = { { finished = false, text = "Defias slain: 2/5" } }
OpenMapAPI = { RegisterDungeonSection = function() end }
mapToggles = 0
ToggleWorldMap = function() mapToggles = mapToggles + 1 end
WorldMapFrame.IsShown = function() return false end`);
  try {
    await s.cmd("");
    expect(await s.run("return MinMaxQuestCharDB.tab")).not.toBe("group");
    await s.run(`instance = { 36, "The Deadmines" }`);
    await s.event(`"PLAYER_ENTERING_WORLD"`);
    await s.clearCalls();
    await s.tick();
    expect(await s.run("return MinMaxQuestCharDB.tab")).toBe("group");
    expect(await s.texts()).toContain("Defias slain: 2/5");
    expect(await s.visibilityOf("MinMaxQuestGroupRow2Map")).toBe("MinMaxQuestGroupRow2Map|Show");
    expect(await s.visibilityOf("MinMaxQuestGroupRow2Find")).toBe("MinMaxQuestGroupRow2Find|Hide");
    await s.click("MinMaxQuestGroupRow2Map");
    expect(await s.run("return mapToggles")).toBe(1);
    await s.run(`inCombat = true`);
    await s.click("MinMaxQuestGroupRow2Map");
    expect(await s.run("return mapToggles")).toBe(1);
    expect(await s.printed()).toBe("MinMaxQuest: Not in combat: the map opens out of combat.");
  } finally {
    s.close();
  }
});
