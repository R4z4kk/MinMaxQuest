import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { WorldPos } from "../../addon/src/core/geometry";
import type { PassagesData } from "../../addon/src/data/generated/passages";
import { passagesStamp } from "../../addon/src/travel/preciseCodec";
import type { PreciseData } from "../../addon/src/travel/preciseData";
import { TRAVEL } from "../../addon/src/data/generated/travel";
import { decodeRow } from "../../addon/src/travel/passageRows";
import { walkPlacesHash } from "../../addon/src/travel/passages";
import { bakePassages, ChokeGraph, type BakeMap, type Baked, type KnownNoGridPath } from "./bake";
import { renderPassages, renderPrecise, renderReport, type ControlCase } from "./emit";
import { fetchNav, NAV_COMMIT } from "./fetch";
import { decodeNavMap } from "./nav";
import { splitRegions, type RegionOptions } from "./regions";

const CACHE_DIR = join("tools", "gen-passages", ".cache");
const OUTPUT_FILE = "addon/src/data/generated/passages.ts";
const REPORT_FILE = "data/passages/report.md";
const MAPS = [0, 1, 2991];
const CELL_YARDS = 32;
// Measured on map 0 (tools/gen-passages report): 1000 keeps Duskwood, Deadwind Pass, Swamp of Sorrows and the
// Blasted Lands apart at a third of the 1.5 MB budget; 500 doubles the chokes with near-duplicates 8 yd apart.
// Chokes sampled along each frontier: CHOKE_SPACING_YARDS is the smallest of 128, 192, 256 and 320 yd whose output fits
// MAX_BYTES once dominated edges are pruned (measured 2026-11-28, see data/passages/report.md).
const CHOKE_SPACING_YARDS = 256;
const OPTIONS: RegionOptions = { mergeRatio: 0.8, minRegionNodes: 1000, chokeSpacing: CHOKE_SPACING_YARDS };
const MAX_BYTES = 1.5 * 1024 * 1024;
const PRECISE_FILE = "addon/precise/data.ts";
const MAX_PRECISE_BYTES = 4 * 1024 * 1024;
// Logged by addon/test/preciseData.test.ts on precise/MinMaxQuest_Precise.lua; re-measure after every bake.
const PRECISE_LOAD = "precise/MinMaxQuest_Precise.lua 2305456 bytes, 2.544 MB Lua memory, 0.017 s under wasmoon (measured 2026-11-29)";
// Logged by addon/test/preciseLua.test.ts; re-measure after every bake or change of the caps (addon/test/preciseData.test.ts
// fails when the bundle bytes or the caps no longer match).
const PRECISE_PANEL =
  "30 positions median 3.8 ms, worst 5.3 ms, Lua memory +13.01 MB; full quest log (12 positions, 40 objectives) median 4.6 ms, worst 5.7 ms, +13.33 MB; MAX_SEARCH_CELLS 550, MAX_DECODED_CHUNKS 256, on precise/MinMaxQuest_Precise.lua 2305456 bytes (measured 2026-11-29)";
const VALID_DAYS = 30;
const MS_PER_DAY = 86400000;
const SCALE_DIGITS = 10000;
const DARKSHIRE_TAXI = 12;
const NETHERGARDE_TAXI = 45;
const TALONBRANCH_TAXI = 65;
const HYJAL_TAXIS = [3242, 559];
const STONARD: WorldPos = { continent: 0, x: -10457, y: -3279.2 };
const BLASTED_LANDS_NORTHWEST: WorldPos = { continent: 0, x: -11161, y: -2709 };
// Measured on the navmesh at NAV_COMMIT, 2026-11-28: every Walks.lua walk into it has no navmesh path.
const KNOWN_NO_GRID_PATH: KnownNoGridPath[] = [{ continent: 1, x: 1405, y: -4605, reason: "Orgrimmar zeppelin tower, lift off-mesh" }];

function addDays(isoDate: string, days: number): string {
  const time = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(time)) throw new Error(`gen-passages: bad date ${isoDate}`);
  return new Date(time + days * MS_PER_DAY).toISOString().slice(0, 10);
}

function placeAt(pos: WorldPos, what: string): number {
  const index = TRAVEL.walkPlaces.findIndex((place) => place.continent === pos.continent && place.x === pos.x && place.y === pos.y);
  if (index < 0) throw new Error(`gen-passages: ${what} (${pos.continent}:${pos.x},${pos.y}) is not a walk place`);
  return index;
}

function taxiPlace(id: number): number {
  const node = TRAVEL.taxiNodes.find((taxi) => taxi.id === id);
  if (node == null) throw new Error(`gen-passages: no taxi node ${id}`);
  return placeAt(node.pos, node.name);
}

function regionAt(data: Baked, pos: WorldPos): number {
  const map = data.maps.find((candidate) => candidate.continent === pos.continent);
  if (map == null) throw new Error(`gen-passages: no region map for continent ${pos.continent}`);
  const row = map.rows[Math.floor((pos.x - map.minX) / map.cellYards)];
  if (row == null) return -1;
  return decodeRow(row)[Math.floor((pos.y - map.minY) / map.cellYards)] ?? -1;
}

function chokePos(data: Baked, choke: number): WorldPos {
  return { continent: data.chokes[choke * 5], x: data.chokes[choke * 5 + 1], y: data.chokes[choke * 5 + 2] };
}

function describe(data: Baked, route: { yards: number; chokes: number[] } | null): string {
  if (route == null) return "not connected";
  const via = route.chokes.map((choke) => {
    const pos = chokePos(data, choke);
    return `${pos.x},${pos.y} (${data.chokes[choke * 5 + 3]}|${data.chokes[choke * 5 + 4]})`;
  });
  return `${route.yards} yd, ${route.chokes.length} chokes${via.length > 0 ? `: ${via.join(" → ")}` : ""}`;
}

function controlCases(data: Baked): ControlCase[] {
  const graph = new ChokeGraph(data);
  const darkshire = taxiPlace(DARKSHIRE_TAXI);
  const nethergarde = taxiPlace(NETHERGARDE_TAXI);
  const stonard = placeAt(STONARD, "Stonard");
  const regions = [darkshire, stonard, nethergarde].map((place) => data.placeRegion[place]);
  const toNethergarde = graph.placeRoute(darkshire, nethergarde);
  if (new Set(regions).size !== 3 || regions.includes(-1) || toNethergarde == null || toNethergarde.chokes.length < 2) {
    throw new Error(
      `gen-passages: Darkshire, Stonard and Nethergarde must sit in 3 regions joined by >= 2 chokes; got regions ${regions.join(", ")}, route ${describe(data, toNethergarde)}`,
    );
  }

  const target = regionAt(data, BLASTED_LANDS_NORTHWEST);
  const ends = new Map<number, number>();
  for (let c = 0; c < data.chokes.length / 5; c++) {
    if (data.chokes[c * 5 + 3] !== target && data.chokes[c * 5 + 4] !== target) continue;
    const pos = chokePos(data, c);
    ends.set(c, Math.round(Math.hypot(pos.x - BLASTED_LANDS_NORTHWEST.x, pos.y - BLASTED_LANDS_NORTHWEST.y)));
  }
  const toNorthwest = target < 0 ? null : graph.route(graph.placeSeeds(darkshire, 2), ends);

  const talonbranch = taxiPlace(TALONBRANCH_TAXI);
  const hyjal = HYJAL_TAXIS.map((id) => {
    const place = taxiPlace(id);
    const name = TRAVEL.taxiNodes.find((taxi) => taxi.id === id)?.name ?? String(id);
    return { name: `Talonbranch Glade → ${name}`, result: `region ${data.placeRegion[place]}, ${describe(data, graph.placeRoute(talonbranch, place))}` };
  });

  return [
    { name: "Darkshire / Stonard / Nethergarde regions", result: regions.join(" / ") },
    { name: "Darkshire → Nethergarde Keep (taxi 12 → 45)", result: describe(data, toNethergarde) },
    {
      name: `Darkshire → Blasted Lands ${BLASTED_LANDS_NORTHWEST.x}, ${BLASTED_LANDS_NORTHWEST.y} (last leg in straight yards)`,
      result: `region ${target}, ${describe(data, toNorthwest)}`,
    },
    ...hyjal,
    { name: "Booty Bay → Blasted Lands flight choice", result: "checked by addon/test/passagesGraph.test.ts (all 20 Blasted Lands quest points fly to Nethergarde Keep)" },
  ];
}

function* loadMaps(files: string[], seconds: Map<number, number>): Generator<BakeMap> {
  for (const map of MAPS) {
    const started = Date.now();
    const nav = decodeNavMap(files, map);
    const regions = splitRegions(nav, OPTIONS);
    console.log(`gen-passages: map ${map}: ${nav.nodeCount} nodes, ${regions.regionCount} regions, ${regions.chokes.length} chokes`);
    yield { nav, regions };
    seconds.set(map, (Date.now() - started) / 1000);
  }
}

function main(): void {
  const started = Date.now();
  const files = fetchNav(CACHE_DIR);
  const seconds = new Map<number, number>();
  const baked = bakePassages({ maps: loadMaps(files, seconds), walkPlaces: TRAVEL.walkPlaces, walks: TRAVEL.walks, cellYards: CELL_YARDS, knownNoGridPath: KNOWN_NO_GRID_PATH, pruneEdges: true, precise: true });
  if (baked.noGridPath.length > 0) console.log(`gen-passages: ${baked.noGridPath.length} Walks.lua walks into known unreachable places, left out`);
  const verifiedOn = new Date().toISOString().slice(0, 10);
  const data: PassagesData = {
    source: {
      name: "Shortest Path Forever navmesh",
      commit: NAV_COMMIT,
      walkScale: Math.round(baked.walkScale * SCALE_DIGITS) / SCALE_DIGITS,
      mergeRatio: OPTIONS.mergeRatio,
      minRegionNodes: OPTIONS.minRegionNodes,
      chokeSpacing: OPTIONS.chokeSpacing,
      verifiedOn,
      expiresOn: addDays(verifiedOn, VALID_DAYS),
      walkPlacesHash: walkPlacesHash(TRAVEL.walkPlaces),
    },
    maps: baked.maps,
    chokes: baked.chokes,
    chokeEdges: baked.chokeEdges,
    placeRegion: baked.placeRegion,
    placeChokes: baked.placeChokes,
  };
  const text = renderPassages(data);
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_BYTES) throw new Error(`gen-passages: ${OUTPUT_FILE} would be ${bytes} bytes, over the ${MAX_BYTES} byte budget`);
  if (baked.precise == null) throw new Error("gen-passages: the bake returned no precise grid");
  const precise: PreciseData = {
    source: {
      name: data.source.name,
      commit: data.source.commit,
      passagesStamp: passagesStamp(data),
      cellYards: CELL_YARDS / 2,
      verifiedOn: data.source.verifiedOn,
      expiresOn: data.source.expiresOn,
    },
    grids: baked.precise.grids,
  };
  const preciseText = renderPrecise(precise);
  const preciseBytes = Buffer.byteLength(preciseText, "utf8");
  const perMap = baked.precise.stats.map((map) => `${map.continent}: grid ${map.gridBytes}`).join("; ");
  if (preciseBytes > MAX_PRECISE_BYTES) throw new Error(`gen-passages: ${PRECISE_FILE} would be ${preciseBytes} bytes, over the ${MAX_PRECISE_BYTES} byte budget (${perMap})`);
  const cases = controlCases(baked);
  writeFileSync(OUTPUT_FILE, text);
  mkdirSync(dirname(PRECISE_FILE), { recursive: true });
  writeFileSync(PRECISE_FILE, preciseText);
  mkdirSync(dirname(REPORT_FILE), { recursive: true });
  writeFileSync(REPORT_FILE, renderReport({ source: data.source, stats: baked.stats, bytes, cellYards: CELL_YARDS, seconds, totalSeconds: (Date.now() - started) / 1000, cases, noGridPath: baked.noGridPath, mirroredEdges: baked.mirroredEdges, mirroredSides: baked.mirroredSides, precise: { source: precise.source, stats: baked.precise.stats, bytes: preciseBytes, maxBytes: MAX_PRECISE_BYTES, load: PRECISE_LOAD, panel: PRECISE_PANEL, peakRssBytes: process.resourceUsage().maxRSS * 1024 } }));
  console.log(`gen-passages: ${data.chokes.length / 5} chokes, ${data.chokeEdges.length / 3} edges, walkScale ${data.source.walkScale}, ${bytes} bytes -> ${OUTPUT_FILE}, ${preciseBytes} bytes (${perMap}) -> ${PRECISE_FILE}, ${REPORT_FILE}`);
}

if (process.argv[1]?.endsWith("main.ts")) {
  try {
    main();
  } catch (error: unknown) {
    console.error(error);
    process.exit(1);
  }
}
