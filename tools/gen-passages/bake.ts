import type { WorldPos } from "../../addon/src/core/geometry";
import type { PassagesData } from "../../addon/src/data/generated/passages";
import { encodeRow } from "../../addon/src/travel/passageRows";
import type { NavMap } from "./nav";
import type { Regions } from "./regions";

export interface BakeMap {
  nav: NavMap;
  regions: Regions;
}

export interface BakeInput {
  maps: Iterable<BakeMap>;
  walkPlaces: WorldPos[];
  // TRAVEL.walks: [from place, to place, yards there, yards back], -1 on a blocked side.
  walks: number[];
  cellYards: number;
}

export interface MapStats {
  continent: number;
  nodes: number;
  regions: number;
  chokes: number;
  chokeEdges: number;
  // Choke edges and place sides blocked one way that took the yards of the other way.
  mirrored: number;
  places: number;
  walkScale: number | null;
  samples: number;
  sameNodeSamples: number;
  rowBytes: number;
}

// noGridPath: Walks.lua walks the navmesh cannot walk (a dock atop a lift tower), left out of walkScale.
export type Baked = Omit<PassagesData, "source"> & { walkScale: number; stats: MapStats[]; noGridPath: string[] };

export interface ChokeRoute {
  yards: number;
  chokes: number[];
}

const ATTACH_YARDS = 16;
// A choke is crossed anywhere near its widest node: one node alone can be a one-way slope.
const CHOKE_YARDS = 16;
const ROUND = 10;

// Nodes standing for one point, each with its straight yards to that point.
interface Spot {
  nodes: number[];
  yards: number[];
}

interface FineGraph {
  start: Int32Array;
  to: Int32Array;
  yards: Float32Array;
  px: Float64Array;
  py: Float64Array;
}

function fineGraph(nav: NavMap): FineGraph {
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

class Search {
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

function chokeSpots(graph: FineGraph, regions: Regions): Spot[] {
  const bucket = (x: number, y: number): number => Math.floor(x / CHOKE_YARDS) * 1e6 + Math.floor(y / CHOKE_YARDS);
  const wanted = new Map<number, number[]>();
  const spots: Spot[] = regions.chokes.map((choke, c) => {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const key = bucket(choke.pos.x + dx * CHOKE_YARDS, choke.pos.y + dy * CHOKE_YARDS);
        const list = wanted.get(key);
        if (list == null) wanted.set(key, [c]);
        else if (!list.includes(c)) list.push(c);
      }
    }
    return { nodes: [], yards: [] };
  });
  const { px, py } = graph;
  for (let i = 0; i < px.length; i++) {
    const list = wanted.get(bucket(px[i], py[i]));
    if (list == null) continue;
    for (const c of list) {
      const choke = regions.chokes[c];
      const region = regions.regionOf[i];
      const yards = Math.hypot(px[i] - choke.pos.x, py[i] - choke.pos.y);
      if (yards > CHOKE_YARDS || (region !== choke.a && region !== choke.b)) continue;
      spots[c].nodes.push(i);
      spots[c].yards.push(yards);
    }
  }
  spots.forEach((spot, c) => {
    if (!spot.nodes.includes(regions.chokes[c].node)) throw new Error(`gen-passages: choke ${c} lost its own node ${regions.chokes[c].node}`);
  });
  return spots;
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

function regionMap(nav: NavMap, graph: FineGraph, regions: Regions, offset: number, cellYards: number): PassagesData["maps"][number] {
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
  const groundless = new Set<string>();
  for (let i = 0; i < n; i++) {
    const pos = { continent: nav.map, x: px[i], y: py[i] };
    const ground = nav.nodeAt(pos);
    if (ground == null) {
      const column = `${px[i]},${py[i]}`;
      if (groundless.has(column)) continue;
      groundless.add(column);
    } else if (ground !== i) continue;
    const cell = Math.floor((px[i] - minX) / cellYards) * cols + Math.floor((py[i] - minY) / cellYards);
    votes.push(cell * count + regions.regionOf[i]);
  }
  const sorted = Float64Array.from(votes).sort();
  const cells = new Array<number>(rows * cols).fill(-1);
  let bestCount = 0;
  for (let at = 0; at < sorted.length; ) {
    let end = at + 1;
    while (end < sorted.length && sorted[end] === sorted[at]) end++;
    const cell = Math.floor(sorted[at] / count);
    if (at === 0 || Math.floor(sorted[at - 1] / count) !== cell) bestCount = 0;
    if (end - at > bestCount) {
      bestCount = end - at;
      cells[cell] = offset + (sorted[at] % count);
    }
    at = end;
  }
  const encoded: string[] = [];
  for (let r = 0; r < rows; r++) encoded.push(encodeRow(cells.slice(r * cols, (r + 1) * cols)));
  return { continent: nav.map, minX, minY, cellYards, cols, rows: encoded };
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
      if (yards < (dist.get(choke) ?? Infinity)) {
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
      if (end != null && (best == null || du + end < best.yards)) best = { yards: du + end, last: u };
      for (const { to, yards } of this.out[u]) {
        if (du + yards < (dist.get(to) ?? Infinity)) {
          dist.set(to, du + yards);
          previous.set(to, u);
          push(du + yards, to);
        }
      }
    }
    if (best == null) return null;
    const chokes = [best.last];
    for (let at = previous.get(best.last); at != null; at = previous.get(at)) chokes.unshift(at);
    return { yards: best.yards, chokes };
  }

  placeSeeds(place: number, side: 2 | 3): Map<number, number> {
    const seeds = new Map<number, number>();
    const { placeChokes } = this.baked;
    for (let i = 0; i < placeChokes.length; i += 4) {
      if (placeChokes[i] === place && placeChokes[i + side] >= 0) seeds.set(placeChokes[i + 1], placeChokes[i + side]);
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

export function bakePassages(input: BakeInput): Baked {
  const { walkPlaces, walks, cellYards } = input;
  if (walks.length % 4 !== 0) throw new Error(`gen-passages: ${walks.length} walk numbers is not a list of [from, to, there, back]`);
  for (let i = 0; i < walks.length; i += 4) {
    for (const place of [walks[i], walks[i + 1]]) {
      if (!Number.isInteger(place) || place < 0 || place >= walkPlaces.length) throw new Error(`gen-passages: walk ${i / 4} names missing place ${place}`);
    }
  }
  if (!(cellYards > 0)) throw new Error(`gen-passages: cellYards ${cellYards} is not > 0`);

  const maps: PassagesData["maps"] = [];
  const chokes: number[] = [];
  const chokeEdges: number[] = [];
  const placeRegion = new Array<number>(walkPlaces.length).fill(-1);
  const rawPlaceChokes: number[] = [];
  const samples: number[] = [];
  const noGridPath: string[] = [];
  const stats: MapStats[] = [];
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

    const spots = chokeSpots(graph, regions);
    const toPlace = new Map<string, number>();
    const edges = new Map<number, number>();
    regions.chokes.forEach((choke, c) => {
      for (const region of [choke.a, choke.b]) {
        const others = chokesOf[region].filter((other) => other !== c);
        const otherSpots = others.map((other) => spots[other]);
        const placeNodes = placesOf[region].map(nodeOfPlace);
        if (others.length === 0 && placeNodes.length === 0) continue;
        const dist = search.run(spots[c], region, [...otherSpots.flatMap((spot) => spot.nodes), ...placeNodes]);
        const reach = spotYards(otherSpots, dist, 0);
        others.forEach((other, k) => {
          if (reach[k] !== Infinity) edges.set(c * regions.chokes.length + other, reach[k]);
        });
        const first = dist.length - placeNodes.length;
        placesOf[region].forEach((place, k) => toPlace.set(`${place}:${c}`, dist[first + k]));
      }
    });
    // A choke node can sit on a one-way slope that the rest of its frontier does not have: a walk blocked one way
    // at the choke takes the yards of the other way.
    let mirrored = 0;
    for (const [key, yards] of [...edges]) {
      const reverse = (key % regions.chokes.length) * regions.chokes.length + Math.floor(key / regions.chokes.length);
      if (edges.has(reverse)) continue;
      edges.set(reverse, yards);
      mirrored++;
    }
    for (const key of [...edges.keys()].sort((a, b) => a - b)) {
      chokeEdges.push(chokeOffset + Math.floor(key / regions.chokes.length), chokeOffset + (key % regions.chokes.length), edges.get(key) ?? Infinity);
    }
    for (const place of places) {
      const region = regions.regionOf[nodeOfPlace(place)];
      const own = chokesOf[region];
      if (own.length === 0) continue;
      const ownSpots = own.map((c) => spots[c]);
      const yards = spotYards(ownSpots, search.run({ nodes: [nodeOfPlace(place)], yards: [0] }, region, ownSpots.flatMap((spot) => spot.nodes)), 0);
      own.forEach((c, k) => {
        const back = toPlace.get(`${place}:${c}`);
        if (back == null) throw new Error(`gen-passages: map ${nav.map} lost the yards from choke ${c} to place ${place}`);
        if ((yards[k] === Infinity) !== (back === Infinity)) mirrored++;
        const there = yards[k] === Infinity ? back : yards[k];
        rawPlaceChokes.push(place, chokeOffset + c, there, back === Infinity ? there : back);
      });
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
        if (grid[k] === Infinity) noGridPath.push(`walk ${partner.walk}: place ${place} -> place ${partner.to} (${partner.baked} yd in Walks.lua)`);
        else if (grid[k] === 0) sameNode++;
        else mapSamples.push(partner.baked / grid[k]);
      });
    }
    samples.push(...mapSamples);

    const map = regionMap(nav, graph, regions, regionOffset, cellYards);
    maps.push(map);
    stats.push({
      continent: nav.map,
      nodes: nav.nodeCount,
      regions: regions.regionCount,
      chokes: regions.chokes.length,
      chokeEdges: edges.size,
      mirrored,
      places: places.length,
      walkScale: mapSamples.length > 0 ? median(mapSamples) : null,
      samples: mapSamples.length,
      sameNodeSamples: sameNode,
      rowBytes: map.rows.reduce((sum, row) => sum + row.length, 0),
    });
    regionOffset += regions.regionCount;
    chokeOffset += regions.chokes.length;
  }

  const homeless = walkPlaces.flatMap((pos, index) => (seen.has(pos.continent) ? [] : [placeLabel(index, pos)]));
  if (homeless.length > 0) throw new Error(`gen-passages: ${homeless.length} places are on maps with no nav:\n${homeless.join("\n")}`);

  const graph = new ChokeGraph({ chokes, chokeEdges, placeRegion, placeChokes: rawPlaceChokes });
  const unconnected: string[] = [];
  for (let i = 0; i < walks.length; i += 4) {
    const [from, to, there, back] = walks.slice(i, i + 4);
    const broken = (there >= 0 && graph.placeRoute(from, to) == null) || (back >= 0 && graph.placeRoute(to, from) == null);
    if (broken) unconnected.push(`place ${from} -> place ${to} (map ${walkPlaces[from].continent}, regions ${placeRegion[from]} / ${placeRegion[to]}, ${there} / ${back} yd)`);
  }
  if (unconnected.length > 0) {
    throw new Error(`gen-passages: ${unconnected.length} Walks.lua pairs the passages do not connect:\n${unconnected.join("\n")}`);
  }
  if (samples.length === 0) throw new Error("gen-passages: no Walks.lua walk to measure walkScale on");
  const walkScale = median(samples);

  const scaled = (yards: number): number => (yards === Infinity ? -1 : Math.round(yards * walkScale));
  for (let i = 2; i < chokeEdges.length; i += 3) chokeEdges[i] = scaled(chokeEdges[i]);
  const placeChokes = rawPlaceChokes.map((value, i) => (i % 4 >= 2 ? scaled(value) : value));
  return { walkScale, maps, chokes, chokeEdges, placeRegion, placeChokes, stats, noGridPath };
}
