import { describe, expect, it } from "vitest";
import { PASSAGES } from "../src/data/generated/passages";
import { decodeTrace, encodeTrace, passagesStamp } from "../src/travel/preciseCodec";

describe("preciseCodec", () => {
  it("round-trips a trace with negative deltas", () => {
    const points = [
      { x: -10400, y: -1333 },
      { x: -10439, y: -1898 },
    ];
    expect(decodeTrace(encodeTrace(points))).toEqual(points);
  });

  it("decodes an empty trace to no points", () => {
    expect(decodeTrace("")).toEqual([]);
  });

  it("rejects malformed traces", () => {
    expect(() => decodeTrace("1,")).toThrow("decodeTrace");
    expect(() => decodeTrace("1,2,3")).toThrow("decodeTrace");
    expect(() => decodeTrace("1,?")).toThrow("decodeTrace");
  });

  it("stamps passages with their commit", () => {
    expect(passagesStamp(PASSAGES)).toContain(PASSAGES.source.commit);
  });
});
