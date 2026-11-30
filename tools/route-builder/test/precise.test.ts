import { describe, expect, it } from "vitest";
import { PRECISE } from "../../../addon/precise/data";
import { TRAVEL } from "../../../addon/src/data/generated/travel";
import { passagesFor } from "../../../addon/src/game/routing";
import { resetReports, reportOnce } from "../../../addon/src/core/report";
import { builderPassages, cacheFields, requirePrecise } from "../model/precise";

describe("requirePrecise", () => {
  it("accepts the shipped bundle", () => {
    expect(requirePrecise()).toBe(PRECISE);
  });

  it("throws on a missing or corrupt bundle", () => {
    expect(() => requirePrecise(null)).toThrow();
    expect(() => requirePrecise({ ...PRECISE, grids: [] })).toThrow();
  });
});

describe("report sink", () => {
  it("throws the report line so a precise error stops the tool", () => {
    resetReports();
    expect(() => reportOnce("precise", "bad grid")).toThrow("MinMaxQuest: bad grid");
    resetReports();
  });
});

describe("cacheFields", () => {
  it("still answers correctly once the cache is cleared", () => {
    const plain = passagesFor(TRAVEL, PRECISE);
    if (plain == null) throw new Error("no passages for TRAVEL");
    const cached = cacheFields(plain, 2);
    const withField = TRAVEL.walkPlaces.slice(0, 200).filter((pos) => plain.fromPoint(pos) != null).slice(0, 5);
    expect(withField.length).toBeGreaterThan(2);
    for (let round = 0; round < 2; round++) {
      for (const pos of withField) {
        expect(cached.fromPoint({ ...pos })?.yardsToPlace(0)).toBe(plain.fromPoint(pos)?.yardsToPlace(0));
      }
    }
  });
});

describe("builderPassages", () => {
  it("is the precise passages with fromPoint cached by position", () => {
    const cached = builderPassages(TRAVEL);
    const plain = passagesFor(TRAVEL, PRECISE);
    if (cached == null || plain == null) throw new Error("no passages for TRAVEL");
    expect(builderPassages(TRAVEL)).toBe(cached);
    const places = TRAVEL.walkPlaces.slice(0, 200);
    const from = places.find((pos) => plain.fromPoint(pos) != null);
    if (from == null) throw new Error("no walk place with a field");
    const field = cached.fromPoint({ ...from });
    expect(cached.fromPoint({ ...from })).toBe(field);
    const fresh = plain.fromPoint(from);
    const answers = places.map((_, place) => [field?.yardsToPlace(place), fresh?.yardsToPlace(place)]);
    for (const [a, b] of answers) expect(a).toBe(b);
  });

  it("has no passages for other travel data", () => {
    expect(builderPassages({ ...TRAVEL })).toBeNull();
  });
});
