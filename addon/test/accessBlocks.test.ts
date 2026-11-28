import { describe, expect, it } from "vitest";
import { ACCESS_BLOCKS, entryBlock, isQuestBlocked } from "../src/access/blocks";
import { findEntry } from "../src/access/chains";
import { expiredConstants } from "../src/core/constants";

describe("access blocks", () => {
  it("blocks the Molten Core attunement", () => {
    expect(entryBlock("20")?.quests).toEqual([7848]);
    expect(isQuestBlocked(7848)).toBe(true);
    expect(isQuestBlocked(7761)).toBe(false);
    expect(entryBlock("30")).toBeNull();
  });

  it("every block is dated, sourced and matches its access entry", () => {
    for (const block of Object.values(ACCESS_BLOCKS)) {
      expect(block.source.length).toBeGreaterThan(0);
      expect(block.verifiedOn <= block.expiresOn).toBe(true);
      const entry = findEntry(block.entry);
      expect(entry).not.toBeNull();
      for (const quest of block.quests) expect(entry?.steps.some((step) => step.ref === quest && step.kind !== "item")).toBe(true);
    }
  });

  it("expires loudly so Blizzard's status gets re-checked", () => {
    const { expiresOn } = ACCESS_BLOCKS.moltenCoreBlock;
    expect(expiredConstants(expiresOn)).not.toContain("moltenCoreBlock");
    expect(expiredConstants("2026-12-11")).toContain("moltenCoreBlock");
  });
});
