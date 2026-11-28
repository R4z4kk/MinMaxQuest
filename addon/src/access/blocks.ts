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
      "https://news.blizzard.com/en-us/article/24303009 (December 9 raids: Barrow Deeps, Hyjal Summit, Onyxia's Lair; no Molten Core); "
      + "https://www.wowhead.com/forever/blue-tracker/news/eu/wow-forever-hotfixes-november-25-2026-world-of-warcraft-blizzard-news-24315281 (no Molten Core entry)",
    verifiedOn: "2026-11-28",
    expiresOn: "2026-12-10",
  },
};

export function entryBlock(entryId: string): AccessBlock | null {
  for (const block of Object.values(ACCESS_BLOCKS)) if (block.entry === entryId) return block;
  return null;
}

export function isQuestBlocked(questId: number): boolean {
  return Object.values(ACCESS_BLOCKS).some((block) => block.quests.includes(questId));
}
