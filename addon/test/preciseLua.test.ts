import { performance } from "node:perf_hooks";
import { beforeAll, expect, it } from "vitest";
import type { WorldPos } from "../src/core/geometry";
import { PRECISE } from "../precise/data";
import { PASSAGES } from "../src/data/generated/passages";
import { TRAVEL } from "../src/data/generated/travel";
import { AIM_GROW_CELLS } from "../src/game/routing";
import { coreRegions } from "../src/travel/passageCore";
import { decodeRow } from "../src/travel/passageRows";
import { createPassages } from "../src/travel/passages";
import { checkPrecise, createRegionWalk, MAX_TARGET_CELLS } from "../src/travel/regionWalk";
import { loggedIn, preciseAddon, STORED_PRECISE } from "./helpers/fakeGame";

// Spec §8: precise − light per refresh, on cold refreshes (first refresh at a position), and Lua memory.
const MAX_MEDIAN_MS = 5;
const MAX_WORST_MS = 16;
const MAX_MEMORY_MB = 15;
// Time budgets are the dev machine's, times the light refresh speed ratio of the machine that runs them (never below 1).
// DEV_LIGHT_MS: median light refresh on the panel's positions, measured 2026-11-30 on the dev machine (i7-13700KF) in this file.
const DEV_LIGHT_MS = 3.9;
const MAX_SPEED = 4;
const CALIBRATION_ROUNDS = 3;
const UNSTABLE_SPREAD = 0.3;
// Spec revision 2026-11-30: one grow of the arrow's target field per tick (0.5 s).
const MAX_GROW_MEDIAN_MS = 2;
const MAX_GROW_WORST_MS = 8;
// Ticks that complete a target field: its region is larger than MAX_TARGET_CELLS on the quest log panel's last position.
const AIM_TICKS = Math.ceil(MAX_TARGET_CELLS / AIM_GROW_CELLS) + 2;
const CELL_YARDS = PRECISE.source.cellYards;
// Cells of a region tried, farthest first, for the farthest one a complete field reaches.
const FAR_CANDIDATES = 200;
// Refreshes along a complete field: positions at least this far from its target, this far apart.
const STEADY_POSITIONS = 6;
const STEADY_MIN_YARDS = 300;
const STEADY_SPACING_YARDS = 40;
// Town flight masters (TRAVEL.taxiNodes): Eastern Kingdoms then Kalimdor.
const TOWN_TAXIS = [2, 6, 12, 5, 4, 7, 11, 14, 19, 21, 74, 67, 23, 22, 25, 26, 27, 28, 32, 39, 80, 52, 65, 72];
const LARGEST_PER_CONTINENT: Record<number, number> = { 0: 2, 1: 2, 2991: 1 };
const RUNS = 3;
const REFRESH_SECONDS = 10;
const WARM_STEP_YARDS = 11;
// Goldshire, Elwynn Forest: its region (152, 684 cells) is searched whole; the largest region of continent 0 is not.
const GOLDSHIRE: WorldPos = { continent: 0, x: -9460, y: 62 };
const LOG_QUESTS = 20;
const OBJECTIVES_PER_QUEST = 2;
const LOG_POSITIONS_PER_REGION = 6;
// Fake quest ids and NPC ids of the full quest log, clear of the GAME_FAKES ones.
const FIRST_LOG_QUEST = 9000;
const FIRST_LOG_NPC = 90000;
// GetWorldPosFromMapPos box of the full quest log: map percents 0-100 cover it.
const LOG_BOX = { minX: -16000, minY: -8000, spanX: 20000, spanY: 12000 };

interface Region {
  continent: number;
  region: number;
  cells: WorldPos[];
  centre: WorldPos;
}

interface Measured {
  coldMedian: number;
  coldWorst: number;
  warmMedian: number;
  warmWorst: number;
  memoryMb: number;
  // Lua memory the arrow's complete target field adds, when the panel grows one, and the whole memory 3 ticks before
  // it completes (the field's own decoded rows are dropped once it is complete).
  fieldMb: number;
  growingMb: number;
  // The arrow's aim after the ticks (see AIM_PROBE), when the panel grows one.
  aim: string;
  lines: string[];
}

// Open 16 yd cells of each core region, with the open cell nearest their mean, largest region first.
function coreRegionCells(): Region[] {
  const core = coreRegions(PASSAGES.chokes, PASSAGES.chokeEdges);
  const out: Region[] = [];
  for (const map of PASSAGES.maps) {
    const grid = PRECISE.grids.find((g) => g.continent === map.continent);
    if (grid == null) throw new Error(`no grid for continent ${map.continent}`);
    const cells = new Map<number, WorldPos[]>();
    const chunks = Math.ceil(grid.cols / grid.chunkCols);
    let regionRow: number[] = [];
    for (let row = 0; row < grid.rows.length / chunks; row++) {
      if (row % 2 === 0) regionRow = decodeRow(map.rows[row / 2]);
      const masks = grid.rows.slice(row * chunks, (row + 1) * chunks).flatMap(decodeRow);
      for (let col = 0; col < masks.length; col++) {
        const region = regionRow[Math.floor(col / 2)];
        if (masks[col] < 0 || region < 0 || !core.has(region)) continue;
        const list = cells.get(region) ?? [];
        list.push({ continent: map.continent, x: grid.minX + (row + 0.5) * grid.cellYards, y: grid.minY + (col + 0.5) * grid.cellYards });
        cells.set(region, list);
      }
    }
    for (const [region, list] of cells) {
      const meanX = list.reduce((sum, p) => sum + p.x, 0) / list.length;
      const meanY = list.reduce((sum, p) => sum + p.y, 0) / list.length;
      const gap = (p: WorldPos): number => (p.x - meanX) ** 2 + (p.y - meanY) ** 2;
      const centre = list.reduce((best, p) => (gap(p) < gap(best) ? p : best), list[0]);
      out.push({ continent: map.continent, region, cells: list, centre });
    }
  }
  return out.sort((a, b) => b.cells.length - a.cells.length);
}

function panel(regions: Region[]): { name: string; pos: WorldPos }[] {
  const towns = TOWN_TAXIS.map((id) => {
    const node = TRAVEL.taxiNodes.find((taxi) => taxi.id === id);
    if (node == null) throw new Error(`no taxi node ${id}`);
    return { name: node.name, pos: node.pos };
  });
  const largest = Object.entries(LARGEST_PER_CONTINENT).flatMap(([continent, count]) =>
    regions.filter((r) => r.continent === Number(continent)).slice(0, count).map((r) => ({ name: `region ${r.region} (${r.cells.length} cells)`, pos: r.centre })),
  );
  const extra = TRAVEL.walkPlaces.filter((place) => place.continent === 2991).slice(0, 1).map((pos) => ({ name: "walk place on 2991", pos }));
  return [...towns, ...largest, ...extra];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const PANEL_SETUP = `
UnitPosition = function() return player[1], player[2], 0, player[3] end
player = { 1000, 2000, 0 }
`;

// LOG_QUESTS quests in the log, each with OBJECTIVES_PER_QUEST kill objectives at the given positions, in order.
function questLogSetup(objectives: WorldPos[]): string {
  const lines: string[] = [];
  const log: number[] = [];
  for (let q = 0; q < LOG_QUESTS; q++) {
    const id = FIRST_LOG_QUEST + q;
    const npcs: number[] = [];
    for (let o = 0; o < OBJECTIVES_PER_QUEST; o++) {
      const pos = objectives[q * OBJECTIVES_PER_QUEST + o];
      const npc = FIRST_LOG_NPC + q * OBJECTIVES_PER_QUEST + o;
      npcs.push(npc);
      const px = ((pos.x - LOG_BOX.minX) / LOG_BOX.spanX) * 100;
      const py = ((pos.y - LOG_BOX.minY) / LOG_BOX.spanY) * 100;
      lines.push(`spawns[${npc}] = { [12] = { { ${px}, ${py} } } }`);
    }
    log.push(id);
    lines.push(`quests[${id}] = { name = "Log ${q}", questLevel = 10, requiredLevel = 1, zoneOrSort = 12, startedBy = { { 500 } }, objectives = { { ${npcs.map((npc) => `{ ${npc}, nil, 1 }`).join(", ")} } } }`);
    lines.push(`objectives[${id}] = { ${npcs.map(() => "{ finished = false }").join(", ")} }`);
  }
  return `
${lines.join("\n")}
local ids = { 100, 101, 102 }
for _, id in ipairs({ ${log.join(", ")} }) do table.insert(ids, id) end
LibQuestieDB.Quest.GetAllIds = function() return ids end
logQuests = { ${log.join(", ")} }
-- Map positions converted to world positions, for the check that every objective became a target position.
convertedSpawns = {}
C_Map.GetWorldPosFromMapPos = function(map, v)
  convertedSpawns[string.format("%.3f,%.3f", v.x * 100, v.y * 100)] = true
  return 0, { x = ${LOG_BOX.minX} + v.x * ${LOG_BOX.spanX}, y = ${LOG_BOX.minY} + v.y * ${LOG_BOX.spanY} }
end
`;
}

function spawnKey(pos: WorldPos): string {
  return `${(((pos.x - LOG_BOX.minX) / LOG_BOX.spanX) * 100).toFixed(3)},${(((pos.y - LOG_BOX.minY) / LOG_BOX.spanY) * 100).toFixed(3)}`;
}

const SKIPPED = "refresh skipped";
const NOISE = "printed during the panel:";

// One Lua call per panel run: wasmoon 1.16 corrupts its state after about 60 async doString calls that return values.
// Each refresh must run (raceCalls counts full refreshes, see gameLua.test.ts); anything printed outside the profile
// command, such as a precise report or an error, is returned on the last line.
const REFRESH_FUNCTIONS = `
local out = {}
local noise = {}
local function drain()
  for _, line in ipairs(printed) do table.insert(noise, line) end
  printed = {}
end
local function refresh(p)
  player = p
  now = now + ${REFRESH_SECONDS}
  local before = raceCalls
  ticker()
  local ran = raceCalls > before
  drain()
  SlashCmdList.MMQ("debug prof")
  local line = table.concat(printed, "|") .. (ran and "" or "|${SKIPPED}")
  printed = {}
  return line
end
`;

// Test-only: the routing's aim, read through the debug library (ticker's game, its routing, tickAim's aim). A rename
// in main.ts or routing.ts fails it loudly. aimState() is "none", or "complete" / "growing" then ",reached".
const AIM_PROBE = `
local function upvalueOf(fn, wanted)
  local i = 1
  while true do
    local name, value = debug.getupvalue(fn, i)
    if name == nil then error("no upvalue " .. wanted) end
    if name == wanted then return value end
    i = i + 1
  end
end
function currentAim()
  return upvalueOf(upvalueOf(upvalueOf(ticker, "started").quests, "routing").tickAim, "aim")
end
function aimState()
  local aim = currentAim()
  if aim == nil then return "none" end
  return (aim.complete and "complete" or "growing") .. (aim.reached and ",reached" or "")
end
`;

function panelRun(positions: WorldPos[]): string {
  const list = positions.map((pos) => `{ ${pos.x}, ${pos.y}, ${pos.continent} }`).join(", ");
  return `
${REFRESH_FUNCTIONS}
drain()
for i, p in ipairs({ ${list} }) do
  local cold = refresh(p)
  out[i] = cold .. "#" .. refresh({ p[1] + ${WARM_STEP_YARDS}, p[2], p[3] })
end
table.insert(out, "${NOISE}" .. table.concat(noise, " // "))
return table.concat(out, "\\n")
`;
}

// Every refresh ran, nothing was printed, and only the precise session runs precise.
function expectClean(lines: string[], precise: boolean, positions: { name: string }[]): void {
  expect(lines[lines.length - 1]).toBe(NOISE);
  for (let i = 0; i < positions.length; i++) {
    expect(lines[i], positions[i].name).not.toContain(SKIPPED);
    const [cold, warm] = lines[i].split("#");
    for (const line of [cold, warm]) {
      if (precise) expect(line, positions[i].name).toMatch(/precise: loaded in [\d.]+ ms/);
      else expect(line, positions[i].name).not.toContain("precise:");
    }
  }
}

function refreshMs(line: string): number {
  const match = /refresh: last ([\d.]+) ms/.exec(line);
  if (match == null) throw new Error(`no refresh profile in ${line}`);
  return Number(match[1]);
}

// aimTicks: ticks without a refresh at the last position, growing the arrow's target field before the memory is read.
async function measure(positions: { name: string; pos: WorldPos }[], setup: string, expectedSpawns: string[], aimTicks: number): Promise<Measured> {
  const light = await loggedIn(PANEL_SETUP + setup);
  const precise = await loggedIn(PANEL_SETUP + setup + STORED_PRECISE + preciseAddon());
  try {
    for (const s of [light, precise]) {
      s.global("hrtimeMs", () => performance.now());
      await s.run("debugprofilestop = hrtimeMs");
    }
    const code = panelRun(positions.map((p) => p.pos));
    const lights: number[][] = positions.map(() => []);
    const colds: number[][] = positions.map(() => []);
    const warms: number[][] = positions.map(() => []);
    for (let run = 0; run < RUNS; run++) {
      const lightLines = String(await light.run(code)).split("\n");
      const preciseLines = String(await precise.run(code)).split("\n");
      expectClean(lightLines, false, positions);
      expectClean(preciseLines, true, positions);
      for (let i = 0; i < positions.length; i++) {
        const [lightCold, lightWarm] = lightLines[i].split("#");
        const [preciseCold, preciseWarm] = preciseLines[i].split("#");
        lights[i].push(refreshMs(lightCold));
        colds[i].push(refreshMs(preciseCold) - refreshMs(lightCold));
        warms[i].push(refreshMs(preciseWarm) - refreshMs(lightWarm));
      }
    }
    for (const s of [light, precise]) {
      const converted = String(await s.run(`local keys = {} for key in pairs(convertedSpawns or {}) do table.insert(keys, key) end return table.concat(keys, ";")`)).split(";");
      expect(expectedSpawns.filter((key) => !converted.includes(key))).toEqual([]);
    }
    const memoryKb = async (s: typeof light) => Number(await s.run(`collectgarbage("collect"); return collectgarbage("count")`));
    const before = await memoryKb(precise);
    const ticks = async (count: number): Promise<void> => {
      for (const s of [light, precise]) await s.run(`for _ = 1, ${count} do ticker() end`);
    };
    await ticks(Math.max(0, aimTicks - 3));
    const growing = await memoryKb(precise);
    await ticks(Math.min(3, aimTicks));
    const after = await memoryKb(precise);
    const aim = aimTicks > 0 ? String(await precise.run(`${AIM_PROBE} return aimState()`)) : "none";
    const lightKb = await memoryKb(light);
    const memoryMb = (after - lightKb) / 1024;
    const cold = colds.map(median);
    const warm = warms.map(median);
    const lines = positions.map((p, i) => `${p.name}: light ${median(lights[i]).toFixed(1)} ms, precise +${cold[i].toFixed(1)} ms, warm +${warm[i].toFixed(1)} ms`);
    return { coldMedian: median(cold), coldWorst: Math.max(...cold), warmMedian: median(warm), warmWorst: Math.max(...warm), memoryMb, fieldMb: (after - before) / 1024, growingMb: (growing - lightKb) / 1024, aim, lines };
  } finally {
    light.close();
    precise.close();
  }
}

function withinBudget(m: Measured): boolean {
  return m.coldMedian <= scaled(MAX_MEDIAN_MS) && m.coldWorst <= scaled(MAX_WORST_MS) && m.memoryMb <= MAX_MEMORY_MB && m.growingMb <= MAX_MEMORY_MB;
}

// CI noise: the whole panel gets one retry before the budget fails.
async function measureWithRetry(name: string, positions: { name: string; pos: WorldPos }[], setup = "", expectedSpawns: string[] = [], aimTicks = 0): Promise<Measured> {
  let measured = await measure(positions, setup, expectedSpawns, aimTicks);
  if (!withinBudget(measured)) measured = await measure(positions, setup, expectedSpawns, aimTicks);
  measured.lines.forEach((line) => console.log(`${name} | ${line}`));
  console.log(
    `${name}: cold median ${measured.coldMedian.toFixed(1)} ms, worst ${measured.coldWorst.toFixed(1)} ms; warm median ${measured.warmMedian.toFixed(1)} ms, worst ${measured.warmWorst.toFixed(1)} ms; Lua memory +${measured.memoryMb.toFixed(2)} MB (target field after ${aimTicks} ticks +${measured.fieldMb.toFixed(2)} MB; +${measured.growingMb.toFixed(2)} MB 3 ticks before); limits: median ${scaled(MAX_MEDIAN_MS).toFixed(1)} ms, worst ${scaled(MAX_WORST_MS).toFixed(1)} ms, memory ${MAX_MEMORY_MB} MB`,
  );
  return measured;
}

function expectWithinBudget(m: Measured): void {
  expect(m.coldMedian).toBeLessThanOrEqual(scaled(MAX_MEDIAN_MS));
  expect(m.coldWorst).toBeLessThanOrEqual(scaled(MAX_WORST_MS));
  expect(m.memoryMb).toBeLessThanOrEqual(MAX_MEMORY_MB);
  expect(m.growingMb).toBeLessThanOrEqual(MAX_MEMORY_MB);
}

const regions = coreRegionCells();
const lightPassages = createPassages(PASSAGES, TRAVEL.walkPlaces);

// Factor applied to every time budget, set by the calibration.
let speed = 1;
const scaled = (ms: number): number => ms * speed;

// Median of the light session's cold refreshes over the panel, per round: the machine's speed.
async function calibrate(): Promise<void> {
  const positions = panel(regions);
  const light = await loggedIn(PANEL_SETUP);
  try {
    light.global("hrtimeMs", () => performance.now());
    await light.run("debugprofilestop = hrtimeMs");
    const code = panelRun(positions.map((p) => p.pos));
    const rounds: number[] = [];
    for (let run = 0; run < CALIBRATION_ROUNDS; run++) {
      const lines = String(await light.run(code)).split("\n");
      expectClean(lines, false, positions);
      rounds.push(median(positions.map((_, i) => refreshMs(lines[i].split("#")[0]))));
    }
    const lightMs = median(rounds);
    const spread = (Math.max(...rounds) - Math.min(...rounds)) / lightMs;
    speed = Math.max(1, lightMs / DEV_LIGHT_MS);
    console.log(`calibration rounds: ${rounds.map((ms) => ms.toFixed(3)).join(", ")} ms${spread > UNSTABLE_SPREAD ? ` (unstable: spread ${(spread * 100).toFixed(0)}%, the median of the rounds is used)` : ""}`);
    console.log(`calibration: light median ${lightMs.toFixed(3)} ms vs dev ${DEV_LIGHT_MS} ms, budgets × ${speed.toFixed(2)}`);
    if (speed > MAX_SPEED) throw new Error(`machine too slow to judge the budgets (light ${lightMs.toFixed(3)} ms vs dev ${DEV_LIGHT_MS} ms)`);
  } finally {
    light.close();
  }
}

beforeAll(calibrate, 120000);

it("precise refresh overhead and memory on a panel of real positions", { timeout: 600000 }, async () => {
  const positions = panel(regions);
  expect(positions).toHaveLength(30);
  expectWithinBudget(await measureWithRetry("panel", positions));
});

// The full quest log: objectives far out in Elwynn and in the largest region of continent 0, the player near their centres.
function questLog(): { positions: { name: string; pos: WorldPos }[]; setup: string; spawns: string[] } {
  const elwynn = regions.find((r) => r.region === lightPassages.regionAt(GOLDSHIRE));
  const largest = regions.find((r) => r.continent === 0);
  if (elwynn == null || largest == null) throw new Error("no Goldshire or continent 0 region");
  const farthest = (r: Region, count: number): WorldPos[] => {
    const gap = (p: WorldPos): number => (p.x - r.centre.x) ** 2 + (p.y - r.centre.y) ** 2;
    const sorted = [...r.cells].sort((a, b) => gap(b) - gap(a));
    return Array.from({ length: count }, (_, k) => sorted[Math.floor((k * sorted.length) / (count * 4))]);
  };
  const nearest = (r: Region, count: number): { name: string; pos: WorldPos }[] => {
    const gap = (p: WorldPos): number => (p.x - r.centre.x) ** 2 + (p.y - r.centre.y) ** 2;
    return [...r.cells].sort((a, b) => gap(a) - gap(b)).filter((_, k) => k % 7 === 0).slice(0, LOG_POSITIONS_PER_REGION).map((pos) => ({ name: `region ${r.region}`, pos }));
  };
  const half = (LOG_QUESTS * OBJECTIVES_PER_QUEST) / 2;
  const [inElwynn, inLargest] = [farthest(elwynn, half), farthest(largest, half)];
  const objectives = inElwynn.flatMap((pos, k) => [pos, inLargest[k]]);
  return { positions: [...nearest(elwynn, LOG_POSITIONS_PER_REGION), ...nearest(largest, LOG_POSITIONS_PER_REGION)], setup: questLogSetup(objectives), spawns: objectives.map(spawnKey) };
}

it("precise refresh overhead with a full quest log far in the player's region", { timeout: 600000 }, async () => {
  const log = questLog();
  expect(new Set(log.spawns).size).toBe(LOG_QUESTS * OBJECTIVES_PER_QUEST);
  const measured = await measureWithRetry("full quest log", log.positions, log.setup, log.spawns, AIM_TICKS);
  expectWithinBudget(measured);
  // The memory was read with the arrow's field complete.
  expect(measured.aim).toMatch(/^complete/);
  expect(measured.fieldMb).toBeGreaterThan(0);
});

interface Root {
  name: string;
  pos: WorldPos;
  region: number;
  // Cells of the region by decreasing straight distance from pos, within reach of a complete field: the first one the
  // field reaches is the farthest settled cell pathFrom is timed from.
  far: WorldPos[];
}

interface Grown {
  name: string;
  // Times of the grows that did not complete the field, each settling exactly AIM_GROW_CELLS cells.
  steps: number[];
  pathMs: number | null;
  turns: number;
  pathYards: number;
  // Lua memory of the whole session (KB, after a full GC) at its highest while the field grew, and before it.
  peakKb: number;
  beforeKb: number;
}

const xyz = (p: WorldPos): string => `{ continent = ${p.continent}, x = ${p.x}, y = ${p.y} }`;

// One Lua call: a target field rooted at each position grown to completion, one timed grow per tick, then pathFrom timed
// from its farthest settled cell. A second pass grows each field again with a full GC after every grow and keeps the
// highest memory. Anything printed (a precise report) comes back on the last line.
function growRun(roots: Root[], cells: number): string {
  return `
local regionWalk = mmqRequire("addon.src.travel.regionWalk")
local passages = mmqRequire("addon.src.data.generated.passages").PASSAGES
local walk = regionWalk.createRegionWalk(passages, regionWalk.checkPrecise(MinMaxQuestPreciseData, passages))
local out = {}
local roots = { ${roots.map((r) => `{ ${xyz(r.pos)}, ${r.region}, { ${r.far.map(xyz).join(", ")} } }`).join(", ")} }
for i, root in ipairs(roots) do
  local field = walk:toward(root[1], root[2])
  local steps = {}
  local pathMs, turns, from = -1, -1, 0
  if field ~= nil then
    local done = false
    while not done do
      local started = hrtimeMs()
      done = field:grow(${cells})
      local elapsed = hrtimeMs() - started
      if not done then table.insert(steps, string.format("%.4f", elapsed)) end
    end
    for k, cell in ipairs(root[3]) do
      if field:reaches(cell) then
        local started = hrtimeMs()
        local path = field:pathFrom(cell)
        pathMs = hrtimeMs() - started
        turns = path == nil and -1 or #path
        from = k
        break
      end
    end
  end
  out[i] = table.concat(steps, ",") .. "#" .. pathMs .. "#" .. turns .. "#" .. from
end
for i, root in ipairs(roots) do
  collectgarbage("collect")
  local before = collectgarbage("count")
  local peak = before
  local field = walk:toward(root[1], root[2])
  if field ~= nil then
    local done = false
    while not done do
      done = field:grow(${cells})
      collectgarbage("collect")
      peak = math.max(peak, collectgarbage("count"))
    end
  end
  field = nil
  out[i] = out[i] .. "#" .. peak .. "#" .. before
end
table.insert(out, "${NOISE}" .. table.concat(printed, " // "))
return table.concat(out, "\\n")
`;
}

// Both sessions first run the full quest log panel once, so the fields grow on top of its memory.
// baseMb: precise − light Lua memory of the quest log state, before any field.
async function measureGrowth(roots: Root[], cells: number): Promise<{ grown: Grown[]; baseMb: number }> {
  const log = questLog();
  // Both exposed: mmqRequire keeps the bundle's module loaders alive, about 1.2 MB of Lua memory.
  const light = await loggedIn(PANEL_SETUP + log.setup, true);
  const precise = await loggedIn(PANEL_SETUP + log.setup + STORED_PRECISE + preciseAddon(), true);
  try {
    for (const s of [light, precise]) {
      s.global("hrtimeMs", () => performance.now());
      await s.run("debugprofilestop = hrtimeMs");
    }
    const code = panelRun(log.positions.map((p) => p.pos));
    expectClean(String(await light.run(code)).split("\n"), false, log.positions);
    expectClean(String(await precise.run(code)).split("\n"), true, log.positions);
    // One tick, as between refreshes in game: its grow drops the shared rows a refresh left past MAX_DECODED_CHUNKS.
    for (const s of [light, precise]) await s.run("ticker()");
    const memoryKb = async (s: typeof light) => Number(await s.run(`collectgarbage("collect"); return collectgarbage("count")`));
    const baseMb = ((await memoryKb(precise)) - (await memoryKb(light))) / 1024;
    await precise.run("printed = {}");
    const lines = String(await precise.run(growRun(roots, cells))).split("\n");
    expect(lines[lines.length - 1]).toBe(NOISE);
    const grown = roots.map((root, i) => {
      const [steps, pathMs, turns, from, peakKb, beforeKb] = lines[i].split("#");
      const far = root.far[Number(from) - 1];
      return {
        name: root.name,
        steps: steps === "" ? [] : steps.split(",").map(Number),
        pathMs: Number(turns) < 0 ? null : Number(pathMs),
        turns: Number(turns),
        pathYards: far == null ? 0 : Math.hypot(far.x - root.pos.x, far.y - root.pos.y),
        peakKb: Number(peakKb),
        beforeKb: Number(beforeKb),
      };
    });
    return { grown, baseMb };
  } finally {
    light.close();
    precise.close();
  }
}

it("precise target field: one grow per tick, pathFrom and memory, on the panel's regions", { timeout: 600000 }, async () => {
  // Straight distance a complete field may reach on open ground, with margin.
  const reach = 2 * CELL_YARDS * Math.sqrt(MAX_TARGET_CELLS / Math.PI);
  const roots: Root[] = panel(regions).flatMap(({ name, pos }) => {
    const region = regions.find((r) => r.continent === pos.continent && r.region === lightPassages.regionAt(pos));
    if (region == null) return [];
    const gap = (p: WorldPos): number => Math.hypot(p.x - pos.x, p.y - pos.y);
    const within = region.cells.filter((p) => gap(p) <= reach).sort((a, b) => gap(b) - gap(a));
    const every = Math.max(1, Math.floor(within.length / FAR_CANDIDATES));
    return [{ name, pos, region: region.region, far: within.filter((_, k) => k % every === 0) }];
  });
  expect(roots.length).toBeGreaterThanOrEqual(20);
  const stepsOf = (grown: Grown[]) => {
    const timed = grown.filter((g) => g.steps.length > 0);
    return { timed, median: median(timed.map((g) => median(g.steps))), worst: Math.max(...timed.flatMap((g) => g.steps)) };
  };
  // CI noise: one retry, as the refresh panels.
  let measured = await measureGrowth(roots, AIM_GROW_CELLS);
  const first = stepsOf(measured.grown);
  if (first.median > scaled(MAX_GROW_MEDIAN_MS) || first.worst > scaled(MAX_GROW_WORST_MS)) measured = await measureGrowth(roots, AIM_GROW_CELLS);
  const { grown, baseMb } = measured;
  const { timed, median: stepMedian, worst } = stepsOf(grown);
  const paths = grown.flatMap((g) => (g.pathMs == null ? [] : [g.pathMs]));
  // The whole memory with the heaviest field at its highest: the quest log state plus that field.
  const fieldPeakMb = Math.max(...grown.map((g) => g.peakKb - g.beforeKb)) / 1024;
  const peakMb = baseMb + fieldPeakMb;
  grown.forEach((g) =>
    console.log(
      `target field | ${g.name}: ${g.steps.length} grows of ${AIM_GROW_CELLS}, median ${g.steps.length > 0 ? median(g.steps).toFixed(2) : "-"} ms, worst ${g.steps.length > 0 ? Math.max(...g.steps).toFixed(2) : "-"} ms; pathFrom ${g.pathMs == null ? "none" : `${g.pathMs.toFixed(2)} ms, ${g.turns} turns from ${g.pathYards.toFixed(0)} yd`}; field peak +${((g.peakKb - g.beforeKb) / 1024).toFixed(2)} MB`,
    ),
  );
  console.log(
    `target field: grow ${AIM_GROW_CELLS} cells median ${stepMedian.toFixed(2)} ms over ${timed.length} positions, worst ${worst.toFixed(2)} ms; pathFrom median ${median(paths).toFixed(2)} ms, worst ${Math.max(...paths).toFixed(2)} ms over ${paths.length}; Lua memory +${baseMb.toFixed(2)} MB plus the heaviest field at its highest +${fieldPeakMb.toFixed(2)} MB = +${peakMb.toFixed(2)} MB; limits: grow median ${scaled(MAX_GROW_MEDIAN_MS).toFixed(1)} ms, worst ${scaled(MAX_GROW_WORST_MS).toFixed(1)} ms, memory ${MAX_MEMORY_MB} MB`,
  );
  expect(timed.length).toBeGreaterThanOrEqual(10);
  expect(paths.length).toBeGreaterThanOrEqual(20);
  expect(stepMedian).toBeLessThanOrEqual(scaled(MAX_GROW_MEDIAN_MS));
  expect(worst).toBeLessThanOrEqual(scaled(MAX_GROW_WORST_MS));
  expect(peakMb).toBeLessThanOrEqual(MAX_MEMORY_MB);
});

// The full quest log with every objective on one spot of the largest region of continent 0, and positions of that
// region that a complete field rooted there reaches, each with grid turns: refreshes once the arrow follows the field.
function steadyScene(): { target: WorldPos; positions: { name: string; pos: WorldPos }[] } {
  const largest = regions.find((r) => r.continent === 0);
  if (largest == null) throw new Error("no continent 0 region");
  const walk = createRegionWalk(PASSAGES, checkPrecise(PRECISE, PASSAGES));
  const target = largest.centre;
  const field = walk.toward(target, largest.region);
  if (field == null) throw new Error("no target field at the region's centre");
  field.grow(Infinity);
  const gap = (p: WorldPos): number => Math.hypot(p.x - target.x, p.y - target.y);
  const candidates = largest.cells.filter((p) => gap(p) >= STEADY_MIN_YARDS && lightPassages.regionAt(p) === largest.region).sort((a, b) => gap(b) - gap(a));
  const positions: { name: string; pos: WorldPos }[] = [];
  for (const pos of candidates) {
    if (positions.length === STEADY_POSITIONS) break;
    if (positions.some((p) => Math.hypot(p.pos.x - pos.x, p.pos.y - pos.y) < STEADY_SPACING_YARDS)) continue;
    const turns = field.pathFrom(pos);
    if (turns != null && turns.length > 0) positions.push({ name: `${gap(pos).toFixed(0)} yd, ${turns.length} turns`, pos });
  }
  return { target, positions };
}

// One Lua call: a cold refresh at start, AIM_TICKS timed ticks while the player steps 1 yd per tick towards target (a
// walk fetched again runs a new player search), then RUNS rounds of refreshes over round, which ends at start: a
// refresh at the position of the last one would be skipped.
function steadyRun(start: WorldPos, target: WorldPos, round: WorldPos[]): string {
  const length = Math.hypot(target.x - start.x, target.y - start.y);
  const [dx, dy] = [(target.x - start.x) / length, (target.y - start.y) / length];
  const list = round.map((pos) => `{ ${pos.x}, ${pos.y}, ${pos.continent} }`).join(", ");
  return `
${REFRESH_FUNCTIONS}
${AIM_PROBE}
local positions = { ${list} }
drain()
refresh({ ${start.x}, ${start.y}, ${start.continent} })
local ticks = {}
for i = 1, ${AIM_TICKS} do
  player = { ${start.x} + i * ${dx}, ${start.y} + i * ${dy}, ${start.continent} }
  local started = debugprofilestop()
  ticker()
  table.insert(ticks, string.format("%.4f", debugprofilestop() - started))
end
drain()
table.insert(out, table.concat(ticks, ",") .. "#" .. aimState())
for run = 1, ${RUNS} do
  for _, p in ipairs(positions) do
    -- Set again by the walk only when it follows the field.
    local aim = currentAim()
    if aim ~= nil then aim.reached = false end
    table.insert(out, refresh(p) .. "#" .. aimState())
  end
end
table.insert(out, "${NOISE}" .. table.concat(noise, " // "))
return table.concat(out, "\\n")
`;
}

it("precise refresh overhead once the arrow follows a complete target field, and the tick that reaches the player", { timeout: 600000 }, async () => {
  const scene = steadyScene();
  expect(scene.positions).toHaveLength(STEADY_POSITIONS);
  const objectives = Array.from({ length: LOG_QUESTS * OBJECTIVES_PER_QUEST }, () => scene.target);
  const setup = PANEL_SETUP + questLogSetup(objectives);
  const light = await loggedIn(setup);
  const precise = await loggedIn(setup + STORED_PRECISE + preciseAddon());
  try {
    for (const s of [light, precise]) {
      s.global("hrtimeMs", () => performance.now());
      await s.run("debugprofilestop = hrtimeMs");
    }
    const round = [...scene.positions.slice(1), scene.positions[0]];
    const code = steadyRun(scene.positions[0].pos, scene.target, round.map((p) => p.pos));
    const [lightLines, preciseLines] = [String(await light.run(code)).split("\n"), String(await precise.run(code)).split("\n")];
    for (const [lines, isPrecise] of [[lightLines, false], [preciseLines, true]] as const) {
      expect(lines[lines.length - 1]).toBe(NOISE);
      for (const line of lines.slice(1, -1)) {
        expect(line).not.toContain(SKIPPED);
        if (isPrecise) expect(line).toMatch(/precise: loaded in [\d.]+ ms/);
        else expect(line).not.toContain("precise:");
      }
    }
    // Precise: the field was complete after the ticks, and every refresh's walk followed it.
    expect(preciseLines[0].split("#")[1]).toBe("complete,reached");
    for (const line of preciseLines.slice(1, -1)) expect(line.split("#")[1]).toBe("complete,reached");
    const lightTicks = lightLines[0].split("#")[0].split(",").map(Number);
    const preciseTicks = preciseLines[0].split("#")[0].split(",").map(Number);
    const tickExtra = preciseTicks.map((ms, i) => ms - lightTicks[i]);
    const count = round.length;
    const extra = round.map((_, i) => median(Array.from({ length: RUNS }, (_, run) => refreshMs(preciseLines[1 + run * count + i]) - refreshMs(lightLines[1 + run * count + i]))));
    round.forEach((p, i) => console.log(`steady | ${p.name}: precise +${extra[i].toFixed(1)} ms`));
    const reaching = Math.max(...tickExtra);
    console.log(
      `steady: refresh along the field median +${median(extra).toFixed(1)} ms, worst +${Math.max(...extra).toFixed(1)} ms; ticks while growing median +${median(tickExtra).toFixed(2)} ms, worst (the reaching tick) +${reaching.toFixed(2)} ms at tick ${tickExtra.indexOf(reaching) + 1} of ${tickExtra.length}; limits: refresh median ${scaled(MAX_MEDIAN_MS).toFixed(1)} ms, worst ${scaled(MAX_WORST_MS).toFixed(1)} ms, reaching tick ${scaled(MAX_WORST_MS).toFixed(1)} ms`,
    );
    expect(median(extra)).toBeLessThanOrEqual(scaled(MAX_MEDIAN_MS));
    expect(Math.max(...extra)).toBeLessThanOrEqual(scaled(MAX_WORST_MS));
    expect(reaching).toBeLessThanOrEqual(scaled(MAX_WORST_MS));
  } finally {
    light.close();
    precise.close();
  }
});
