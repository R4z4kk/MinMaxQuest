import { describe, expect, it } from "vitest";
import { PRECISE } from "../../../addon/precise/data";
import { requirePrecise } from "../model/precise";

describe("requirePrecise", () => {
  it("accepts the shipped bundle", () => {
    expect(requirePrecise()).toBe(PRECISE);
  });

  it("throws on a missing or corrupt bundle", () => {
    expect(() => requirePrecise(null)).toThrow();
    expect(() => requirePrecise({ ...PRECISE, grids: [] })).toThrow();
  });
});
