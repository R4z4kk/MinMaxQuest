import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TRAVEL } from "../../addon/src/data/generated/travel";
import { benchmarkRxp, type BenchRow } from "./bench/rxp";
import { emitFaction, emitReport, type EmitMeta } from "./emit/emit";
import { outputDir } from "./emit/outputDir";
import { loadPinnedCmangos } from "./ingest/cmangos";
import { fetchQuestie } from "./ingest/fetchQuestie";
import { loadInstanceTypes } from "./ingest/instances";
import { cachedSnapshot } from "./ingest/questie";
import { loadZones } from "./ingest/zones";
import { BUILDER, SCENARIOS, expiredBuilderValues } from "./model/constants";
import { buildWorld, type World } from "./model/world";
import { DEFAULT_BEAM_WIDTH, DEFAULT_BRANCHING, type Variant } from "./opt/build";
import { defaultJobs, exportRoutes, mergeRoutes, parseJob, runJobs, type Job } from "./opt/parallel";
import { allVariants, buildFaction, variantKey, type FactionRoutes } from "./opt/variants";
import { QUESTIE_DB, WAGO_DB2 } from "./sources";

type Faction = "A" | "H";

const FACTION_FILES: Record<Faction, string> = { A: "Alliance.lua", H: "Horde.lua" };
const REPORT_FILE = "report.md";
const USAGE = "usage: gen:routes [--faction A|H] [--variant <key>] [--jobs <n>] [--bench <RXPGuides/Guides/forever>]";

interface Args { factions: Faction[]; variants: Variant[]; partial: boolean; bench: string | null; jobs: number; worker: Job | null }

function parseArgs(argv: string[]): Args {
  const args: Args = { factions: ["A", "H"], variants: allVariants(), partial: false, bench: null, jobs: defaultJobs(), worker: null };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value == null || value.startsWith("--")) throw new Error(`gen:routes: ${flag} needs a value (${USAGE})`);
    if (flag === "--faction") {
      if (value !== "A" && value !== "H") throw new Error(`gen:routes: --faction ${value} is not A or H`);
      args.factions = [value];
      args.partial = true;
    } else if (flag === "--variant") {
      const variant = allVariants().find((v) => variantKey(v) === value);
      if (variant == null) throw new Error(`gen:routes: --variant ${value} is not one of ${allVariants().map(variantKey).join(", ")}`);
      args.variants = [variant];
      args.partial = true;
    } else if (flag === "--bench") {
      args.bench = value;
    } else if (flag === "--jobs") {
      const jobs = Number(value);
      if (!Number.isInteger(jobs) || jobs < 1) throw new Error(`gen:routes: --jobs ${value} is not a positive integer`);
      args.jobs = jobs;
    } else if (flag === "--worker") {
      args.worker = parseJob(value);
    } else {
      throw new Error(`gen:routes: unknown argument ${flag} (${USAGE})`);
    }
  }
  return args;
}

function constants(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, dated] of Object.entries(BUILDER)) out[name] = dated.value;
  for (const s of SCENARIOS) {
    out[`${s.name}.killSec`] = s.killSec.value;
    out[`${s.name}.eliteFactor`] = s.eliteFactor.value;
    out[`${s.name}.dungeonSec`] = s.dungeonSec.value;
    out[`${s.name}.questDropChance`] = s.questDropChance.value;
  }
  return out;
}

const elapsed = (since: number): string => `${((Date.now() - since) / 1000).toFixed(1)}s`;

function write(dir: string, file: string, content: string): void {
  const path = join(dir, file);
  writeFileSync(path, content);
  console.log(`wrote ${path} (${statSync(path).size} bytes)`);
}

function variantOf(key: string): Variant {
  const variant = allVariants().find((v) => variantKey(v) === key);
  if (variant == null) throw new Error(`gen:routes: no variant ${key}`);
  return variant;
}

function build(world: World, variants: Variant[]): FactionRoutes {
  try {
    return buildFaction(world, { beamWidth: DEFAULT_BEAM_WIDTH, branching: DEFAULT_BRANCHING, variants });
  } catch (error) {
    throw new Error(`[${world.faction}] ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

async function main(): Promise<void> {
  const started = Date.now();
  const args = parseArgs(process.argv.slice(2));
  const today = new Date().toISOString().slice(0, 10);
  const expired = expiredBuilderValues(today);
  if (expired.length > 0) throw new Error(`gen:routes: expired dated values on ${today}, verify and renew them: ${expired.join(", ")}`);

  if (args.worker == null) fetchQuestie();
  const snapshot = await cachedSnapshot();
  const zones = await loadZones();
  const instanceTypes = loadInstanceTypes();
  const { counts, loot } = loadPinnedCmangos();
  const worldOf = (faction: Faction): World => buildWorld(snapshot, zones, faction, TRAVEL, instanceTypes, counts, loot);

  if (args.worker != null) {
    process.stdout.write(exportRoutes(build(worldOf(args.worker.faction), [variantOf(args.worker.variant)]), `${args.worker.faction}:${args.worker.variant}`));
    return;
  }

  const jobList: Job[] = args.factions.flatMap((faction) => args.variants.map((v) => ({ faction, variant: variantKey(v) })));
  const parallel = args.jobs > 1 && jobList.length > 1;
  if (parallel) console.log(`gen:routes: ${jobList.length} jobs on ${args.jobs} workers`);
  const pending = parallel ? runJobs(jobList, args.jobs, process.argv[1]) : null;

  const worlds: World[] = [];
  for (const faction of args.factions) {
    const world = worldOf(faction);
    console.log(`[${faction}] world: ${world.quests.size} candidates, offset ${world.conversionOffsetYards.toFixed(2)} yd, unlearnable taxi nodes [${world.unlearnableTaxiNodes.join(",")}]`);
    worlds.push(world);
  }

  const all: FactionRoutes[] = [];
  const benchmark: BenchRow[] = [];
  const results = pending == null ? null : await pending;
  for (const world of worlds) {
    const factionStarted = Date.now();
    const routes = results == null
      ? build(world, args.variants)
      : mergeRoutes(world.faction, jobList.filter((job) => job.faction === world.faction).map((job) => {
        const part = results.get(job);
        if (part == null) throw new Error(`gen:routes: no result for job ${job.faction}:${job.variant}`);
        return part;
      }));
    all.push(routes);
    if (args.bench != null) benchmark.push(...benchmarkRxp(args.bench, world, routes));
    console.log(`[${world.faction}] routes ${results == null ? "built" : "merged"} in ${elapsed(factionStarted)}`);
  }

  const meta: EmitMeta = { build: WAGO_DB2.build, questieDb: QUESTIE_DB.tag, generatedOn: today, constants: constants() };
  const dir = outputDir(args.partial);
  if (args.partial) console.log(`gen:routes: partial run, writing to ${dir}`);
  mkdirSync(dir, { recursive: true });
  for (const routes of all) {
    const world = worlds.find((w) => w.faction === routes.faction);
    if (world == null) throw new Error(`gen:routes: no world for faction ${routes.faction}`);
    write(dir, FACTION_FILES[routes.faction], emitFaction(routes, world, meta));
  }
  write(dir, REPORT_FILE, emitReport(all, worlds, meta, TRAVEL, benchmark));
  console.log(`gen:routes: done in ${elapsed(started)}`);
}

async function run(): Promise<void> {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

void run();
