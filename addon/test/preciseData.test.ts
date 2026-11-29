import { readFileSync, statSync } from "node:fs";
import { LuaFactory } from "wasmoon";
import { describe, expect, it } from "vitest";
import { PRECISE } from "../precise/data";
import { PASSAGES } from "../src/data/generated/passages";
import { passagesStamp } from "../src/travel/preciseCodec";
import { LUA51_MAX_CONSTANTS, LUA51_MAX_LOCALS, LUA51_MAX_UPVALUES, luaFunctionLimits } from "./helpers/luaLimits";

const MAIN_BUNDLE = "build/MinMaxQuest.lua";
const PRECISE_BUNDLE = "precise/MinMaxQuest_Precise.lua";
// build/MinMaxQuest.lua at 39eca4d, measured 2026-11-29.
const MAIN_BUNDLE_BYTES = 4339145;
const MAIN_BUNDLE_SLACK = 100 * 1024;
const MAX_PRECISE_BUNDLE_BYTES = 4 * 1024 * 1024;
const MAX_LOAD_MB = 15;
const MAX_LOAD_SECONDS = 1;

describe("precise bundle", () => {
  it("the main bundle has no precise data", () => {
    const source = readFileSync(MAIN_BUNDLE, "utf8");
    expect(source.includes("MinMaxQuestPreciseData =")).toBe(false);
    expect(Buffer.byteLength(source, "utf8")).toBeLessThanOrEqual(MAIN_BUNDLE_BYTES + MAIN_BUNDLE_SLACK);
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
