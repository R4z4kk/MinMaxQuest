import { describe, expect, it } from "vitest";
import { PASSAGES } from "../src/data/generated/passages";
import { cellSteps, cellWater, passagesStamp, WATER_BIT } from "../src/travel/preciseCodec";

describe("preciseCodec", () => {
  it("stamps passages with their commit", () => {
    expect(passagesStamp(PASSAGES)).toContain(PASSAGES.source.commit);
  });

  it("changes the stamp with the choke spacing or the walk places baked against", () => {
    const stamp = passagesStamp(PASSAGES);
    expect(passagesStamp({ ...PASSAGES, source: { ...PASSAGES.source, chokeSpacing: PASSAGES.source.chokeSpacing + 1 } })).not.toBe(stamp);
    expect(passagesStamp({ ...PASSAGES, source: { ...PASSAGES.source, walkPlacesHash: PASSAGES.source.walkPlacesHash + 1 } })).not.toBe(stamp);
  });

  it("decodes a grid cell, closed cells having no step and no water", () => {
    expect(cellSteps(-1)).toBe(0);
    expect(cellWater(-1)).toBe(false);
    expect(cellSteps(WATER_BIT + 5)).toBe(5);
    expect(cellWater(WATER_BIT + 5)).toBe(true);
    expect(cellSteps(255)).toBe(255);
    expect(cellWater(255)).toBe(false);
  });
});
