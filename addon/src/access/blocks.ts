import type { L10nKey } from "../core/l10n";

// An access entry whose quests cannot be done on Forever yet: listed but not selectable, kept out of every target.
// On expiry, re-check Blizzard's status, then update the dates or remove the block.
export interface AccessBlock {
  entry: string;
  quests: number[];
  reason: L10nKey;
  source: string;
  verifiedOn: string;
  expiresOn: string;
}

export const ACCESS_BLOCKS: Record<string, AccessBlock> = {
  moltenCoreBlock: {
    entry: "20",
    quests: [7848],
    reason: "blockMoltenCore",
    source:
      "https://news.blizzard.com/en-us/article/24303009 and https://news.blizzard.com/en-us/article/24320506 (raids live on December 9: Barrow Deeps, Hyjal Summit, Onyxia's Lair; no Molten Core); "
      + "https://news.blizzard.com/en-us/article/24315281/wow-forever-hotfixes-december-18-2026 (no Molten Core entry); "
      + "wago.tools Map build 1.60.1.71427, checked on 2026-12-15 (new maps: Hyjal Summit, The Barrow Deeps, Archimonde's Fall only)",
    verifiedOn: "2026-12-22",
    expiresOn: "2027-01-05",
  },
};

export function entryBlock(entryId: string): AccessBlock | null {
  for (const block of Object.values(ACCESS_BLOCKS)) if (block.entry === entryId) return block;
  return null;
}

export function isQuestBlocked(questId: number): boolean {
  return Object.values(ACCESS_BLOCKS).some((block) => block.quests.includes(questId));
}
