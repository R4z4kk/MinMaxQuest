import type { WorldPos } from "../../addon/src/core/geometry";
import type { PassagesData } from "../../addon/src/data/generated/passages";
import { coreRegions } from "../../addon/src/travel/passageCore";
import { encodeRow } from "../../addon/src/travel/passageRows";
import type { NavMap } from "./nav";
import { joinPrecise, PreciseMap, type PreciseBaked } from "./precise";
import type { Regions } from "./regions";

export interface BakeMap {
  nav: NavMap;
  regions: Regions;
}

// A walk place the navmesh cannot reach although Walks.lua walks to it.
export interface KnownNoGridPath {
  continent: number;
  x: number;
  y: number;
  reason: string;
}

export interface BakeInput {
  maps: Iterable<BakeMap>;
  walkPlaces: WorldPos[];
  // TRAVEL.walks: [from place, to place, yards there, yards back], -1 on a blocked side.
  walks: number[];
  cellYards: number;
  knownNoGridPath: KnownNoGridPath[];
  // Drop the choke edges pruneDominatedEdges finds redundant, after rounding to the shipped yards.
  pruneEdges: boolean;
  // Also bake the 16 yd walk grid and distance fields (precise.ts); excess yards are rounded up to excessStepYards.
  precise: { excessStepYards: number } | null;
}

export interface MapStats {
  continent: number;
  nodes: number;
  regions: number;
  chokes: number;
  chokeEdges: number;
  keptEdges: number;
  places: number;
  walkScale: number | null;
  samples: number;
  sameNodeSamples: number;
  rowBytes: number;
}

// noGridPath: Walks.lua walks into a KnownNoGridPath place, left out of walkScale and of the consistency check.
// mirroredEdges / mirroredSides: the one-way gaps given the yards of the other way, see mirrorFailing.
export type Baked = Omit<PassagesData, "source"> & {
  walkScale: number;
  stats: MapStats[];
  noGridPath: string[];
  mirroredEdges: string[];
  mirroredSides: string[];
  precise: PreciseBaked | null;
};

export interface ChokeRoute {
  yards: number;
  chokes: number[];
}

const ATTACH_YARDS = 16;
// A choke is crossed anywhere within this walk of its widest node: one node alone can be a one-way slope.
const CHOKE_YARDS = 16;
const ROUND = 10;

// Nodes standing for one point, each with its walked yards to that point.
export interface Spot {
  nodes: number[];
  yards: number[];
}

export interface FineGraph {
  start: Int32Array;
  to: Int32Array;
  yards: Float32Array;
  px: Float64Array;
  py: Float64Array;
}

export function fineGraph(nav: NavMap): FineGraph {
  const n = nav.nodeCount;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const start = new Int32Array(n + 1);
  for (let u = 0; u < n; u++) {
    const pos = nav.nodePos(u);
    px[u] = pos.x;
    py[u] = pos.y;
    nav.forEachStep(u, () => {
      start[u + 1]++;
    });
  }
  for (let u = 0; u < n; u++) start[u + 1] += start[u];
  const to = new Int32Array(start[n]);
  const yards = new Float32Array(start[n]);
  for (let u = 0; u < n; u++) {
    let at = start[u];
    nav.forEachStep(u, (v, step) => {
      if (at >= start[u + 1] || !Number.isInteger(v) || v < 0 || v >= n || !(step >= 0)) {
        throw new Error(`gen-passages: map ${nav.map} node ${u} has a bad or changing step to ${v} (${step} yd)`);
      }
      to[at] = v;
      yards[at++] = step;
    });
    if (at !== start[u + 1]) throw new Error(`gen-passages: map ${nav.map} node ${u} steps changed between passes`);
  }
  return { start, to, yards, px, py };
}

export class Search {
  private readonly dist: Float64Array;
  private readonly mark: Int32Array;
  private readonly sourceMark: Int32Array;
  private readonly touched: number[] = [];
  private keys = new Float64Array(1024);
  private nodes = new Int32Array(1024);
  private size = 0;
  private stamp = 0;

  constructor(
    private readonly graph: FineGraph,
    private readonly regionOf: Int32Array,
  ) {
    this.dist = new Float64Array(regionOf.length).fill(Infinity);
    this.mark = new Int32Array(regionOf.length);
    this.sourceMark = new Int32Array(regionOf.length);
  }

  // Shortest yards from the sources (each starting at its own yards) to each target. With region >= 0, paths stay
  // in that region; targets outside it can be reached but not crossed.
  run(sources: Spot, region: number, targets: number[]): number[] {
    const { start, to, yards } = this.graph;
    const { dist, mark, sourceMark, regionOf } = this;
    this.stamp++;
    let left = 0;
    for (const target of targets) {
      if (mark[target] !== this.stamp) left++;
      mark[target] = this.stamp;
    }
    this.size = 0;
    sources.nodes.forEach((node, k) => {
      sourceMark[node] = this.stamp;
      if (sources.yards[k] < dist[node]) this.relax(node, sources.yards[k]);
    });
    while (this.size > 0 && left > 0) {
      const key = this.keys[0];
      const u = this.pop();
      if (key > dist[u]) continue;
      if (mark[u] === this.stamp) left--;
      if (region >= 0 && sourceMark[u] !== this.stamp && regionOf[u] !== region) continue;
      for (let e = start[u]; e < start[u + 1]; e++) {
        const v = to[e];
        if (region >= 0 && regionOf[v] !== region && mark[v] !== this.stamp) continue;
        const next = key + yards[e];
        if (next < dist[v]) this.relax(v, next);
      }
    }
    const result = targets.map((target) => dist[target]);
    for (const node of this.touched) dist[node] = Infinity;
    this.touched.length = 0;
    return result;
  }

  private relax(node: number, key: number): void {
    if (this.dist[node] === Infinity) this.touched.push(node);
    this.dist[node] = key;
    if (this.size === this.keys.length) {
      const keys = new Float64Array(this.size * 2);
      keys.set(this.keys);
      this.keys = keys;
      const nodes = new Int32Array(this.size * 2);
      nodes.set(this.nodes);
      this.nodes = nodes;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent] <= key) break;
      this.keys[i] = this.keys[parent];
      this.nodes[i] = this.nodes[parent];
      i = parent;
    }
    this.keys[i] = key;
    this.nodes[i] = node;
  }

  private pop(): number {
    const top = this.nodes[0];
    const last = --this.size;
    const key = this.keys[last];
    const node = this.nodes[last];
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= last) break;
      if (child + 1 < last && this.keys[child + 1] < this.keys[child]) child++;
      if (this.keys[child] >= key) break;
      this.keys[i] = this.keys[child];
      this.nodes[i] = this.nodes[child];
      i = child;
    }
    this.keys[i] = key;
    this.nodes[i] = node;
    return top;
  }
}

function round1(value: number): number {
  return Math.round(value * ROUND) / ROUND;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function placeLabel(index: number, pos: WorldPos): string {
  return `place ${index} (${pos.continent}:${pos.x},${pos.y})`;
}

// The ground node under the place, else the nearest node within ATTACH_YARDS; a node with no step out is not walkable.
function attachPlace(nav: NavMap, graph: FineGraph, pos: WorldPos): number | null {
  const walkable = (i: number): boolean => graph.start[i + 1] > graph.start[i];
  const ground = nav.nodeAt(pos);
  if (ground != null && walkable(ground)) return ground;
  let best: number | null = null;
  let bestYards = ATTACH_YARDS;
  for (let i = 0; i < graph.px.length; i++) {
    if (!walkable(i)) continue;
    const yards = Math.hypot(graph.px[i] - pos.x, graph.py[i] - pos.y);
    if (yards <= bestYards && (best == null || yards < bestYards)) {
      best = i;
      bestYards = yards;
    }
  }
  return best;
}

// Nodes of the choke's two regions within CHOKE_YARDS of its node along steps taken either way, with those yards.
function chokeSpots(graph: FineGraph, regions: Regions): Spot[] {
  const { start, to, yards, px, py } = graph;
  const bucket = (x: number, y: number): number => Math.floor(x / CHOKE_YARDS) * 1e6 + Math.floor(y / CHOKE_YARDS);
  const wanted = new Map<number, number[]>();
  regions.chokes.forEach((choke, c) => {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const key = bucket(choke.pos.x + dx * CHOKE_YARDS, choke.pos.y + dy * CHOKE_YARDS);
        const list = wanted.get(key);
        if (list == null) wanted.set(key, [c]);
        else if (!list.includes(c)) list.push(c);
      }
    }
  });
  const near: number[][] = regions.chokes.map(() => []);
  for (let i = 0; i < px.length; i++) {
    const list = wanted.get(bucket(px[i], py[i]));
    if (list == null) continue;
    for (const c of list) {
      const choke = regions.chokes[c];
      const region = regions.regionOf[i];
      if ((region === choke.a || region === choke.b) && Math.hypot(px[i] - choke.pos.x, py[i] - choke.pos.y) <= CHOKE_YARDS) near[c].push(i);
    }
  }
  return regions.chokes.map((choke, c) => {
    const nodes = near[c];
    const index = new Map(nodes.map((node, k) => [node, k]));
    const links: { to: number; yards: number }[][] = nodes.map(() => []);
    nodes.forEach((u, k) => {
      for (let e = start[u]; e < start[u + 1]; e++) {
        const j = index.get(to[e]);
        if (j == null || j === k) continue;
        links[k].push({ to: j, yards: yards[e] });
        links[j].push({ to: k, yards: yards[e] });
      }
    });
    const source = index.get(choke.node);
    if (source == null) throw new Error(`gen-passages: choke ${c} node ${choke.node} is not in its own regions ${choke.a} / ${choke.b}`);
    const dist = new Array<number>(nodes.length).fill(Infinity);
    const done = new Array<boolean>(nodes.length).fill(false);
    dist[source] = 0;
    for (;;) {
      let k = -1;
      for (let j = 0; j < nodes.length; j++) if (!done[j] && dist[j] <= CHOKE_YARDS && (k < 0 || dist[j] < dist[k])) k = j;
      if (k < 0) break;
      done[k] = true;
      for (const link of links[k]) dist[link.to] = Math.min(dist[link.to], dist[k] + link.yards);
    }
    const spot: Spot = { nodes: [], yards: [] };
    nodes.forEach((node, k) => {
      if (!done[k]) return;
      spot.nodes.push(node);
      spot.yards.push(dist[k]);
    });
    return spot;
  });
}

// Cheapest yards to each spot, from the distances to its nodes.
function spotYards(spots: Spot[], dist: number[], from: number): number[] {
  let at = from;
  return spots.map((spot) => {
    let best = Infinity;
    for (let k = 0; k < spot.nodes.length; k++) best = Math.min(best, dist[at++] + spot.yards[k]);
    return best;
  });
}

// Ground votes of one map, sorted as cell * count + local region; the map is drawn once the core regions are known.
interface VoteGrid {
  continent: number;
  minX: number;
  minY: number;
  rows: number;
  cols: number;
  count: number;
  offset: number;
  sorted: Float64Array;
}

// One node per fine column: its ground node, or a groundless column's first node.
function layerNodes(nav: NavMap, graph: FineGraph): number[] {
  const nodes: number[] = [];
  const groundless = new Set<string>();
  for (let i = 0; i < graph.px.length; i++) {
    const ground = nav.nodeAt({ continent: nav.map, x: graph.px[i], y: graph.py[i] });
    if (ground == null) {
      const column = `${graph.px[i]},${graph.py[i]}`;
      if (groundless.has(column)) continue;
      groundless.add(column);
    } else if (ground !== i) continue;
    nodes.push(i);
  }
  return nodes;
}

function cellVotes(nav: NavMap, graph: FineGraph, regions: Regions, offset: number, cellYards: number, layer: number[]): VoteGrid {
  const { px, py } = graph;
  const n = px.length;
  if (n === 0) throw new Error(`gen-passages: map ${nav.map} has no node`);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, px[i]);
    minY = Math.min(minY, py[i]);
    maxX = Math.max(maxX, px[i]);
    maxY = Math.max(maxY, py[i]);
  }
  minX = Math.floor(minX);
  minY = Math.floor(minY);
  const rows = Math.floor((maxX - minX) / cellYards) + 1;
  const cols = Math.floor((maxY - minY) / cellYards) + 1;
  const count = regions.regionCount;
  const votes: number[] = [];
  for (const i of layer) {
    const cell = Math.floor((px[i] - minX) / cellYards) * cols + Math.floor((py[i] - minY) / cellYards);
    votes.push(cell * count + regions.regionOf[i]);
  }
  return { continent: nav.map, minX, minY, rows, cols, count, offset, sorted: Float64Array.from(votes).sort() };
}

// Each cell takes its most voted core region when one of its ground nodes has one, else its majority region.
function regionMap(grid: VoteGrid, core: Set<number>, cellYards: number): PassagesData["maps"][number] {
  const { rows, cols, count, offset, sorted } = grid;
  const cells = new Array<number>(rows * cols).fill(-1);
  let bestCount = 0;
  let bestCore = 0;
  for (let at = 0; at < sorted.length; ) {
    let end = at + 1;
    while (end < sorted.length && sorted[end] === sorted[at]) end++;
    const cell = Math.floor(sorted[at] / count);
    const region = offset + (sorted[at] % count);
    if (at === 0 || Math.floor(sorted[at - 1] / count) !== cell) {
      bestCount = 0;
      bestCore = 0;
    }
    if (core.has(region)) {
      if (end - at > bestCore) {
        bestCore = end - at;
        cells[cell] = region;
      }
    } else if (bestCore === 0 && end - at > bestCount) {
      bestCount = end - at;
      cells[cell] = region;
    }
    at = end;
  }
  const encoded: string[] = [];
  for (let r = 0; r < rows; r++) encoded.push(encodeRow(cells.slice(r * cols, (r + 1) * cols)));
  return { continent: grid.continent, minX: grid.minX, minY: grid.minY, cellYards, cols, rows: encoded };
}

export class ChokeGraph {
  private readonly out: { to: number; yards: number }[][];

  constructor(
    private readonly baked: Pick<Baked, "chokes" | "chokeEdges" | "placeRegion" | "placeChokes">,
  ) {
    this.out = Array.from({ length: baked.chokes.length / 5 }, () => []);
    for (let i = 0; i < baked.chokeEdges.length; i += 3) {
      this.out[baked.chokeEdges[i]].push({ to: baked.chokeEdges[i + 1], yards: baked.chokeEdges[i + 2] });
    }
  }

  // Cheapest chain of chokes from the seeds (choke -> yards to reach it) to the ends (choke -> yards from it on).
  route(seeds: Map<number, number>, ends: Map<number, number>): ChokeRoute | null {
    const dist = new Map<number, number>();
    const previous = new Map<number, number>();
    const heap: [number, number][] = [];
    const push = (yards: number, choke: number): void => {
      heap.push([yards, choke]);
      for (let i = heap.length - 1; i > 0; ) {
        const parent = (i - 1) >> 1;
        if (heap[parent][0] <= heap[i][0]) break;
        [heap[parent], heap[i]] = [heap[i], heap[parent]];
        i = parent;
      }
    };
    const pop = (): [number, number] => {
      const top = heap[0];
      const last = heap.pop();
      if (last == null) throw new Error("gen-passages: pop from an empty heap");
      if (heap.length > 0) {
        heap[0] = last;
        for (let i = 0; ; ) {
          let child = 2 * i + 1;
          if (child >= heap.length) break;
          if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child++;
          if (heap[child][0] >= heap[i][0]) break;
          [heap[child], heap[i]] = [heap[i], heap[child]];
          i = child;
        }
      }
      return top;
    };
    for (const [choke, yards] of seeds) {
      if (Number.isFinite(yards) && yards < (dist.get(choke) ?? Infinity)) {
        dist.set(choke, yards);
        push(yards, choke);
      }
    }
    let best: { yards: number; last: number } | null = null;
    while (heap.length > 0) {
      const [du, u] = pop();
      if (du > (dist.get(u) ?? Infinity)) continue;
      if (best != null && du >= best.yards) break;
      const end = ends.get(u);
      if (end != null && Number.isFinite(end) && (best == null || du + end < best.yards)) best = { yards: du + end, last: u };
      for (const { to, yards } of this.out[u]) {
        if (du + yards < (dist.get(to) ?? Infinity)) {
          dist.set(to, du + yards);
          previous.set(to, u);
          push(du + yards, to);
        }
      }
    }
    if (best == null || !Number.isFinite(best.yards)) return null;
    const chokes = [best.last];
    for (let at = previous.get(best.last); at != null; at = previous.get(at)) chokes.unshift(at);
    return { yards: best.yards, chokes };
  }

  // Cheapest yards from one choke to every choke, Infinity when not connected.
  distances(from: number): number[] {
    const dist = new Array<number>(this.out.length).fill(Infinity);
    const done = new Array<boolean>(this.out.length).fill(false);
    dist[from] = 0;
    const heap: [number, number][] = [[0, from]];
    while (heap.length > 0) {
      let best = 0;
      for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[best][0]) best = i;
      const [du, u] = heap[best];
      heap[best] = heap[heap.length - 1];
      heap.pop();
      if (done[u]) continue;
      done[u] = true;
      for (const { to, yards } of this.out[u]) {
        if (du + yards < dist[to]) {
          dist[to] = du + yards;
          heap.push([dist[to], to]);
        }
      }
    }
    return dist;
  }

  placeSeeds(place: number, side: 2 | 3): Map<number, number> {
    const seeds = new Map<number, number>();
    const { placeChokes } = this.baked;
    for (let i = 0; i < placeChokes.length; i += 4) {
      if (placeChokes[i] === place && Number.isFinite(placeChokes[i + side]) && placeChokes[i + side] >= 0) seeds.set(placeChokes[i + 1], placeChokes[i + side]);
    }
    return seeds;
  }

  // Walking route between two places through chokes; [] chokes when they share a region.
  placeRoute(from: number, to: number): ChokeRoute | null {
    const region = this.baked.placeRegion;
    if (region[from] < 0 || region[to] < 0) return null;
    if (region[from] === region[to]) return { yards: 0, chokes: [] };
    return this.route(this.placeSeeds(from, 2), this.placeSeeds(to, 3));
  }
}

const PRUNE_EPSILON = 1e-6;

// Drops a -> c when a kept a -> b -> c, b bordering a region a and c share, costs no more. Longest edges go first
// and each test reads the edges still kept, so every shortest walk over the chokes keeps its yards and reachability.
export function pruneDominatedEdges(chokes: number[], chokeEdges: number[]): { edges: number[]; removed: number } {
  const count = chokes.length / 5;
  const out: Map<number, number>[] = Array.from({ length: count }, () => new Map<number, number>());
  for (let i = 0; i < chokeEdges.length; i += 3) {
    const [a, c, yards] = [chokeEdges[i], chokeEdges[i + 1], chokeEdges[i + 2]];
    if (!(a >= 0 && a < count && c >= 0 && c < count) || !(yards >= 0)) throw new Error(`gen-passages: bad choke edge ${a} -> ${c} (${yards} yd)`);
    if (out[a].has(c)) throw new Error(`gen-passages: choke edge ${a} -> ${c} listed twice`);
    out[a].set(c, yards);
  }
  const borders = (choke: number, region: number): boolean => chokes[choke * 5 + 3] === region || chokes[choke * 5 + 4] === region;
  const order = Array.from({ length: chokeEdges.length / 3 }, (_, k) => k).sort((x, y) => chokeEdges[y * 3 + 2] - chokeEdges[x * 3 + 2] || x - y);
  let removed = 0;
  for (const k of order) {
    const [a, c, yards] = [chokeEdges[k * 3], chokeEdges[k * 3 + 1], chokeEdges[k * 3 + 2]];
    const shared = [chokes[a * 5 + 3], chokes[a * 5 + 4]].filter((region) => borders(c, region));
    for (const [b, first] of out[a]) {
      if (b === c || !shared.some((region) => borders(b, region))) continue;
      const second = out[b].get(c);
      if (second != null && first + second <= yards + PRUNE_EPSILON) {
        out[a].delete(c);
        removed++;
        break;
      }
    }
  }
  const edges: number[] = [];
  for (let i = 0; i < chokeEdges.length; i += 3) if (out[chokeEdges[i]].has(chokeEdges[i + 1])) edges.push(chokeEdges[i], chokeEdges[i + 1], chokeEdges[i + 2]);
  return { edges, removed };
}

// Yards of the cheapest walk over the chokes from each choke to each other, Infinity when none.
export function chokeDistances(chokes: number[], chokeEdges: number[]): number[][] {
  const graph = new ChokeGraph({ chokes, chokeEdges, placeRegion: [], placeChokes: [] });
  const count = chokes.length / 5;
  return Array.from({ length: count }, (_, from) => graph.distances(from));
}

const MIRROR_PENALTY = 1e9;

// A Walks.lua walk the navmesh walks can still miss on the choke graph where its path crosses a frontier far from
// the choke, at a spot blocked one way. For each such walk, take the route needing the fewest choke edges or place
// sides blocked one way, and give exactly those the yards of their other way. True one-way drops stay one way.
function mirrorFailing(data: Pick<Baked, "chokes" | "chokeEdges" | "placeRegion" | "placeChokes">, walks: number[], gridWalks: Set<string>): { mirroredEdges: string[]; mirroredSides: string[] } {
  const mirroredEdges: string[] = [];
  const mirroredSides: string[] = [];
  const graph = (): ChokeGraph => new ChokeGraph(data);
  let strict = graph();
  for (let i = 0; i < walks.length; i += 4) {
    const [from, to, there, back] = walks.slice(i, i + 4);
    for (const [a, b, yards] of [
      [from, to, there],
      [to, from, back],
    ]) {
      if (yards < 0 || !gridWalks.has(`${a}>${b}`) || strict.placeRoute(a, b) != null) continue;
      const edges = new Map<string, number>();
      for (let e = 0; e < data.chokeEdges.length; e += 3) edges.set(`${data.chokeEdges[e]}>${data.chokeEdges[e + 1]}`, data.chokeEdges[e + 2]);
      const extra: number[] = [];
      for (let e = 0; e < data.chokeEdges.length; e += 3) {
        if (!edges.has(`${data.chokeEdges[e + 1]}>${data.chokeEdges[e]}`)) extra.push(data.chokeEdges[e + 1], data.chokeEdges[e], data.chokeEdges[e + 2] + MIRROR_PENALTY);
      }
      const sides = data.placeChokes.map((value, k) => {
        if (k % 4 < 2 || Number.isFinite(value)) return value;
        const other = data.placeChokes[k % 4 === 2 ? k + 1 : k - 1];
        return Number.isFinite(other) ? other + MIRROR_PENALTY : value;
      });
      const route = new ChokeGraph({ ...data, chokeEdges: [...data.chokeEdges, ...extra], placeChokes: sides }).placeRoute(a, b);
      if (route == null || route.chokes.length === 0) continue;
      const side = (place: number, choke: number, offset: 2 | 3): void => {
        for (let k = 0; k < data.placeChokes.length; k += 4) {
          if (data.placeChokes[k] !== place || data.placeChokes[k + 1] !== choke || Number.isFinite(data.placeChokes[k + offset])) continue;
          data.placeChokes[k + offset] = data.placeChokes[k + 5 - offset];
          mirroredSides.push(`place ${place} ${offset === 2 ? "to" : "from"} choke ${choke}: ${Math.round(data.placeChokes[k + offset])} yd`);
        }
      };
      side(a, route.chokes[0], 2);
      side(b, route.chokes[route.chokes.length - 1], 3);
      for (let k = 1; k < route.chokes.length; k++) {
        const [u, v] = [route.chokes[k - 1], route.chokes[k]];
        if (edges.has(`${u}>${v}`)) continue;
        const yards = edges.get(`${v}>${u}`);
        if (yards == null) throw new Error(`gen-passages: mirrored route uses missing choke edge ${u} -> ${v}`);
        data.chokeEdges.push(u, v, yards);
        edges.set(`${u}>${v}`, yards);
        mirroredEdges.push(`choke ${u} -> choke ${v}: ${Math.round(yards)} yd`);
      }
      strict = graph();
    }
  }
  return { mirroredEdges, mirroredSides };
}

export function bakePassages(input: BakeInput): Baked {
  const { walkPlaces, walks, cellYards } = input;
  const known = new Map<number, string>();
  for (const entry of input.knownNoGridPath) {
    const place = walkPlaces.findIndex((pos) => pos.continent === entry.continent && pos.x === entry.x && pos.y === entry.y);
    if (place < 0) throw new Error(`gen-passages: known no-path place ${entry.continent}:${entry.x},${entry.y} (${entry.reason}) is not a walk place`);
    known.set(place, entry.reason);
  }
  if (walks.length % 4 !== 0) throw new Error(`gen-passages: ${walks.length} walk numbers is not a list of [from, to, there, back]`);
  for (let i = 0; i < walks.length; i += 4) {
    for (const place of [walks[i], walks[i + 1]]) {
      if (!Number.isInteger(place) || place < 0 || place >= walkPlaces.length) throw new Error(`gen-passages: walk ${i / 4} names missing place ${place}`);
    }
  }
  if (!(cellYards > 0)) throw new Error(`gen-passages: cellYards ${cellYards} is not > 0`);

  const maps: PassagesData["maps"] = [];
  const grids: VoteGrid[] = [];
  const chokes: number[] = [];
  const chokeEdges: number[] = [];
  const placeRegion = new Array<number>(walkPlaces.length).fill(-1);
  const rawPlaceChokes: number[] = [];
  const samples: number[] = [];
  const noGridPath: string[] = [];
  const unknownNoGridPath: string[] = [];
  const skipped = new Set<string>();
  const knownUsed = new Set<number>();
  const gridWalks = new Set<string>();
  const stats: MapStats[] = [];
  const preciseMaps: PreciseMap[] = [];
  const seen = new Set<number>();
  let regionOffset = 0;
  let chokeOffset = 0;

  for (const { nav, regions } of input.maps) {
    if (seen.has(nav.map)) throw new Error(`gen-passages: map ${nav.map} baked twice`);
    seen.add(nav.map);
    if (regions.regionOf.length !== nav.nodeCount) throw new Error(`gen-passages: map ${nav.map} regions cover ${regions.regionOf.length} of ${nav.nodeCount} nodes`);
    const graph = fineGraph(nav);
    const search = new Search(graph, regions.regionOf);

    const places: number[] = [];
    const placeNode = new Map<number, number>();
    const unattached: string[] = [];
    walkPlaces.forEach((pos, index) => {
      if (pos.continent !== nav.map) return;
      const node = attachPlace(nav, graph, pos);
      if (node == null) unattached.push(placeLabel(index, pos));
      else {
        places.push(index);
        placeNode.set(index, node);
        placeRegion[index] = regionOffset + regions.regionOf[node];
      }
    });
    if (unattached.length > 0) {
      throw new Error(`gen-passages: no walkable node within ${ATTACH_YARDS} yd of ${unattached.length} places on map ${nav.map}:\n${unattached.join("\n")}`);
    }
    const nodeOfPlace = (place: number): number => {
      const node = placeNode.get(place);
      if (node == null) throw new Error(`gen-passages: place ${place} is not on map ${nav.map}`);
      return node;
    };

    const chokesOf: number[][] = Array.from({ length: regions.regionCount }, () => []);
    const placesOf: number[][] = Array.from({ length: regions.regionCount }, () => []);
    regions.chokes.forEach((choke, c) => {
      if (choke.a === choke.b || choke.a < 0 || choke.b >= regions.regionCount) throw new Error(`gen-passages: map ${nav.map} choke ${c} joins regions ${choke.a} and ${choke.b}`);
      chokesOf[choke.a].push(c);
      chokesOf[choke.b].push(c);
      chokes.push(nav.map, round1(choke.pos.x), round1(choke.pos.y), regionOffset + choke.a, regionOffset + choke.b);
    });
    for (const place of places) placesOf[regions.regionOf[nodeOfPlace(place)]].push(place);
    const layer = layerNodes(nav, graph);
    const votes = cellVotes(nav, graph, regions, regionOffset, cellYards, layer);
    grids.push(votes);
    const preciseMap =
      input.precise == null
        ? null
        : new PreciseMap({ nav, graph, regions, layer, regionOffset, minX: votes.minX, minY: votes.minY, rows: votes.rows * 2, cols: votes.cols * 2, cellYards: cellYards / 2 });
    if (preciseMap != null) preciseMaps.push(preciseMap);

    const spots = chokeSpots(graph, regions);
    const toPlace = new Map<string, number>();
    const edges = new Map<number, number>();
    regions.chokes.forEach((choke, c) => {
      for (const region of [choke.a, choke.b]) {
        const others = chokesOf[region].filter((other) => other !== c);
        const otherSpots = others.map((other) => spots[other]);
        const otherNodes = otherSpots.flatMap((spot) => spot.nodes);
        const placeNodes = placesOf[region].map(nodeOfPlace);
        if (others.length === 0 && placeNodes.length === 0 && preciseMap == null) continue;
        const fieldTargets = preciseMap == null ? [] : preciseMap.fieldTargets(region);
        const dist = search.run(spots[c], region, [...otherNodes, ...placeNodes, ...fieldTargets]);
        const reach = spotYards(otherSpots, dist, 0);
        others.forEach((other, k) => {
          const key = c * regions.chokes.length + other;
          if (reach[k] < (edges.get(key) ?? Infinity)) edges.set(key, reach[k]);
        });
        placesOf[region].forEach((place, k) => toPlace.set(`${place}:${c}`, dist[otherNodes.length + k]));
        if (preciseMap != null) preciseMap.chokeField(c, region, dist, otherNodes.length + placeNodes.length);
      }
    });
    if (preciseMap != null) preciseMap.countFalseShortcuts(edges, chokesOf);
    for (const key of [...edges.keys()].sort((a, b) => a - b)) {
      chokeEdges.push(chokeOffset + Math.floor(key / regions.chokes.length), chokeOffset + (key % regions.chokes.length), edges.get(key) ?? Infinity);
    }
    for (const place of places) {
      const region = regions.regionOf[nodeOfPlace(place)];
      const own = chokesOf[region];
      if (own.length === 0 && preciseMap == null) continue;
      const ownSpots = own.map((c) => spots[c]);
      const ownNodes = ownSpots.flatMap((spot) => spot.nodes);
      const fieldTargets = preciseMap == null ? [] : preciseMap.fieldTargets(region);
      const dist = search.run({ nodes: [nodeOfPlace(place)], yards: [0] }, region, [...ownNodes, ...fieldTargets]);
      const yards = spotYards(ownSpots, dist, 0);
      own.forEach((c, k) => {
        const back = toPlace.get(`${place}:${c}`);
        if (back == null) throw new Error(`gen-passages: map ${nav.map} lost the yards from choke ${c} to place ${place}`);
        rawPlaceChokes.push(place, chokeOffset + c, yards[k], back);
      });
      if (preciseMap != null) preciseMap.placeField(place, walkPlaces[place], region, dist, ownNodes.length);
    }

    const mapSamples: number[] = [];
    let sameNode = 0;
    for (const place of places) {
      const partners: { to: number; baked: number; walk: number }[] = [];
      for (let i = 0; i < walks.length; i += 4) {
        if (walks[i] === place && walks[i + 2] >= 0) partners.push({ to: walks[i + 1], baked: walks[i + 2], walk: i / 4 });
        if (walks[i + 1] === place && walks[i + 3] >= 0) partners.push({ to: walks[i], baked: walks[i + 3], walk: i / 4 });
      }
      if (partners.length === 0) continue;
      const grid = search.run({ nodes: [nodeOfPlace(place)], yards: [0] }, -1, partners.map((partner) => nodeOfPlace(partner.to)));
      partners.forEach((partner, k) => {
        if (grid[k] === Infinity) {
          const line = `walk ${partner.walk}: place ${place} -> place ${partner.to} (${partner.baked} yd in Walks.lua)`;
          const reason = known.get(partner.to);
          if (reason == null) unknownNoGridPath.push(line);
          else {
            noGridPath.push(`${line}: ${reason}`);
            skipped.add(`${place}>${partner.to}`);
            knownUsed.add(partner.to);
          }
        } else if (grid[k] === 0) {
          sameNode++;
          gridWalks.add(`${place}>${partner.to}`);
        }
        else {
          mapSamples.push(partner.baked / grid[k]);
          gridWalks.add(`${place}>${partner.to}`);
        }
      });
    }
    samples.push(...mapSamples);

    stats.push({
      continent: nav.map,
      nodes: nav.nodeCount,
      regions: regions.regionCount,
      chokes: regions.chokes.length,
      chokeEdges: edges.size,
      keptEdges: edges.size,
      places: places.length,
      walkScale: mapSamples.length > 0 ? median(mapSamples) : null,
      samples: mapSamples.length,
      sameNodeSamples: sameNode,
      rowBytes: 0,
    });
    regionOffset += regions.regionCount;
    chokeOffset += regions.chokes.length;
  }

  const homeless = walkPlaces.flatMap((pos, index) => (seen.has(pos.continent) ? [] : [placeLabel(index, pos)]));
  if (homeless.length > 0) throw new Error(`gen-passages: ${homeless.length} places are on maps with no nav:\n${homeless.join("\n")}`);

  const { mirroredEdges, mirroredSides } = mirrorFailing({ chokes, chokeEdges, placeRegion, placeChokes: rawPlaceChokes }, walks, gridWalks);
  const core = coreRegions(chokes, chokeEdges);
  grids.forEach((grid, k) => {
    const map = regionMap(grid, core, cellYards);
    maps.push(map);
    stats[k].rowBytes = map.rows.reduce((sum, row) => sum + row.length, 0);
  });
  const graph = new ChokeGraph({ chokes, chokeEdges, placeRegion, placeChokes: rawPlaceChokes });
  const unconnected: string[] = [];
  for (let i = 0; i < walks.length; i += 4) {
    const [from, to, there, back] = walks.slice(i, i + 4);
    const blocked = (a: number, b: number, yards: number): boolean => yards >= 0 && !skipped.has(`${a}>${b}`) && graph.placeRoute(a, b) == null;
    const broken = blocked(from, to, there) || blocked(to, from, back);
    if (broken) unconnected.push(`place ${from} -> place ${to} (map ${walkPlaces[from].continent}, regions ${placeRegion[from]} / ${placeRegion[to]}, ${there} / ${back} yd)`);
  }
  if (unconnected.length > 0) {
    throw new Error(`gen-passages: ${unconnected.length} Walks.lua pairs the passages do not connect:\n${unconnected.join("\n")}`);
  }
  if (unknownNoGridPath.length > 0) {
    throw new Error(`gen-passages: ${unknownNoGridPath.length} Walks.lua walks have no navmesh path and no KnownNoGridPath entry:\n${unknownNoGridPath.join("\n")}`);
  }
  const stale = [...known].filter(([place]) => !knownUsed.has(place));
  if (stale.length > 0) {
    throw new Error(`gen-passages: stale KnownNoGridPath entries, the navmesh now reaches them:\n${stale.map(([place, reason]) => `${placeLabel(place, walkPlaces[place])}: ${reason}`).join("\n")}`);
  }
  if (samples.length === 0) throw new Error("gen-passages: no Walks.lua walk to measure walkScale on");
  const walkScale = median(samples);

  const scaled = (yards: number): number => (yards === Infinity ? -1 : Math.round(yards * walkScale));
  for (let i = 2; i < chokeEdges.length; i += 3) chokeEdges[i] = scaled(chokeEdges[i]);
  const placeChokes = rawPlaceChokes.map((value, i) => (i % 4 >= 2 ? scaled(value) : value));
  const shipped = input.pruneEdges ? pruneDominatedEdges(chokes, chokeEdges).edges : chokeEdges;
  for (const map of stats) {
    map.keptEdges = 0;
    for (let i = 0; i < shipped.length; i += 3) if (chokes[shipped[i] * 5] === map.continent) map.keptEdges++;
  }
  const options = input.precise;
  const precise = options == null ? null : joinPrecise(preciseMaps.map((map) => map.finish(walkScale, options.excessStepYards, walkPlaces.length)), walkPlaces.length);
  return { walkScale, maps, chokes, chokeEdges: shipped, placeRegion, placeChokes, stats, noGridPath, mirroredEdges, mirroredSides, precise };
}
