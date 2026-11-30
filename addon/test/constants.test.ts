import { describe, expect, it } from "vitest";
import { ACCESS_BLOCKS } from "../src/access/blocks";
import { CONSTANTS, expiredConstants, expiredRecords } from "../src/core/constants";
import { PRECISE } from "../precise/data";
import { ACCESS } from "../src/data/generated/access";
import { PASSAGES } from "../src/data/generated/passages";
import { PROFESSIONS } from "../src/data/generated/professions";
import { TRAVEL } from "../src/data/generated/travel";

describe("expiredConstants", () => {
  it("is empty before expiry", () => expect(expiredConstants("2026-12-01")).toEqual([]));
  it("lists expired names", () => expect(expiredConstants("2027-01-01")).toContain("runSpeed"));
  it("is not expired on the expiry day", () =>
    expect(expiredConstants("2026-12-27").filter((name) => !(name in ACCESS_BLOCKS))).toEqual([]));
  it("lists the portal time among expired constants", () => expect(expiredConstants("2027-01-01")).toContain("portalSec"));
  it("every constant has a source", () => {
    for (const entry of Object.values(CONSTANTS)) expect(entry.source.length).toBeGreaterThan(0);
  });
  it("no constant is expired today", () =>
    expect(expiredConstants(new Date().toISOString().slice(0, 10))).toEqual([]));
  it("the precise data is not expired today", () =>
    expect(expiredRecords({ PRECISE: PRECISE.source }, new Date().toISOString().slice(0, 10))).toEqual([]));
  it("reports expired travel data", () => {
    expect(expiredConstants("2026-12-28")).toContain("TRAVEL");
    expect(expiredConstants(TRAVEL.source.expiresOn)).not.toContain("TRAVEL");
  });
  it("reports expired access data", () => {
    expect(expiredConstants("2026-12-28")).toContain("ACCESS");
    expect(expiredConstants(ACCESS.source.expiresOn)).not.toContain("ACCESS");
  });
  it("reports expired profession data", () => {
    expect(expiredConstants("2026-12-28")).toContain("PROFESSIONS");
    expect(expiredConstants(PROFESSIONS.source.expiresOn)).not.toContain("PROFESSIONS");
  });
  it("reports expired passages data", () => {
    const dayAfter = new Date(Date.parse(`${PASSAGES.source.expiresOn}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    expect(expiredConstants(dayAfter)).toContain("PASSAGES");
    expect(expiredConstants(PASSAGES.source.expiresOn)).not.toContain("PASSAGES");
  });
  it("checks any dated record", () =>
    expect(expiredRecords({ a: { expiresOn: "2026-01-01" }, b: { expiresOn: "2027-01-01" } }, "2026-06-01")).toEqual(["a"]));
});
