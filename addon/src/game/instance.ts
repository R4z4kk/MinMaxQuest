import { plain } from "../core/secret";
import { GROUP_FINDER } from "../data/generated/groupFinder";

const PARTY = "party";

export interface DungeonHere {
  mapId: number;
  name: string | null;
  // Empty for an instance the generated table does not know.
  areas: Set<number>;
}

// The 5-player dungeon the player is in; the client gives no position there (warcraft.wiki.gg/wiki/API_UnitPosition #noinstance).
export function currentDungeon(): DungeonHere | null {
  const [inside, kind] = IsInInstance();
  if (plain(inside) !== true || plain(kind) !== PARTY) return null;
  const [name, , , , , , , mapId] = GetInstanceInfo();
  const id = plain(mapId);
  if (typeof id !== "number") return null;
  const named = plain(name);
  return { mapId: id, name: typeof named === "string" && named !== "" ? named : null, areas: new Set(GROUP_FINDER.instances[id] ?? []) };
}
