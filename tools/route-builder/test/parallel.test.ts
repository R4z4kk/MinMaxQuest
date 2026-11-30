import { describe, expect, it } from "vitest";
import { defaultJobs, exportRoutes, mergeRoutes, parseJob } from "../opt/parallel";
import type { Evaluated, FactionRoutes } from "../opt/variants";

function evaluated(average: number): Evaluated {
  return {
    steps: [],
    secondsByScenario: { fast: average, medium: average, slow: average },
    levelByScenario: { fast: 60, medium: 60, slow: 60 },
    average,
    worstRace: { raceMask: 1, seconds: average, skipped: 0, level: 60, reached: true },
    discardedCandidates: [],
  };
}

function part(variant: string, average: number, faction: "A" | "H" = "A"): FactionRoutes {
  return { faction, segments: { "elwynn-forest": { [variant]: evaluated(average) } }, trunk: { [variant]: evaluated(average * 10) }, returnBlocks: { 1581: [] } };
}

describe("mergeRoutes", () => {
  it("joins the variants of every part per segment and trunk", () => {
    const merged = mergeRoutes("A", [part("e0d0x0", 1), part("e1d1x3", 2)]);
    expect(Object.keys(merged.trunk).sort()).toEqual(["e0d0x0", "e1d1x3"]);
    expect(merged.segments["elwynn-forest"].e1d1x3.average).toBe(2);
    expect(merged.trunk.e0d0x0.average).toBe(10);
    expect(merged.returnBlocks).toEqual({ 1581: [] });
  });

  it("refuses a variant built twice, another faction's part, or no part", () => {
    expect(() => mergeRoutes("A", [part("e0d0x0", 1), part("e0d0x0", 2)])).toThrow(/built twice/);
    expect(() => mergeRoutes("A", [part("e0d0x0", 1, "H")])).toThrow(/H routes in faction A/);
    expect(() => mergeRoutes("A", [])).toThrow(/no routes/);
  });
});

describe("parseJob", () => {
  it("reads <faction>:<variant> and rejects anything else", () => {
    expect(parseJob("H:e1d0x2")).toEqual({ faction: "H", variant: "e1d0x2" });
    for (const bad of ["X:e0d0x0", "A", "A:", "A:e0d0x0:1"]) expect(() => parseJob(bad)).toThrow(/is not <A\|H>:<variant>/);
  });
});

describe("defaultJobs", () => {
  it("is between 1 and 16", () => {
    expect(defaultJobs()).toBeGreaterThanOrEqual(1);
    expect(defaultJobs()).toBeLessThanOrEqual(16);
  });
});

describe("exportRoutes", () => {
  const routes: FactionRoutes = { faction: "A", segments: {}, trunk: {}, returnBlocks: {} } as FactionRoutes;

  it("serialises finite routes like JSON.stringify", () => {
    expect(exportRoutes(routes)).toBe(JSON.stringify(routes));
  });

  it("refuses a non-finite number and names the job and key", () => {
    const bad = { ...routes, returnBlocks: { slow: Number.NaN } } as unknown as FactionRoutes;
    expect(() => exportRoutes(bad, "A:fast")).toThrow("worker A:fast: non-finite number at slow");
    const infinite = { ...routes, returnBlocks: { slow: Infinity } } as unknown as FactionRoutes;
    expect(() => exportRoutes(infinite, "A:fast")).toThrow(/non-finite/);
  });
});
