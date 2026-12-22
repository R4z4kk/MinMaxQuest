import { distance, type WorldPos } from "../core/geometry";
import { CLUSTER_RADIUS_YARDS, type SpawnCluster } from "./spawns";

// Player positions where an objective count went up, keyed by questId:objectiveIndex.
export type UsedSpots = { [key: string]: WorldPos[] };

type Log = Map<number, { counts?: { have: number; need: number }[] }>;

export const USED_SPOT_YARDS = CLUSTER_RADIUS_YARDS;

export function usedSpotKey(questId: number, objectiveIndex: number): string {
  return `${questId}:${objectiveIndex}`;
}

// Entries of quests no longer in the log are dropped.
export function recordUsedSpots(used: UsedSpots, before: Log | null, after: Log, pos: WorldPos | null): void {
  for (const key of Object.keys(used)) {
    if (!after.has(Number(key.split(":")[0]))) delete used[key];
  }
  if (before == null || pos == null) return;
  for (const [questId, entry] of after) {
    const old = before.get(questId)?.counts;
    const counts = entry.counts;
    if (old == null || counts == null) continue;
    for (let i = 0; i < counts.length; i++) {
      if (old[i] == null || counts[i].have <= old[i].have) continue;
      const key = usedSpotKey(questId, i + 1);
      const list = used[key] ?? [];
      list.push({ continent: pos.continent, x: pos.x, y: pos.y });
      used[key] = list;
    }
  }
}

// One-shot spots (no more spots than the count needs) are skipped once used; mobs elsewhere respawn, so their loops are kept.
// When every spot is used the spawn data is short, so they all come back.
export function unusedClusters(clusters: SpawnCluster[], used: WorldPos[] | null, need: number | null): SpawnCluster[] {
  if (used == null || used.length === 0 || need == null) return clusters;
  const spots = new Set<WorldPos>();
  for (const cluster of clusters) for (const p of cluster.points) spots.add(p);
  if (spots.size > need) return clusters;
  const isUsed = (p: WorldPos): boolean => used.some((u) => distance(u, p) <= USED_SPOT_YARDS);
  const kept: SpawnCluster[] = [];
  const unusedIn = (points: WorldPos[]): WorldPos[] => points.filter((p) => !isUsed(p));
  for (const cluster of clusters) {
    const points = unusedIn(cluster.points);
    if (points.length === 0) continue;
    const center = points.length < cluster.points.length && isUsed(cluster.center) ? points[0] : cluster.center;
    kept.push({ center, points, area: unusedIn(cluster.area ?? cluster.points) });
  }
  return kept.length > 0 ? kept : clusters;
}
