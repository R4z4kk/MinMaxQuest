import { describe, expect, it } from "vitest";
import { PASSAGES } from "../src/data/generated/passages";
import { passagesStamp } from "../src/travel/preciseCodec";

describe("preciseCodec", () => {
  it("stamps passages with their commit", () => {
    expect(passagesStamp(PASSAGES)).toContain(PASSAGES.source.commit);
  });

  it("changes the stamp with the choke spacing or the walk places baked against", () => {
    const stamp = passagesStamp(PASSAGES);
    expect(passagesStamp({ ...PASSAGES, source: { ...PASSAGES.source, chokeSpacing: PASSAGES.source.chokeSpacing + 1 } })).not.toBe(stamp);
    expect(passagesStamp({ ...PASSAGES, source: { ...PASSAGES.source, walkPlacesHash: PASSAGES.source.walkPlacesHash + 1 } })).not.toBe(stamp);
  });
});
