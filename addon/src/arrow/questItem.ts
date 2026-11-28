import type { QuestInfo } from "../data/questRepository";
import type { TargetKind } from "../targets/completion";

export interface ItemDeps {
  count(itemId: number): number;
  usable(itemId: number): boolean;
}

function ready(itemId: number, deps: ItemDeps): boolean {
  return deps.count(itemId) > 0 && deps.usable(itemId);
}

// A quest ready to turn in needs no more item use.
export function questItemFor(q: QuestInfo | null, kind: TargetKind | null, deps: ItemDeps): number | null {
  if (q == null || kind === "turnin") return null;
  if (q.sourceItemId != null && ready(q.sourceItemId, deps)) return q.sourceItemId;
  for (const itemId of q.requiredSourceItems) if (ready(itemId, deps)) return itemId;
  return null;
}
