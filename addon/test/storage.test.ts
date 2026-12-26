import { afterEach, describe, expect, it } from "vitest";
import { ACCOUNT_DEFAULTS, CHAR_DEFAULTS, type CharDb, FEATURES, loadAccountDb, loadCharDb, withDefaults } from "../src/core/storage";

const D = { a: 1, b: "x", c: { d: true, e: [] as number[] }, f: null as number | null };

describe("withDefaults", () => {
  it("returns defaults for null and non-object input", () => {
    expect(withDefaults(null, D)).toEqual(D);
    expect(withDefaults(5, D)).toEqual(D);
  });
  it("does not share references with defaults", () => {
    const out = withDefaults(null, D);
    out.c.e.push(1);
    expect(D.c.e).toEqual([]);
  });
  it("fills missing keys", () => expect(withDefaults({ a: 7 }, D)).toEqual({ ...D, a: 7 }));
  it("replaces wrong primitive types", () =>
    expect(withDefaults({ a: "no", b: 3, c: { d: "no" } }, D)).toEqual(D));
  it("drops extra keys", () => expect(withDefaults({ z: 1, c: { y: 2 } }, D)).toEqual(D));
  it("keeps saved arrays", () => expect(withDefaults({ c: { e: [1, 2] } }, D).c.e).toEqual([1, 2]));
  it("keeps saved map-like tables for empty defaults", () =>
    expect(withDefaults({ m: { 5: "x" } }, { m: {} as Record<number, string> }).m).toEqual({ 5: "x" }));
  it("null default without shape accepts anything", () => expect(withDefaults({ f: 9 }, D).f).toBe(9));
});

describe("loadCharDb", () => {
  it("returns CHAR_DEFAULTS values for nothing saved", () => expect(loadCharDb(null)).toEqual(CHAR_DEFAULTS));
  it("keeps a saved hidden flag and resets a non-boolean one", () => {
    expect(CHAR_DEFAULTS.hidden).toBe(false);
    expect(loadCharDb({ hidden: true }).hidden).toBe(true);
    expect(loadCharDb({ hidden: "yes" }).hidden).toBe(false);
  });
  it("accepts documented shapes in nullable fields", () => {
    const saved: Partial<CharDb> = {
      window: { x: 1, y: 2 },
      arrow: { x: 3, y: 4, locked: true },
      minLevelGap: 3,
      pinnedQuestId: 99,
      expandedChain: "chain",
      hearthPos: { continent: 1, x: 5, y: 6 },
      completion: { mode: "zone", zoneAreaId: 12, showTrivial: false },
    };
    const db = loadCharDb(saved);
    expect(db.window).toEqual({ x: 1, y: 2 });
    expect(db.arrow).toEqual({ x: 3, y: 4, locked: true });
    expect(db.minLevelGap).toBe(3);
    expect(db.pinnedQuestId).toBe(99);
    expect(db.expandedChain).toBe("chain");
    expect(db.hearthPos).toEqual({ continent: 1, x: 5, y: 6 });
    expect(db.completion.zoneAreaId).toBe(12);
    expect(db.completion.mode).toBe("zone");
  });
  it("resets wrong shapes in nullable fields to null", () => {
    const db = loadCharDb({ window: "bad", arrow: 5, minLevelGap: "x", pinnedQuestId: {}, expandedChain: 3, hearthPos: 4 });
    expect(db.window).toBeNull();
    expect(db.arrow).toBeNull();
    expect(db.minLevelGap).toBeNull();
    expect(db.pinnedQuestId).toBeNull();
    expect(db.expandedChain).toBeNull();
    expect(db.hearthPos).toBeNull();
  });
  it("keeps explicit null", () => expect(loadCharDb({ window: null }).window).toBeNull());
  it("keeps route options and defaults them to false", () => {
    expect([CHAR_DEFAULTS.routeElites, CHAR_DEFAULTS.routeDungeons]).toEqual([false, false]);
    const db = loadCharDb({ routeElites: true, routeDungeons: "x" });
    expect([db.routeElites, db.routeDungeons]).toEqual([true, false]);
  });
  it("has empty taxiNames by default", () => expect(loadCharDb(null).taxiNames).toEqual({}));
  it("rejects an unknown tab or mode", () => {
    expect(loadCharDb({ tab: "nope" }).tab).toBe("quest");
    expect(loadCharDb({ completion: { mode: "nope" } }).completion.mode).toBe("proximity");
    expect(loadCharDb({ completion: { mode: "log" } }).completion.mode).toBe("log");
  });
});

describe("nil-valued defaults (Lua drops null keys)", () => {
  it("still merges saved values for keys omitted from defaults", () => {
    const defaults = { a: 1, inner: { n: 1 } } as { a: number; inner: { n: number; z?: number | null }; w?: { x: number } | null };
    const out = withDefaults({ w: { x: 4 }, inner: { z: 2 } }, defaults, { w: { x: 0 }, inner: { z: 0 } });
    expect(out.w).toEqual({ x: 4 });
    expect(out.inner.z).toBe(2);
  });
});

describe("quest mode off", () => {
  afterEach(() => {
    FEATURES.questMode = true;
  });
  it("opens on Completion and follows it, keeping the other tabs", () => {
    FEATURES.questMode = false;
    expect(loadCharDb(null)).toMatchObject({ tab: "completion", activeMode: "completion", completion: { mode: "proximity" } });
    expect(loadCharDb({ tab: "quest", activeMode: "quest" })).toMatchObject({ tab: "completion", activeMode: "completion" });
    expect(loadCharDb({ tab: "access", completion: { mode: "zone" } })).toMatchObject({ tab: "access", completion: { mode: "zone" } });
  });
});

describe("route state", () => {
  it("defaults the active mode, the route state and the dungeon returns", () => {
    const db = loadCharDb(null);
    expect(db.activeMode).toBe("quest");
    expect(db.route).toEqual({ variant: null, startIndex: 0, skippedSteps: [] });
    expect(db.dungeonReturns).toEqual([]);
  });
  it("keeps valid saved values", () => {
    const db = loadCharDb({
      activeMode: "completion",
      route: { variant: "e0d0x0:elwynn-forest:1", startIndex: 12, skippedSteps: [3, 7] },
      dungeonReturns: [1584],
    });
    expect(db.activeMode).toBe("completion");
    expect(db.route).toEqual({ variant: "e0d0x0:elwynn-forest:1", startIndex: 12, skippedSteps: [3, 7] });
    expect(db.dungeonReturns).toEqual([1584]);
  });
  it("repairs invalid values to the defaults", () => {
    const db = loadCharDb({
      activeMode: "access",
      route: { variant: 5, startIndex: -2, skippedSteps: [1, "x"] },
      dungeonReturns: [1.5],
    });
    expect(db.activeMode).toBe("quest");
    expect(db.route).toEqual({ variant: null, startIndex: 0, skippedSteps: [] });
    expect(db.dungeonReturns).toEqual([]);
    expect(loadCharDb({ route: { startIndex: 2.5, skippedSteps: "x" } }).route).toEqual({ variant: null, startIndex: 0, skippedSteps: [] });
    expect(loadCharDb({ dungeonReturns: { a: 1 } }).dungeonReturns).toEqual([]);
  });
  it("keeps valid used spots and drops malformed ones", () => {
    const spot = { continent: 0, x: 1, y: 2 };
    expect(loadCharDb(null).usedSpots).toEqual({});
    expect(loadCharDb({ usedSpots: { "6041:1": [spot], "1:1": [{ x: 1 }], "2:1": "x" } }).usedSpots).toEqual({ "6041:1": [spot] });
    expect(loadCharDb({ usedSpots: 5 }).usedSpots).toEqual({});
  });
});

describe("loadAccountDb", () => {
  it("defaults the language to auto", () => {
    expect(ACCOUNT_DEFAULTS.locale).toBe("auto");
    expect(loadAccountDb(null).locale).toBe("auto");
  });
  it("keeps a valid language", () => {
    expect(loadAccountDb({ locale: "frFR" }).locale).toBe("frFR");
    expect(loadAccountDb({ locale: "enUS" }).locale).toBe("enUS");
  });
  it("repairs an invalid language", () => {
    expect(loadAccountDb({ locale: "deDE" }).locale).toBe("auto");
    expect(loadAccountDb({ locale: 3 }).locale).toBe("auto");
  });
  it("keeps a width from 260 to 640 and a height from 280 to 800, and repairs any other", () => {
    const size = (saved: unknown) => [loadAccountDb(saved).width, loadAccountDb(saved).height];
    expect(size(null)).toEqual([320, 480]);
    for (const [width, height] of [[260, 280], [640, 800], [401, 333]]) expect(size({ width, height })).toEqual([width, height]);
    for (const [width, height] of [[259, 279], [641, 801], [300.5, 400.5], ["x", "x"]]) expect(size({ width, height })).toEqual([320, 480]);
  });
  it("keeps a window size from 80 to 150 % and repairs any other", () => {
    expect(loadAccountDb(null).scale).toBe(100);
    for (const scale of [80, 115, 150]) expect(loadAccountDb({ scale }).scale).toBe(scale);
    for (const scale of [79, 151, 99.5, "x"]) expect(loadAccountDb({ scale }).scale).toBe(100);
    expect(loadAccountDb(null).opacity).toBe(75);
    for (const opacity of [45, 60, 75, 85, 100]) expect(loadAccountDb({ opacity }).opacity).toBe(opacity);
    // 94 is the former default: installs still on it get the new one.
    for (const opacity of [0, 50, 94, 101, "x"]) expect(loadAccountDb({ opacity }).opacity).toBe(75);
    expect(loadAccountDb(null).style).toBe("night");
    expect(loadAccountDb({ style: "layers" }).style).toBe("layers");
    for (const style of ["halo", 3]) expect(loadAccountDb({ style }).style).toBe("night");
  });
  it("keeps a listed text size and repairs any other", () => {
    expect(loadAccountDb(null).fontSize).toBe(100);
    for (const fontSize of [90, 110, 120]) expect(loadAccountDb({ fontSize }).fontSize).toBe(fontSize);
    for (const fontSize of [0, 105, 130, 110.5, "x"]) expect(loadAccountDb({ fontSize }).fontSize).toBe(100);
  });
});
