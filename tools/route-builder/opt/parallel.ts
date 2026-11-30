import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import type { FactionRoutes } from "./variants";

export interface Job { faction: "A" | "H"; variant: string }

// Each worker holds its own world and graph caches (about 1-2 GB), so stay well under the machine's memory.
const MAX_DEFAULT_JOBS = 16;

export function defaultJobs(): number {
  return Math.max(1, Math.min(MAX_DEFAULT_JOBS, availableParallelism() - 2));
}

export function exportRoutes(routes: FactionRoutes, label = "routes"): string {
  return JSON.stringify(routes, (key, value: unknown) => {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error(`worker ${label}: non-finite number at ${key}`);
    return value;
  });
}

export function jobLabel(job: Job): string {
  return `${job.faction}:${job.variant}`;
}

export function parseJob(label: string): Job {
  const [faction, variant, extra] = label.split(":");
  if ((faction !== "A" && faction !== "H") || variant == null || variant === "" || extra != null) {
    throw new Error(`gen:routes: worker job ${label} is not <A|H>:<variant>`);
  }
  return { faction, variant };
}

function addAll<T>(into: Record<string, T>, from: Record<string, T>, what: string): void {
  for (const [key, value] of Object.entries(from)) {
    if (key in into) throw new Error(`mergeRoutes: ${what} variant ${key} built twice`);
    into[key] = value;
  }
}

export function mergeRoutes(faction: "A" | "H", parts: FactionRoutes[]): FactionRoutes {
  if (parts.length === 0) throw new Error(`mergeRoutes: no routes for faction ${faction}`);
  const merged: FactionRoutes = { faction, segments: {}, trunk: {}, returnBlocks: parts[0].returnBlocks };
  for (const part of parts) {
    if (part.faction !== faction) throw new Error(`mergeRoutes: ${part.faction} routes in faction ${faction}`);
    addAll(merged.trunk, part.trunk, "trunk");
    for (const [segment, variants] of Object.entries(part.segments)) {
      merged.segments[segment] ??= {};
      addAll(merged.segments[segment], variants, segment);
    }
  }
  return merged;
}

function runWorker(job: Job, script: string): Promise<FactionRoutes> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...process.execArgv, script, "--worker", jobLabel(job)], { stdio: ["ignore", "pipe", "inherit"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", (error) => reject(new Error(`worker ${jobLabel(job)} did not start: ${error.message}`, { cause: error })));
    child.on("close", (code, signal) => {
      if (code !== 0) {
        reject(new Error(`worker ${jobLabel(job)} failed (exit ${code ?? "none"}${signal == null ? "" : `, signal ${signal}`})`));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as FactionRoutes);
      } catch (error) {
        reject(new Error(`worker ${jobLabel(job)} sent unreadable routes: ${error instanceof Error ? error.message : String(error)}`, { cause: error }));
      }
    });
  });
}

// Runs every job in its own process, `jobs` at a time; the first failure stops the run.
export async function runJobs(all: Job[], jobs: number, script: string): Promise<Map<Job, FactionRoutes>> {
  const results = new Map<Job, FactionRoutes>();
  let next = 0;
  let failure: Error | null = null;
  const lane = async (): Promise<void> => {
    while (failure == null && next < all.length) {
      const job = all[next++];
      try {
        results.set(job, await runWorker(job, script));
      } catch (error) {
        failure ??= error instanceof Error ? error : new Error(String(error));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, all.length) }, lane));
  if (failure != null) throw failure;
  return results;
}
