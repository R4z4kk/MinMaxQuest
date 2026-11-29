import { performance } from "node:perf_hooks";
import { expect, it } from "vitest";
import type { WorldPos } from "../src/core/geometry";
import { PRECISE } from "../precise/data";
import { PASSAGES } from "../src/data/generated/passages";
import { TRAVEL } from "../src/data/generated/travel";
import { coreRegions } from "../src/travel/passageCore";
import { decodeRow } from "../src/travel/passageRows";
import { createPassages } from "../src/travel/passages";
import { loggedIn, preciseAddon, STORED_PRECISE } from "./helpers/fakeGame";

// Spec §8: precise − light per refresh, on cold refreshes (first refresh at a position), and Lua memory.
const MAX_MEDIAN_MS = 5;
const MAX_WORST_MS = 16;
const MAX_MEMORY_MB = 15;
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
function panelRun(positions: WorldPos[]): string {
  const list = positions.map((pos) => `{ ${pos.x}, ${pos.y}, ${pos.continent} }`).join(", ");
  return `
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

async function measure(positions: { name: string; pos: WorldPos }[], setup: string, expectedSpawns: string[]): Promise<Measured> {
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
    const memoryMb = ((await memoryKb(precise)) - (await memoryKb(light))) / 1024;
    const cold = colds.map(median);
    const warm = warms.map(median);
    const lines = positions.map((p, i) => `${p.name}: light ${median(lights[i]).toFixed(1)} ms, precise +${cold[i].toFixed(1)} ms, warm +${warm[i].toFixed(1)} ms`);
    return { coldMedian: median(cold), coldWorst: Math.max(...cold), warmMedian: median(warm), warmWorst: Math.max(...warm), memoryMb, lines };
  } finally {
    light.close();
    precise.close();
  }
}

function withinBudget(m: Measured): boolean {
  return m.coldMedian <= MAX_MEDIAN_MS && m.coldWorst <= MAX_WORST_MS && m.memoryMb <= MAX_MEMORY_MB;
}

// CI noise: the whole panel gets one retry before the budget fails.
async function measureWithRetry(name: string, positions: { name: string; pos: WorldPos }[], setup = "", expectedSpawns: string[] = []): Promise<Measured> {
  let measured = await measure(positions, setup, expectedSpawns);
  if (!withinBudget(measured)) measured = await measure(positions, setup, expectedSpawns);
  measured.lines.forEach((line) => console.log(`${name} | ${line}`));
  console.log(
    `${name}: cold median ${measured.coldMedian.toFixed(1)} ms, worst ${measured.coldWorst.toFixed(1)} ms; warm median ${measured.warmMedian.toFixed(1)} ms, worst ${measured.warmWorst.toFixed(1)} ms; Lua memory +${measured.memoryMb.toFixed(2)} MB`,
  );
  return measured;
}

function expectWithinBudget(m: Measured): void {
  expect(m.coldMedian).toBeLessThanOrEqual(MAX_MEDIAN_MS);
  expect(m.coldWorst).toBeLessThanOrEqual(MAX_WORST_MS);
  expect(m.memoryMb).toBeLessThanOrEqual(MAX_MEMORY_MB);
}

const regions = coreRegionCells();

it("precise refresh overhead and memory on a panel of real positions", { timeout: 600000 }, async () => {
  const positions = panel(regions);
  expect(positions).toHaveLength(30);
  expectWithinBudget(await measureWithRetry("panel", positions));
});

it("precise refresh overhead with a full quest log far in the player's region", { timeout: 600000 }, async () => {
  const lightPassages = createPassages(PASSAGES, TRAVEL.walkPlaces);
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
  const spawns = objectives.map(spawnKey);
  expect(new Set(spawns).size).toBe(LOG_QUESTS * OBJECTIVES_PER_QUEST);
  const measured = await measureWithRetry("full quest log", [...nearest(elwynn, LOG_POSITIONS_PER_REGION), ...nearest(largest, LOG_POSITIONS_PER_REGION)], questLogSetup(objectives), spawns);
  expectWithinBudget(measured);
});
