import { readFileSync } from "node:fs";
import { createLuaWithWowStubs } from "./wowStubs";

export const GAME_FAKES = `
math.atan2 = math.atan2 or math.atan
printed = {}
routeNotices = {}
print = function(line)
  if string.find(line, "Route data missing", 1, true) then table.insert(routeNotices, line) else table.insert(printed, line) end
end
calls = {}
created = 0
scripts = {}
-- Set to true to keep fades playing; by default an animation with OnFinished finishes as soon as it plays.
FADES_RUN = false
local VALUES = { GetStringWidth = 40, GetLeft = 100, GetTop = 700, GetRight = 156, GetFrameLevel = 1 }
-- Layout state is kept per object. Set CHAR_WIDTH to a number to size GetStringWidth by text length
-- (colour codes dropped, a |T..|t icon counts as two characters); otherwise it stays 40.
CHAR_WIDTH = false
layout = {}
function textWidth(text)
  text = string.gsub(text, "|c%x%x%x%x%x%x%x%x", "")
  text = string.gsub(text, "|r", "")
  text = string.gsub(text, "|T.-|t", "ii")
  text = string.gsub(text, "[\\128-\\191]", "")
  return #text * CHAR_WIDTH
end
local function fake(name)
  name = name or "anon"
  local shown = true
  local rec = { name = name, points = {}, text = "", shown = true }
  layout[#layout + 1] = rec
  return setmetatable({}, {
    __index = function(t, method)
      if method == "__rec" then return rec end
      if method == "GetWidth" then return function() return rec.width end end
      if method == "GetStringWidth" and type(CHAR_WIDTH) == "number" then return function() return textWidth(rec.text) end end
      if method == "SetScript" then
        return function(self, event, fn) scripts[name .. "." .. event] = fn; rec[event] = fn end
      end
      if method == "HookScript" then
        return function(self, event, fn) scripts[name .. "." .. event] = fn end
      end
      if method == "CreateTexture" then return function() created = created + 1; local child = fake("texture"); child.__rec.parent = name; return child end end
      if method == "CreateFontString" then return function() created = created + 1; local child = fake("font"); child.__rec.parent = name; return child end end
      if method == "CreateLine" then return function() created = created + 1; local child = fake("line"); child.__rec.parent = name; return child end end
      if method == "CreateAnimationGroup" then return function() created = created + 1; local child = fake("animgroup"); child.__rec.parent = name; return child end end
      if method == "CreateAnimation" then return function() created = created + 1; return fake("animation") end end
      if method == "IsPlaying" then return function() return rec.playing == true end end
      if method == "IsShown" or method == "IsVisible" then return function() return shown end end
      if VALUES[method] ~= nil then return function() return VALUES[method] end end
      return function(self, ...)
        if method == "Show" then shown = true elseif method == "Hide" then shown = false end
        if method == "Show" or method == "Hide" then rec.shown = shown end
        if method == "Play" then rec.playing = true elseif method == "Stop" then rec.playing = false end
        if method == "Play" and rec.OnFinished ~= nil and not FADES_RUN then rec.playing = false; rec.OnFinished() end
        if method == "SetText" then rec.text = (...) or ""
        elseif method == "SetColorTexture" then rec.colored = true
        elseif method == "SetWidth" then rec.width = (...)
        elseif method == "SetTextColor" then rec.color = string.format("%.2f|%.2f|%.2f", ...)
        elseif method == "SetSize" then rec.width, rec.height = ...
        elseif method == "ClearAllPoints" then rec.points = {}
        elseif method == "SetPoint" then local point, rel, relPoint, x = ...; rec.points[#rec.points + 1] = { point, rel, relPoint, x } end
        local parts = { name, method }
        for i = 1, select("#", ...) do parts[#parts + 1] = tostring((select(i, ...))) end
        calls[#calls + 1] = table.concat(parts, "|")
      end
    end,
  })
end
templates = {}
CreateFrame = function(kind, name, parent, template)
  created = created + 1
  if name ~= nil then templates[name] = template or false end
  return fake(name)
end
UIParent = {}
GetLocale = function() return "enUS" end
MinMaxQuestDB = {}
MinMaxQuestCharDB = {}
reloads = 0
ReloadUI = function() reloads = reloads + 1 end
-- No route file installed: quest mode falls back to completion. QUEST_MODE loads the real one.
MinMaxQuestRoutes = false
now = 100
GetTime = function() return now end
profileMs = 0
debugprofilestop = function() return profileMs end
onTaxi = false
UnitOnTaxi = function() return onTaxi end
UnitIsDeadOrGhost = function() return false end
UnitIsGhost = function() return false end
hearthCount = 1
-- Bag counts and item spells by item id; the hearthstone count stays hearthCount.
bags = {}
itemSpells = {}
-- Like the client, reject a non-number id: a TSTL self argument passed by mistake must fail here too.
function needNumber(api, id) if type(id) ~= "number" then error("bad argument #1 to '" .. api .. "'") end end
C_Item = {
  GetItemCount = function(id) needNumber("GetItemCount", id) if id == 6948 then return hearthCount end return bags[id] or 0 end,
  GetItemSpell = function(id) if itemSpells[id] then return itemSpells[id], 1 end end,
  GetItemIconByID = function(id) return 1000 + id end,
}
-- Earned reputation by faction id; unknown factions return nothing.
reps = {}
-- Known spell ids, for IsPlayerSpell (profession rank spells).
knownSpells = {}
IsPlayerSpell = function(id) needNumber("IsPlayerSpell", id) return knownSpells[id] == true end
C_Reputation = { GetFactionDataByID = function(id) needNumber("GetFactionDataByID", id) if reps[id] then return { name = "F" .. id, currentStanding = reps[id] } end end }
GetFactionInfoByID = function() end
player = { 1000, 2000 }
UnitPosition = function() return player[1], player[2], 0, 0 end
GetPlayerFacing = function() return 0 end
UnitLevel = function() return 10 end
UnitXP = function() return 0 end
raceCalls = 0
UnitRace = function() raceCalls = raceCalls + 1; return "Human", "Human", 1 end
UnitClass = function() return "Warrior", "WARRIOR", 1 end
UnitFactionGroup = function() return "Alliance", "Alliance" end
GetMaxPlayerLevel = function() return 60 end
C_Container = { GetItemCooldown = function() return 0, 0, 1 end }
logQuests = {}
objectives = {}
C_QuestLog = {
  GetAllCompletedQuestIDs = function() return {} end,
  GetNumQuestLogEntries = function() return #logQuests, #logQuests end,
  GetInfo = function(i) return { questID = logQuests[i], isHeader = false } end,
  GetQuestObjectives = function(id) return objectives[id] end,
  IsComplete = function() return false end,
  GetTrivialRange = function() return 5 end,
  GetMaxNumQuestsCanAccept = function() return 20 end,
}
QuestLog_Update = function() end
QuestLogTitle1 = fake("QuestLogTitle1")
QuestLogTitle1.GetID = function() return 1 end
QUESTS_DISPLAYED = 1
hooksecurefunc = function() end
inCombat = false
InCombatLockdown = function() return inCombat end
GameTooltip = fake("GameTooltip")
FauxScrollFrame_GetOffset = function() return 0 end
CreateVector2D = function(x, y) return { x = x, y = y } end
-- Same formula as HereBeDragons-2.0: world (x, y) to the zone's 0-1 coordinates.
local function zoneCoordinates(self, x, y, instance, zone, allowOutOfBounds)
  needNumber("GetZoneCoordinatesFromWorldInstance", zone)
  local data = self.mapData[zone]
  if data == nil or data.instance ~= instance then return nil, nil end
  local zx, zy = (data[3] - x) / data[1], (data[4] - y) / data[2]
  if not allowOutOfBounds and (zx < 0 or zx > 1 or zy < 0 or zy > 1) then return nil, nil end
  return zx, zy
end
LibStub = function(name)
  if name == "HereBeDragons-2.0" then
    return {
      mapData = { [1429] = { 1000, 1000, 1000, 1000, instance = 0, mapType = 3, parent = 0 } },
      GetZoneCoordinatesFromWorldInstance = zoneCoordinates,
    }
  end
  return setmetatable({}, { __index = function() return function() return true end end })
end
C_Map = {
  GetBestMapForUnit = function() return 1429 end,
  GetWorldPosFromMapPos = function(map, v) needNumber("GetWorldPosFromMapPos", map) return 0, { x = 1000 + v.x * 100, y = 2000 + v.y * 100 } end,
}
worldMapId = 1429
mapCanvas = fake("WorldMapCanvas")
mapCanvas.GetWidth = function() return 1000 end
mapCanvas.GetHeight = function() return 1000 end
WorldMapFrame = fake("WorldMapFrame")
WorldMapFrame.GetCanvas = function() return mapCanvas end
WorldMapFrame.GetMapID = function() return worldMapId end
WorldMapFrame.GetPinFrameLevelsManager = function() return { GetValidFrameLevel = function() return 50 end } end
C_Timer = { NewTicker = function(seconds, fn) ticker = fn end }
quests = {
  [100] = { name = "Test Quest", questLevel = 10, requiredLevel = 1, zoneOrSort = 12, startedBy = { { 500 } } },
  [101] = { name = "Second", questLevel = 10, requiredLevel = 1, zoneOrSort = 12, startedBy = { { 501 } } },
  [102] = { name = "Later", questLevel = 11, requiredLevel = 11, zoneOrSort = 12, startedBy = { { 501 } } },
}
spawns = { [500] = { [12] = { { 10, 20 } } }, [501] = { [12] = { { 90, 90 } } } }
objectSpawns = {}
items = {}
zonePrivate = {
  areaIdToUiMapId = "return { [12] = 1429, [14] = 1 }",
  areaIdToUiMapIdOverride = "return { [0] = 0, [14] = 1411 }",
}
LibQuestieDB = {
  RequireContract = function() return true end,
  Enum = { raceMaskById = { [1] = 1 }, classKeys = { WARRIOR = 1 } },
  Quest = {
    GetAllIds = function() return { 100, 101, 102 } end,
    Get = function(id, field) return quests[id] and quests[id][field] end,
  },
  Npc = { Get = function(id, field) if field == "spawns" then return spawns[id] end end },
  Object = { Get = function(id, field) if field == "spawns" then return objectSpawns[id] end end },
  Item = { Get = function(id, field) return items[id] and items[id][field] end },
  ObjectiveFirst = { killCreditObjectiveFirst = {}, objectObjectiveFirst = {}, itemObjectiveFirst = {}, eventObjectiveFirst = {}, spellObjectiveFirst = {} },
  Support = {
    Get = function(name)
      if name == "QuestXP" then return { db = {} } end
      return { private = zonePrivate }
    end,
  },
}
`;

// Level 1 human in quest mode with the real Alliance routes; only the first Elwynn quest and the one unlocking it exist in the fake QuestieDB.
export const QUEST_MODE = `${readFileSync("data/routes/Alliance.lua", "utf8")}
UnitLevel = function() return 1 end
quests[33] = { name = "Wolves Across the Border", questLevel = 2, requiredLevel = 1, startedBy = { { 196 } } }
quests[5261] = { name = "Eagan Peltskinner", questLevel = 1, requiredLevel = 1, startedBy = { { 196 } } }
`;

// The client's global LoadAddOn (C_AddOns without it, as on some clients) runs the real precise bundle, then edit.
export function preciseAddon(edit = ""): string {
  return `
loadCalls = {}
local bundle = [=====[${readFileSync("precise/MinMaxQuest_Precise.lua", "utf8")}]=====]
C_AddOns = {}
LoadAddOn = function(name)
  table.insert(loadCalls, name)
  assert(loadstring(bundle))()
  local data = MinMaxQuestPreciseData
  ${edit}
  return true, nil
end
`;
}

export const STORED_PRECISE = `MinMaxQuestCharDB = { pathing = "precise" }`;

const ENTRY = 'local ____entry = require("addon.src.main", ...)';

// expose: the bundle's modules are reachable from Lua through mmqRequire(name), as main.ts itself gets them.
export async function session(setup = "", expose = false) {
  const lua = await createLuaWithWowStubs();
  await lua.doString(GAME_FAKES + setup);
  const bundle = readFileSync("build/MinMaxQuest.lua", "utf8");
  if (expose && !bundle.includes(ENTRY)) throw new Error("no bundle entry to expose modules from");
  await lua.doString(expose ? bundle.replace(ENTRY, `mmqRequire = require ${ENTRY}`) : bundle);
  return {
    cmd: (command: string) => lua.doString(`SlashCmdList.MMQ("${command}")`),
    tick: () => lua.doString("ticker()"),
    event: (args: string) => lua.doString(`scripts["MinMaxQuestEvents.OnEvent"](nil, ${args})`),
    run: (code: string) => lua.doString(code),
    global: (name: string, value: unknown) => lua.global.set(name, value),
    printed: async () => {
      const out = (await lua.doString(`local s = table.concat(printed, "\\n"); printed = {}; return s`)) as string;
      return out;
    },
    calls: async () => ((await lua.doString(`return table.concat(calls, ";")`)) as string).split(";"),
    clearCalls: () => lua.doString("calls = {}"),
    close: () => lua.global.close(),
  };
}

export async function loggedIn(setup = "", expose = false) {
  const s = await session(setup, expose);
  await s.event(`"PLAYER_LOGIN"`);
  await s.event(`"PLAYER_ENTERING_WORLD"`);
  await s.tick();
  return s;
}
