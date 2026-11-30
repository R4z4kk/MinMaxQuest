import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TRAVEL } from "../../addon/src/data/generated/travel";
import { bakePassages, chokeDistances, pruneDominatedEdges } from "./bake";
import { fetchNav } from "./fetch";
import { decodeNavMap } from "./nav";
import { splitRegions } from "./regions";

const CACHE_DIR = join("tools", "gen-passages", ".cache");
const MAP = 2991;

describe("pruneDominatedEdges on a real map", () => {
  it(
    `keeps every choke-to-choke walk of map ${MAP} sampled every 128 yd`,
    () => {
      const nav = decodeNavMap(fetchNav(CACHE_DIR), MAP);
      const regions = splitRegions(nav, { mergeRatio: 0.8, minRegionNodes: 1000, chokeSpacing: 128 });
      const index = new Map<number, number>();
      const walkPlaces = TRAVEL.walkPlaces.filter((place) => place.continent === MAP);
      TRAVEL.walkPlaces.forEach((place, i) => {
        if (place.continent === MAP) index.set(i, index.size);
      });
      const walks: number[] = [];
      for (let i = 0; i < TRAVEL.walks.length; i += 4) {
        const from = index.get(TRAVEL.walks[i]);
        const to = index.get(TRAVEL.walks[i + 1]);
        if (from != null && to != null) walks.push(from, to, TRAVEL.walks[i + 2], TRAVEL.walks[i + 3]);
      }
      const baked = bakePassages({ maps: [{ nav, regions }], walkPlaces, walks, cellYards: 32, knownNoGridPath: [], pruneEdges: false, precise: false });
      const pruned = pruneDominatedEdges(baked.chokes, baked.chokeEdges);
      expect(pruned.removed).toBeGreaterThan(0);
      expect(chokeDistances(baked.chokes, pruned.edges)).toEqual(chokeDistances(baked.chokes, baked.chokeEdges));
      const shipped = bakePassages({ maps: [{ nav: decodeNavMap(fetchNav(CACHE_DIR), MAP), regions }], walkPlaces, walks, cellYards: 32, knownNoGridPath: [], pruneEdges: true, precise: false });
      expect(shipped.chokeEdges).toEqual(pruned.edges);
    },
    120000,
  );
});
