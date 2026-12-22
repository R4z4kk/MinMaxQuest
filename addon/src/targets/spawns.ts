import { distance, type WorldPos } from "../core/geometry";

export interface SpawnCluster {
  center: WorldPos;
  points: WorldPos[];
  // Every spawn of the objective, for the map; points is only the loop to walk.
  area?: WorldPos[];
}

export const CLUSTER_RADIUS_YARDS = 60;
export const WAYPOINT_RADIUS_YARDS = 250;
export const WAYPOINT_MAX = 25;
// Above this many spawns (skinning: hundreds of creatures), only the nearest to the player are clustered, per map cell.
export const SPAWN_CAP = 200;
const CAP_CELL_YARDS = 1000;
const CAPPED: SpawnCluster[] = [];

function readable(points: WorldPos[]): WorldPos[] {
  return points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

export function clusterSpawns(points: WorldPos[], radius: number): SpawnCluster[] {
  const valid = readable(points);
  const assigned: boolean[] = [];
  const clusters: SpawnCluster[] = [];
  for (let i = 0; i < valid.length; i++) {
    if (assigned[i]) continue;
    assigned[i] = true;
    const seed = valid[i];
    const members: WorldPos[] = [seed];
    for (let j = i + 1; j < valid.length; j++) {
      if (assigned[j] || distance(seed, valid[j]) > radius) continue;
      assigned[j] = true;
      members.push(valid[j]);
    }
    let sx = 0;
    let sy = 0;
    for (const m of members) {
      sx += m.x;
      sy += m.y;
    }
    clusters.push({
      center: { continent: seed.continent, x: sx / members.length, y: sy / members.length },
      points: members,
    });
  }
  return clusters;
}

// Groups of points linked by steps of at most link yards; the first group holds points[0].
export function chainGroups(points: WorldPos[], link: number): WorldPos[][] {
  const grouped: boolean[] = [];
  const groups: WorldPos[][] = [];
  for (let i = 0; i < points.length; i++) {
    if (grouped[i]) continue;
    grouped[i] = true;
    const group = [points[i]];
    for (let k = 0; k < group.length; k++) {
      for (let j = i + 1; j < points.length; j++) {
        if (grouped[j] || !(distance(group[k], points[j]) <= link)) continue;
        grouped[j] = true;
        group.push(points[j]);
      }
    }
    groups.push(group);
  }
  return groups;
}

export function pickCluster(clusters: SpawnCluster[], timeTo: (p: WorldPos) => number): SpawnCluster | null {
  let best: SpawnCluster | null = null;
  let bestTime = Infinity;
  for (const cluster of clusters) {
    const raw = timeTo(cluster.center);
    const time = Number.isNaN(raw) ? Infinity : raw;
    if (best === null || time < bestTime || (time === bestTime && cluster.points.length > best.points.length)) {
      best = cluster;
      bestTime = time;
    }
  }
  return best;
}

// Closest cluster to pos by distance; null when none is on pos's continent.
export function nearestCluster(clusters: SpawnCluster[], pos: WorldPos): SpawnCluster | null {
  const best = pickCluster(clusters, (p) => distance(p, pos));
  return best != null && Number.isFinite(distance(best.center, pos)) ? best : null;
}

export function killLoop(cluster: SpawnCluster, start: WorldPos): WorldPos[] {
  const remaining = cluster.points.slice();
  const order: WorldPos[] = [];
  let from = start;
  while (remaining.length > 0) {
    let nearest = 0;
    let nearestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = distance(from, remaining[i]);
      if (d < nearestDist) {
        nearest = i;
        nearestDist = d;
      }
    }
    from = remaining[nearest];
    order.push(from);
    remaining.splice(nearest, 1);
  }
  return order;
}

export function nextLoopIndex(loop: WorldPos[], current: number, player: WorldPos, advanceYards: number): number {
  if (loop.length === 0 || current < 0 || current >= loop.length) return 0;
  if (!(distance(player, loop[current]) <= advanceYards)) return current;
  return (current + 1) % loop.length;
}

export function waypointLoop(points: WorldPos[], cluster: SpawnCluster, start: WorldPos, radius: number, max: number): WorldPos[] {
  const near: { pos: WorldPos; d: number }[] = [];
  for (const pos of points) {
    if (pos.continent !== cluster.center.continent) continue;
    const d = distance(cluster.center, pos);
    if (d <= radius) near.push({ pos, d });
  }
  near.sort((a, b) => a.d - b.d);
  const kept: WorldPos[] = [];
  for (let i = 0; i < near.length && i < max; i++) kept.push(near[i].pos);
  return killLoop({ center: cluster.center, points: kept }, start);
}

// Clusters of one objective, cached under key; a capped objective is cached per map cell of the player.
export function nearbyClusters(cache: Map<string, SpawnCluster[]>, key: string, from: WorldPos | null, read: () => WorldPos[]): SpawnCluster[] {
  const known = cache.get(key);
  if (known != null && known !== CAPPED) return known;
  const cell = from == null ? `${key}@` : `${key}@${from.continent}:${Math.floor(from.x / CAP_CELL_YARDS)}:${Math.floor(from.y / CAP_CELL_YARDS)}`;
  const near = known === CAPPED ? cache.get(cell) : null;
  if (near != null) return near;
  const points = read();
  if (points.length <= SPAWN_CAP) {
    const clusters = objectiveClusters(points);
    cache.set(key, clusters);
    return clusters;
  }
  cache.set(key, CAPPED);
  const clusters = objectiveClusters(nearestPoints(points, from, SPAWN_CAP));
  cache.set(cell, clusters);
  return clusters;
}

// The cap nearest points on from's continent (all points when none is there or from is unknown), by straight distance.
function nearestPoints(points: WorldPos[], from: WorldPos | null, cap: number): WorldPos[] {
  if (from == null) return points.slice(0, cap);
  const here = points.filter((p) => p.continent === from.continent);
  const pool = here.length > 0 ? here : points;
  const sorted = pool.map((p) => ({ p, d: here.length > 0 ? distance(p, from) : 0 }));
  sorted.sort((a, b) => a.d - b.d);
  return sorted.slice(0, cap).map((e) => e.p);
}

export function objectiveClusters(points: WorldPos[]): SpawnCluster[] {
  const area = readable(points);
  return clusterSpawns(points, CLUSTER_RADIUS_YARDS).map((c) => ({
    center: c.center,
    points: waypointLoop(points, c, c.center, WAYPOINT_RADIUS_YARDS, WAYPOINT_MAX),
    area,
  }));
}
