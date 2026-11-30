import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { LuaFactory } from "wasmoon";
import { describe, expect, it } from "vitest";
import { PRECISE } from "../precise/data";
import { PASSAGES } from "../src/data/generated/passages";
import { passagesStamp } from "../src/travel/preciseCodec";
import { MAX_DECODED_CHUNKS, MAX_SEARCH_CELLS } from "../src/travel/regionWalk";
import { LUA51_MAX_CONSTANTS, LUA51_MAX_LOCALS, LUA51_MAX_UPVALUES, luaFunctionLimits } from "./helpers/luaLimits";

const MAIN_BUNDLE = "build/MinMaxQuest.lua";
const PRECISE_BUNDLE = "precise/MinMaxQuest_Precise.lua";
const PRECISE_TOC = "precise/MinMaxQuest_Precise_Camelot.toc";
const MAIN_TOC = "MinMaxQuest_Camelot.toc";
// build/MinMaxQuest.lua at 39eca4d, measured 2026-11-29.
const MAIN_BUNDLE_BYTES = 4339145;
const MAIN_BUNDLE_SLACK = 100 * 1024;
const MAX_PRECISE_BUNDLE_BYTES = 4 * 1024 * 1024;
const MAX_LOAD_MB = 15;
const MAX_LOAD_SECONDS = 1;
const REPORT = "data/passages/report.md";

describe("precise bundle", () => {
  it("the main bundle has no precise data", () => {
    const source = readFileSync(MAIN_BUNDLE, "utf8");
    expect(source.includes("MinMaxQuestPreciseData =")).toBe(false);
    expect(Buffer.byteLength(source, "utf8")).toBeLessThanOrEqual(MAIN_BUNDLE_BYTES + MAIN_BUNDLE_SLACK);
  });

  it("has the passages' data window", () => {
    expect(PRECISE.source.expiresOn).toBe(PASSAGES.source.expiresOn);
    expect(PRECISE.source.verifiedOn).toBe(PASSAGES.source.verifiedOn);
  });

  it("precise bundle size", () => {
    const bytes = statSync(PRECISE_BUNDLE).size;
    console.log(`precise bundle: ${bytes} bytes`);
    expect(bytes).toBeLessThanOrEqual(MAX_PRECISE_BUNDLE_BYTES);
  });

  it("precise bundle Lua limits", () => {
    const over = luaFunctionLimits(readFileSync(PRECISE_BUNDLE, "utf8")).filter(
      (f) => f.upvalues > LUA51_MAX_UPVALUES || f.locals > LUA51_MAX_LOCALS || f.constants > LUA51_MAX_CONSTANTS,
    );
    expect(over).toEqual([]);
  });

  it("precise bundle loads within budget", async () => {
    const factory = new LuaFactory();
    await factory.mountFile("/precise.lua", readFileSync(PRECISE_BUNDLE));
    const lua = await factory.createEngine();
    try {
      const measured: unknown = await lua.doString(`
        collectgarbage("collect")
        local before = collectgarbage("count")
        local started = os.clock()
        dofile("/precise.lua")
        local seconds = os.clock() - started
        collectgarbage("collect")
        assert(type(MinMaxQuestPreciseData) == "table", "MinMaxQuestPreciseData is not set")
        return string.format("%.3f|%.3f", (collectgarbage("count") - before) / 1024, seconds)
      `);
      if (typeof measured !== "string") throw new Error(`precise load returned ${String(measured)}`);
      const [mb, seconds] = measured.split("|").map(Number);
      console.log(`precise bundle load: ${mb} MB Lua memory, ${seconds} s`);
      expect(mb).toBeLessThanOrEqual(MAX_LOAD_MB);
      expect(seconds).toBeLessThanOrEqual(MAX_LOAD_SECONDS);
    } finally {
      lua.global.close();
    }
  });

  it("precise data matches passages", () => {
    expect(PRECISE.source.passagesStamp).toBe(passagesStamp(PASSAGES));
  });
});

// The load and refresh panel numbers in the report are copied from test logs: a re-bake or a cap change without
// re-measuring them fails here.
describe("precise measurements in the passages report", () => {
  const lines = readFileSync(REPORT, "utf8").split(/\r?\n/);
  const line = (prefix: string): string => {
    const found = lines.find((l) => l.startsWith(prefix));
    if (found == null) throw new Error(`${REPORT} has no line starting with "${prefix}"`);
    return found;
  };

  it("the Lua load line is dated and measured on the current precise bundle", () => {
    const load = line("- Lua load: ");
    expect(load).toContain(`${PRECISE_BUNDLE} ${statSync(PRECISE_BUNDLE).size} bytes`);
    expect(load).toMatch(/\(measured \d{4}-\d{2}-\d{2}\)/);
  });

  it("the refresh panel line is dated and measured on the current bundle and caps", () => {
    const panel = line("- Refresh panel, ");
    expect(panel).toContain(`on ${PRECISE_BUNDLE} ${statSync(PRECISE_BUNDLE).size} bytes`);
    expect(panel).toContain(`MAX_SEARCH_CELLS ${MAX_SEARCH_CELLS},`);
    expect(panel).toContain(`MAX_DECODED_CHUNKS ${MAX_DECODED_CHUNKS},`);
    expect(panel).toMatch(/\(measured \d{4}-\d{2}-\d{2}\)/);
  });
});

describe("precise addon packaging", () => {
  it("the main TOC never loads precise files", () => {
    const lines = readFileSync(MAIN_TOC, "utf8").split(/\r?\n/);
    expect(lines.filter((line) => line.toLowerCase().includes("precise"))).toEqual([]);
  });

  it("the precise TOC is LoadOnDemand and lists its bundle", () => {
    const lines = readFileSync(PRECISE_TOC, "utf8").split(/\r?\n/).map((line) => line.trim());
    expect(lines).toEqual(
      expect.arrayContaining([
        "## Interface: 16001",
        "## Title: MinMaxQuest Precise",
        "## LoadOnDemand: 1",
        "## Dependencies: MinMaxQuest",
        "## X-License: GPL-3.0",
        "MinMaxQuest_Precise.lua",
      ]),
    );
  });

  it(".pkgmeta moves precise to MinMaxQuest_Precise", () => {
    expect(readFileSync(".pkgmeta", "utf8")).toMatch(
      /^move-folders:\r?\n\s+MinMaxQuest\/precise: MinMaxQuest_Precise\s*$/m,
    );
  });

  it(".gitignore ignores the bundle but tracks the precise TOC", () => {
    expect(gitIgnored(PRECISE_BUNDLE)).toBe(true);
    expect(gitIgnored(PRECISE_TOC)).toBe(false);
  });
});

function gitIgnored(path: string): boolean {
  const result = spawnSync("git", ["check-ignore", "-q", path]);
  if (result.error) throw result.error;
  if (result.status === 0) return true;
  if (result.status === 1) return false;
  throw new Error(`git check-ignore ${path} exited ${String(result.status)}`);
}
