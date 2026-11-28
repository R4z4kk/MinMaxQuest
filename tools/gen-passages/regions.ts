import type { WorldPos } from "../../addon/src/core/geometry";
import type { NavMap } from "./nav";

// Watershed on clearance in the spirit of BWEM: chamfer 3-4 distance to the nearest node missing one of its
// 8 neighbour steps, basins grown by decreasing clearance, merged when their frontier is not much narrower.

export interface RegionOptions {
  mergeRatio: number;
  minRegionNodes: number;
  // Yards: every frontier crossing lies within half of it from a choke of its region pair, widest crossings first.
  chokeSpacing: number;
}

export interface Choke {
  pos: WorldPos;
  node: number;
  a: number;
  b: number;
}

export interface Regions {
  regionOf: Int32Array;
  regionCount: number;
  chokes: Choke[];
}

const ORTHOGONAL = 3;
const DIAGONAL = 4;
const EPSILON = 1e-6;
const ALL_DIRECTIONS = 0b111101111;
const ORTHOGONAL_DIRECTIONS = 0b010101010;

interface Graph {
  start: Int32Array;
  to: Int32Array;
  px: Float64Array;
  py: Float64Array;
  directions: Uint16Array;
}

function axis(delta: number): number {
  return delta > EPSILON ? 2 : delta < -EPSILON ? 0 : 1;
}

function buildGraph(nav: NavMap): Graph {
  const n = nav.nodeCount;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const pos = nav.nodePos(i);
    px[i] = pos.x;
    py[i] = pos.y;
  }
  const start = new Int32Array(n + 1);
  const directions = new Uint16Array(n);
  for (let u = 0; u < n; u++) {
    nav.forEachStep(u, (v) => {
      if (!Number.isInteger(v) || v < 0 || v >= n) throw new Error(`gen-passages: node ${u} steps to missing node ${v}`);
      start[u + 1]++;
      start[v + 1]++;
      directions[u] |= 1 << (axis(px[v] - px[u]) * 3 + axis(py[v] - py[u]));
    });
  }
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const to = new Int32Array(start[n]);
  const fill = start.slice(0, n);
  for (let u = 0; u < n; u++) {
    nav.forEachStep(u, (v) => {
      if (fill[u] >= start[u + 1] || fill[v] >= start[v + 1]) throw new Error(`gen-passages: steps of node ${u} changed between passes`);
      to[fill[u]++] = v;
      to[fill[v]++] = u;
    });
  }
  for (let i = 0; i < n; i++) if (fill[i] !== start[i + 1]) throw new Error(`gen-passages: steps of node ${i} changed between passes`);
  return { start, to, px, py, directions };
}

function clearanceOf(graph: Graph): Int32Array {
  const { start, to, px, py, directions } = graph;
  const n = directions.length;
  const clearance = new Int32Array(n).fill(-1);
  const buckets: number[][] = [];
  const push = (key: number, node: number): void => {
    const bucket = buckets[key];
    if (bucket == null) buckets[key] = [node];
    else bucket.push(node);
  };
  for (let u = 0; u < n; u++) {
    const missing = ~directions[u] & ALL_DIRECTIONS;
    if (missing === 0) continue;
    clearance[u] = (missing & ORTHOGONAL_DIRECTIONS) !== 0 ? ORTHOGONAL : DIAGONAL;
    push(clearance[u], u);
  }
  for (let key = 0; key < buckets.length; key++) {
    const bucket = buckets[key];
    if (bucket == null) continue;
    for (const u of bucket) {
      if (clearance[u] !== key) continue;
      for (let e = start[u]; e < start[u + 1]; e++) {
        const v = to[e];
        const diagonal = Math.abs(px[v] - px[u]) > EPSILON && Math.abs(py[v] - py[u]) > EPSILON;
        const next = key + (diagonal ? DIAGONAL : ORTHOGONAL);
        if (clearance[v] < 0 || next < clearance[v]) {
          clearance[v] = next;
          push(next, v);
        }
      }
    }
    buckets[key] = [];
  }
  const unreached = clearance.indexOf(-1);
  if (unreached >= 0) throw new Error(`gen-passages: node ${unreached} reaches no blocked node, its clearance is unbounded`);
  return clearance;
}

function byDecreasingClearance(clearance: Int32Array): Int32Array {
  let max = 0;
  for (const value of clearance) if (value > max) max = value;
  const from = new Int32Array(max + 2);
  for (const value of clearance) from[max - value + 1]++;
  for (let k = 0; k <= max; k++) from[k + 1] += from[k];
  const order = new Int32Array(clearance.length);
  for (let i = 0; i < clearance.length; i++) order[from[max - clearance[i]]++] = i;
  return order;
}

function checkOptions(options: RegionOptions): void {
  if (!Number.isFinite(options.mergeRatio) || options.mergeRatio < 0) throw new Error(`gen-passages: mergeRatio ${options.mergeRatio} is not a finite ratio >= 0`);
  if (!Number.isInteger(options.minRegionNodes) || options.minRegionNodes < 0) {
    throw new Error(`gen-passages: minRegionNodes ${options.minRegionNodes} is not an integer >= 0`);
  }
  if (!Number.isFinite(options.chokeSpacing) || options.chokeSpacing <= 0) throw new Error(`gen-passages: chokeSpacing ${options.chokeSpacing} is not a finite yards > 0`);
}

// Events come by decreasing clearance: each one not within radius of a kept crossing of its pair becomes a choke.
function sampleFrontiers(events: { a: number[]; b: number[]; node: number[] }, px: Float64Array, py: Float64Array, radius: number): number[] {
  const kept = new Map<string, number[]>();
  const picked: number[] = [];
  const bin = (pair: string, x: number, y: number): string => `${pair}|${Math.floor(x / radius)}|${Math.floor(y / radius)}`;
  for (let p = 0; p < events.node.length; p++) {
    const node = events.node[p];
    const pair = `${Math.min(events.a[p], events.b[p])}:${Math.max(events.a[p], events.b[p])}`;
    let covered = false;
    for (let dx = -1; dx <= 1 && !covered; dx++) {
      for (let dy = -1; dy <= 1 && !covered; dy++) {
        const near = kept.get(bin(pair, px[node] + dx * radius, py[node] + dy * radius));
        if (near != null) covered = near.some((other) => Math.hypot(px[other] - px[node], py[other] - py[node]) <= radius);
      }
    }
    if (covered) continue;
    const key = bin(pair, px[node], py[node]);
    const list = kept.get(key);
    if (list == null) kept.set(key, [node]);
    else list.push(node);
    picked.push(p);
  }
  return picked;
}

export function splitRegions(nav: NavMap, options: RegionOptions): Regions {
  checkOptions(options);
  const n = nav.nodeCount;
  const graph = buildGraph(nav);
  const { start, to, px, py } = graph;
  const clearance = clearanceOf(graph);

  const basin = new Int32Array(n).fill(-1);
  const parent = new Int32Array(n);
  const peak = new Int32Array(n);
  let basins = 0;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const eventNode: number[] = [];
  const eventA: number[] = [];
  const eventB: number[] = [];
  for (const u of byDecreasingClearance(clearance)) {
    let best = -1;
    for (let e = start[u]; e < start[u + 1]; e++) {
      const v = to[e];
      if (basin[v] >= 0 && (best < 0 || clearance[v] > clearance[best])) best = v;
    }
    if (best < 0) {
      parent[basins] = basins;
      peak[basins] = clearance[u];
      basin[u] = basins++;
      continue;
    }
    let own = find(basin[best]);
    basin[u] = own;
    for (let e = start[u]; e < start[u + 1]; e++) {
      const v = to[e];
      if (basin[v] < 0) continue;
      const other = find(basin[v]);
      if (other === own) continue;
      if (clearance[u] >= options.mergeRatio * Math.min(peak[own], peak[other])) {
        const [root, child] = peak[other] > peak[own] ? [other, own] : [own, other];
        parent[child] = root;
        own = root;
      } else {
        eventNode.push(u);
        eventA.push(own);
        eventB.push(other);
      }
    }
  }

  const size = new Int32Array(basins);
  for (let u = 0; u < n; u++) size[find(basin[u])]++;
  const frontiers = (pairs: { a: number[]; b: number[]; node: number[] }): { a: number[]; b: number[]; node: number[] } => {
    const seen = new Set<number>();
    const out = { a: [] as number[], b: [] as number[], node: [] as number[] };
    for (let p = 0; p < pairs.node.length; p++) {
      const a = find(pairs.a[p]);
      const b = find(pairs.b[p]);
      if (a === b) continue;
      const key = Math.min(a, b) * basins + Math.max(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      out.a.push(a);
      out.b.push(b);
      out.node.push(pairs.node[p]);
    }
    return out;
  };
  const widest = frontiers({ a: eventA, b: eventB, node: eventNode });
  for (let p = 0; p < widest.node.length; p++) {
    const a = find(widest.a[p]);
    const b = find(widest.b[p]);
    if (a === b || (size[a] >= options.minRegionNodes && size[b] >= options.minRegionNodes)) continue;
    const [root, child] = size[b] > size[a] ? [b, a] : [a, b];
    parent[child] = root;
    size[root] += size[child];
  }

  const regionId = new Int32Array(basins).fill(-1);
  const regionOf = new Int32Array(n);
  let regionCount = 0;
  for (let u = 0; u < n; u++) {
    const root = find(basin[u]);
    if (regionId[root] < 0) regionId[root] = regionCount++;
    regionOf[u] = regionId[root];
  }
  // A choke is crossed through its node: sample the crossings walkable both ways, and keep only the widest crossing
  // of a frontier that has none (a one-way drop).
  const twoWay = (node: number, other: number): boolean => {
    let both = false;
    nav.forEachStep(node, (v) => {
      if (both || regionOf[v] !== other) return;
      nav.forEachStep(v, (back) => {
        if (back === node) both = true;
      });
    });
    return both;
  };
  const events: { a: number; b: number; node: number; both: boolean }[] = [];
  const pairsBothWays = new Set<string>();
  for (let p = 0; p < eventNode.length; p++) {
    const a = regionId[find(eventA[p])];
    const b = regionId[find(eventB[p])];
    if (a === b) continue;
    const both = twoWay(eventNode[p], b);
    if (both) pairsBothWays.add(`${Math.min(a, b)}:${Math.max(a, b)}`);
    events.push({ a, b, node: eventNode[p], both });
  }
  const crossings = { a: [] as number[], b: [] as number[], node: [] as number[] };
  const oneWayKept = new Set<string>();
  for (const event of events) {
    const pair = `${Math.min(event.a, event.b)}:${Math.max(event.a, event.b)}`;
    if (!event.both && (pairsBothWays.has(pair) || oneWayKept.has(pair))) continue;
    if (!event.both) oneWayKept.add(pair);
    crossings.a.push(event.a);
    crossings.b.push(event.b);
    crossings.node.push(event.node);
  }
  const chokes: Choke[] = sampleFrontiers(crossings, px, py, options.chokeSpacing / 2).map((p) => {
    const a = crossings.a[p];
    const b = crossings.b[p];
    const node = crossings.node[p];
    return { pos: nav.nodePos(node), node, a: Math.min(a, b), b: Math.max(a, b) };
  });
  chokes.sort((x, y) => x.a - y.a || x.b - y.b);
  return { regionOf, regionCount, chokes };
}
