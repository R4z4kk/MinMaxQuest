import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { cacheDir } from "../route-builder/ingest/fetchQuestie";

const TAXI_TABLES = ["TaxiNodes", "TaxiPath", "TaxiPathNode"];

export type FetchTable = (table: string, build: string) => string;

function fetchWagoTable(table: string, build: string): string {
  const dir = join(cacheDir(), "wago", build);
  const path = join(dir, `${table}.csv`);
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true });
    const url = `https://wago.tools/db2/${table}/csv?build=${build}`;
    const partial = `${path}.part`;
    try {
      execFileSync("curl", ["--fail", "--location", "--silent", "--show-error", "--output", partial, url], { stdio: "inherit" });
      if (!readFileSync(partial, "utf8").includes("\n")) throw new Error("empty CSV");
      renameSync(partial, path);
    } catch (error) {
      rmSync(partial, { force: true });
      throw new Error(`gen-travel: download of ${url} failed (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  return readFileSync(path, "utf8");
}

// Shortest Path Forever bakes its taxi data from one build; it holds for another only if wago's taxi tables are identical.
export function taxiBuild(spfBuild: string, wagoBuild: string, fetchTable: FetchTable = fetchWagoTable): string {
  if (spfBuild === wagoBuild) return wagoBuild;
  for (const table of TAXI_TABLES) {
    if (fetchTable(table, spfBuild) !== fetchTable(table, wagoBuild)) {
      throw new Error(
        `gen-travel: wago ${table} differs between Shortest Path Forever's build ${spfBuild} and ${wagoBuild}; update vendor/shortest-path-forever`,
      );
    }
  }
  return wagoBuild;
}
