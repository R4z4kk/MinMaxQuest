import { CONSTANTS } from "../core/constants";
import { distance, type WorldPos } from "../core/geometry";
import type { PassagesData } from "../data/generated/passages";
import { coreRegions } from "./passageCore";
import { decodeRow } from "./passageRows";

export interface PassageField {
  // Walking yards from the field's source; null when pos has no region or sits in a one-way pocket (see coreRegions),
  // Infinity when not connected.
  yardsTo(pos: WorldPos): number | null;
  // Same nulls for the place's baked region.
  yardsToPlace(place: number): number | null;
  // Chokepoints to cross in order, each with the walking yards left from it to pos and the region it leads into;
  // [] in the same region; null when pos has no region, sits in a one-way pocket or is not connected. A precise
  // fromPoint puts the grid turns of its own region first, tagged with that region.
  via(pos: WorldPos): ViaStep[] | null;
}

export interface ViaStep {
  pos: WorldPos;
  rest: number;
  region: number;
}

export interface Passages {
  regionAt(pos: WorldPos): number | null;
  // One Dijkstra over the chokes; null when pos has no region or sits in a one-way pocket.
  fromPoint(pos: WorldPos): PassageField | null;
  // Cached per place, for the life of this Passages; null like fromPoint for the place's baked region.
  fromPlace(place: number): PassageField | null;
}

// Precise mode (travel/regionWalk.ts): one 16 yd grid search from a source, bounded to its region.
export interface RegionField {
  // Grid yards to pos's cell plus the straight line inside it; null when that cell is closed or not reached. Past a
  // truncated search, an open cell of the region answers max(frontier x walkScale, straight line x detourFactor).
  yardsTo(pos: WorldPos): number | null;
  yardsToChoke(choke: number): number | null;
  // Turns at cell centres from the source towards pos, simplified by grid sight, pos excluded.
  pathTo(pos: WorldPos): WorldPos[] | null;
}

// Precise mode: a grid search rooted at the arrow's target, grown a few cells per tick (travel/regionWalk.ts).
export interface TargetField {
  // Settles up to `cells` more cells; true once the field is complete (domain exhausted or MAX_TARGET_CELLS).
  grow(cells: number): boolean;
  // Grid turns from pos's cell to the target, smoothed by sight like RegionField.pathTo; null until pos's cell is settled.
  pathFrom(pos: WorldPos): WorldPos[] | null;
  // Whether pos's cell is settled, without the turns: pathFrom is not null.
  reaches(pos: WorldPos): boolean;
}

export interface RegionWalk {
  // null when pos's cell is closed or the search fails; the search stops after MAX_SEARCH_CELLS cells.
  from(pos: WorldPos, region: number): RegionField | null;
  // Same domain as from, steps reversed; null when target's cell is closed or off the grid, or on error.
  toward(target: WorldPos, region: number): TargetField | null;
  // Grid line from a's cell to b's cell, each step allowed by the cell it leaves.
  sees(a: WorldPos, b: WorldPos): boolean;
}

interface RegionMap {
  minX: number;
  minY: number;
  cellYards: number;
  cols: number;
  rows: string[];
  decoded: Map<number, number[]>;
}

interface Network {
  chokePos: WorldPos[];
  regionChokes: Map<number, number[]>;
  edgeTo: number[][];
  edgeYards: number[][];
  heap: number[];
  heapPos: number[];
}

interface Arrival {
  choke: number;
  yards: number;
}

const NONE = -1;
const CHOKE_STRIDE = 5;
const EDGE_STRIDE = 3;
const PLACE_CHOKE_STRIDE = 4;
const HASH_MODULUS = 4294967291;
const HASH_BASE = 31;
const HASH_DECIYARDS = 10;
let runs = 0;

// Dijkstra runs since module load.
export function passageRuns(): number {
  return runs;
}

function fail(message: string): never {
  throw new Error("passages: " + message);
}

function hashMod(value: number): number {
  return value - Math.floor(value / HASH_MODULUS) * HASH_MODULUS;
}

// Order-sensitive hash of the walk places at 0.1 yd, in plain double arithmetic so JS and Lua 5.1 agree.
export function walkPlacesHash(places: WorldPos[]): number {
  let hash = hashMod(places.length);
  for (const place of places) {
    for (const value of [place.continent, Math.round(place.x * HASH_DECIYARDS), Math.round(place.y * HASH_DECIYARDS)]) {
      hash = hashMod(hash * HASH_BASE + hashMod(value));
    }
  }
  return hash;
}

function isIndex(value: number, length: number): boolean {
  return value >= 0 && value < length && Math.floor(value) === value;
}

function filled(length: number, value: number): number[] {
  const values: number[] = [];
  for (let i = 0; i < length; i++) values.push(value);
  return values;
}

function walkYards(a: WorldPos, b: WorldPos): number {
  return distance(a, b) * CONSTANTS.detourFactor.value;
}

function cellRegion(map: RegionMap, row: number, col: number): number {
  if (row < 0 || row >= map.rows.length || col < 0 || col >= map.cols) return NONE;
  let ids = map.decoded.get(row);
  if (ids == null) {
    ids = decodeRow(map.rows[row]);
    if (ids.length !== map.cols) fail("map row " + row + " has " + ids.length + " cells, expected " + map.cols);
    map.decoded.set(row, ids);
  }
  return ids[col];
}

function gap(low: number, size: number, value: number): number {
  if (value < low) return low - value;
  if (value > low + size) return value - low - size;
  return 0;
}

function regionOn(map: RegionMap, pos: WorldPos): number | null {
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) fail("position " + pos.x + ", " + pos.y + " is not finite");
  const row = Math.floor((pos.x - map.minX) / map.cellYards);
  const col = Math.floor((pos.y - map.minY) / map.cellYards);
  const here = cellRegion(map, row, col);
  if (here !== NONE) return here;
  let best = NONE;
  let bestGap = Infinity;
  for (let dRow = -1; dRow <= 1; dRow++) {
    for (let dCol = -1; dCol <= 1; dCol++) {
      const region = cellRegion(map, row + dRow, col + dCol);
      if (region === NONE) continue;
      const dx = gap(map.minX + (row + dRow) * map.cellYards, map.cellYards, pos.x);
      const dy = gap(map.minY + (col + dCol) * map.cellYards, map.cellYards, pos.y);
      const squared = dx * dx + dy * dy;
      if (squared < bestGap) {
        bestGap = squared;
        best = region;
      }
    }
  }
  return best === NONE ? null : best;
}

function buildMaps(data: PassagesData): Map<number, RegionMap> {
  const maps = new Map<number, RegionMap>();
  for (const map of data.maps) {
    if (maps.has(map.continent)) fail("two maps for continent " + map.continent);
    if (!(map.cellYards > 0) || !isIndex(map.cols, Infinity) || map.cols === 0) fail("bad map grid on continent " + map.continent);
    maps.set(map.continent, { minX: map.minX, minY: map.minY, cellYards: map.cellYards, cols: map.cols, rows: map.rows, decoded: new Map<number, number[]>() });
  }
  return maps;
}

function buildNetwork(data: PassagesData): Network {
  const { chokes, chokeEdges } = data;
  if (chokes.length % CHOKE_STRIDE !== 0) fail("chokes length " + chokes.length + " is not a multiple of " + CHOKE_STRIDE);
  if (chokeEdges.length % EDGE_STRIDE !== 0) fail("chokeEdges length " + chokeEdges.length + " is not a multiple of " + EDGE_STRIDE);
  const count = chokes.length / CHOKE_STRIDE;
  const chokePos: WorldPos[] = [];
  const regionChokes = new Map<number, number[]>();
  const edgeTo: number[][] = [];
  const edgeYards: number[][] = [];
  const addToRegion = (region: number, choke: number): void => {
    if (!isIndex(region, Infinity)) fail("choke " + choke + " has bad region " + region);
    const list = regionChokes.get(region);
    if (list == null) regionChokes.set(region, [choke]);
    else list.push(choke);
  };
  for (let choke = 0; choke < count; choke++) {
    const at = choke * CHOKE_STRIDE;
    chokePos.push({ continent: chokes[at], x: chokes[at + 1], y: chokes[at + 2] });
    if (chokes[at + 3] === chokes[at + 4]) fail("choke " + choke + " joins region " + chokes[at + 3] + " to itself");
    addToRegion(chokes[at + 3], choke);
    addToRegion(chokes[at + 4], choke);
    edgeTo.push([]);
    edgeYards.push([]);
  }
  for (let at = 0; at < chokeEdges.length; at += EDGE_STRIDE) {
    const from = chokeEdges[at];
    const to = chokeEdges[at + 1];
    const yards = chokeEdges[at + 2];
    if (!isIndex(from, count) || !isIndex(to, count) || from === to || !(yards >= 0) || yards === Infinity) {
      fail("bad choke edge " + from + " -> " + to + " (" + yards + " yd)");
    }
    edgeTo[from].push(to);
    edgeYards[from].push(yards);
  }
  return { chokePos, regionChokes, edgeTo, edgeYards, heap: filled(count, NONE), heapPos: filled(count, NONE) };
}

function borders(data: PassagesData, choke: number, region: number): boolean {
  const at = choke * CHOKE_STRIDE;
  return data.chokes[at + 3] === region || data.chokes[at + 4] === region;
}

function otherSide(data: PassagesData, choke: number, region: number): number {
  const at = choke * CHOKE_STRIDE;
  if (data.chokes[at + 3] === region) return data.chokes[at + 4];
  if (data.chokes[at + 4] === region) return data.chokes[at + 3];
  return fail("choke " + choke + " does not border region " + region);
}

// Region each choke of the chain leads into, walking back from the target region: a leg runs in the region its
// next choke is entered from.
function enteredRegions(data: PassagesData, chain: number[], target: number): number[] {
  const entered: number[] = [];
  let next = target;
  for (let i = chain.length - 1; i >= 0; i--) {
    if (!borders(data, chain[i], next)) fail("choke " + chain[i] + " does not border region " + next + " on its walk");
    entered[i] = next;
    if (i > 0) {
      const before = otherSide(data, chain[i], next);
      next = borders(data, chain[i - 1], before) ? before : next;
    }
  }
  return entered;
}

// Offsets into placeChokes, per place.
function buildPlaceEntries(data: PassagesData, placeCount: number, chokeCount: number): number[][] {
  const { placeChokes, placeRegion } = data;
  if (placeRegion.length !== placeCount) fail("placeRegion has " + placeRegion.length + " entries for " + placeCount + " walk places");
  if (placeChokes.length % PLACE_CHOKE_STRIDE !== 0) fail("placeChokes length " + placeChokes.length + " is not a multiple of " + PLACE_CHOKE_STRIDE);
  const entries: number[][] = [];
  for (let place = 0; place < placeCount; place++) entries.push([]);
  for (let at = 0; at < placeChokes.length; at += PLACE_CHOKE_STRIDE) {
    const place = placeChokes[at];
    const choke = placeChokes[at + 1];
    if (!isIndex(place, placeCount) || !isIndex(choke, chokeCount)) fail("bad place choke " + place + " / " + choke);
    if (!borders(data, choke, placeRegion[place])) fail("choke " + choke + " does not border the region of place " + place);
    for (let side = 2; side <= 3; side++) {
      const yards = placeChokes[at + side];
      if (yards !== NONE && !(yards >= 0 && yards < Infinity)) fail("bad yards " + yards + " for place " + place + " / choke " + choke);
    }
    entries[place].push(at);
  }
  return entries;
}

function siftUp(net: Network, dist: number[], start: number): void {
  const { heap, heapPos } = net;
  let index = start;
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (dist[heap[parent]] <= dist[heap[index]]) return;
    const up = heap[index];
    heap[index] = heap[parent];
    heap[parent] = up;
    heapPos[heap[index]] = index;
    heapPos[up] = parent;
    index = parent;
  }
}

function siftDown(net: Network, dist: number[], size: number): void {
  const { heap, heapPos } = net;
  let index = 0;
  while (true) {
    const left = index * 2 + 1;
    let smallest = index;
    if (left < size && dist[heap[left]] < dist[heap[smallest]]) smallest = left;
    if (left + 1 < size && dist[heap[left + 1]] < dist[heap[smallest]]) smallest = left + 1;
    if (smallest === index) return;
    const down = heap[index];
    heap[index] = heap[smallest];
    heap[smallest] = down;
    heapPos[heap[index]] = index;
    heapPos[down] = smallest;
    index = smallest;
  }
}

// dist must hold the seed yards (Infinity elsewhere); fills dist and prev with the shortest walks over the chokes.
function dijkstra(net: Network, dist: number[], prev: number[]): void {
  runs += 1;
  const { heap, heapPos, edgeTo, edgeYards } = net;
  let size = 0;
  for (let choke = 0; choke < dist.length; choke++) {
    heapPos[choke] = NONE;
    if (dist[choke] === Infinity) continue;
    heap[size] = choke;
    heapPos[choke] = size;
    size += 1;
    siftUp(net, dist, size - 1);
  }
  while (size > 0) {
    const current = heap[0];
    size -= 1;
    heapPos[current] = NONE;
    if (size > 0) {
      heap[0] = heap[size];
      heapPos[heap[0]] = 0;
      siftDown(net, dist, size);
    }
    const targets = edgeTo[current];
    for (let i = 0; i < targets.length; i++) {
      const next = targets[i];
      const candidate = dist[current] + edgeYards[current][i];
      if (candidate >= dist[next]) continue;
      dist[next] = candidate;
      prev[next] = current;
      if (heapPos[next] === NONE) {
        heap[size] = next;
        heapPos[next] = size;
        size += 1;
      }
      siftUp(net, dist, heapPos[next]);
    }
  }
}

// Grid turns towards end, each with the walking yards left from it to end plus endRest.
export function turnSteps(turns: WorldPos[], end: WorldPos, endRest: number, region: number, scale: number): ViaStep[] {
  const steps: ViaStep[] = [];
  let rest = endRest;
  let next = end;
  for (let i = turns.length - 1; i >= 0; i--) {
    rest += distance(turns[i], next) * scale;
    steps[i] = { pos: turns[i], rest, region };
    next = turns[i];
  }
  return steps;
}

// walk (precise mode) refines the legs inside the region of fromPoint's pos; null keeps every answer light.
export function createPassages(data: PassagesData, walkPlaces: WorldPos[], walk: RegionWalk | null = null): Passages {
  const hash = walkPlacesHash(walkPlaces);
  if (data.source.walkPlacesHash !== hash) {
    fail("baked against other walk places (hash " + data.source.walkPlacesHash + ", travel data has " + hash + "): regenerate passages after gen:travel");
  }
  const maps = buildMaps(data);
  const net = buildNetwork(data);
  const chokeCount = net.chokePos.length;
  const placeEntries = buildPlaceEntries(data, walkPlaces.length, chokeCount);
  const placeFields = new Map<number, PassageField>();
  const core = coreRegions(data.chokes, data.chokeEdges);

  const regionAt = (pos: WorldPos): number | null => {
    const map = maps.get(pos.continent);
    return map == null ? null : regionOn(map, pos);
  };
  const freeRegion = (pos: WorldPos): number | null => {
    const region = regionAt(pos);
    return region != null && core.has(region) ? region : null;
  };
  const checkPlace = (place: number): void => {
    if (!isIndex(place, walkPlaces.length)) fail("place " + place + " is not a walk place");
  };
  const placeFreeRegion = (place: number): number | null => {
    checkPlace(place);
    const region = data.placeRegion[place];
    return region !== NONE && core.has(region) ? region : null;
  };

  const field = (source: WorldPos, region: number, dist: number[], grid: RegionField | null): PassageField => {
    const prev = filled(chokeCount, NONE);
    dijkstra(net, dist, prev);
    const arrival = (pos: WorldPos, target: number): Arrival => {
      const best: Arrival = { choke: NONE, yards: Infinity };
      const ends = net.regionChokes.get(target);
      if (ends == null) return best;
      for (const choke of ends) {
        const yards = dist[choke] + walkYards(net.chokePos[choke], pos);
        if (yards < best.yards) {
          best.choke = choke;
          best.yards = yards;
        }
      }
      return best;
    };
    return {
      yardsTo(pos: WorldPos): number | null {
        const target = freeRegion(pos);
        if (target == null) return null;
        if (target !== region) return arrival(pos, target).yards;
        return (grid == null ? null : grid.yardsTo(pos)) ?? walkYards(source, pos);
      },
      yardsToPlace(place: number): number | null {
        const target = placeFreeRegion(place);
        if (target == null) return null;
        if (target === region) return (grid == null ? null : grid.yardsTo(walkPlaces[place])) ?? walkYards(source, walkPlaces[place]);
        let best = Infinity;
        for (const at of placeEntries[place]) {
          const toPlace = data.placeChokes[at + 3];
          if (toPlace !== NONE) best = Math.min(best, dist[data.placeChokes[at + 1]] + toPlace);
        }
        return best;
      },
      via(pos: WorldPos): ViaStep[] | null {
        const target = freeRegion(pos);
        if (target == null) return null;
        if (target === region) {
          const path = grid == null ? null : grid.pathTo(pos);
          return path == null ? [] : turnSteps(path, pos, 0, region, data.source.walkScale);
        }
        const end = arrival(pos, target);
        if (end.yards === Infinity) return null;
        const chain: number[] = [];
        for (let choke = end.choke; choke !== NONE; choke = prev[choke]) chain.unshift(choke);
        const entered = enteredRegions(data, chain, target);
        const steps: ViaStep[] = [];
        for (let i = 0; i < chain.length; i++) steps.push({ pos: net.chokePos[chain[i]], rest: end.yards - dist[chain[i]], region: entered[i] });
        const path = grid == null ? null : grid.pathTo(steps[0].pos);
        return path == null ? steps : turnSteps(path, steps[0].pos, steps[0].rest, region, data.source.walkScale).concat(steps);
      },
    };
  };

  return {
    regionAt(pos: WorldPos): number | null {
      return regionAt(pos);
    },
    fromPoint(pos: WorldPos): PassageField | null {
      const region = freeRegion(pos);
      if (region == null) return null;
      const grid = walk == null ? null : walk.from(pos, region);
      const dist = filled(chokeCount, Infinity);
      const seeds = net.regionChokes.get(region);
      if (seeds != null) for (const choke of seeds) dist[choke] = (grid == null ? null : grid.yardsToChoke(choke)) ?? walkYards(pos, net.chokePos[choke]);
      return field(pos, region, dist, grid);
    },
    fromPlace(place: number): PassageField | null {
      const region = placeFreeRegion(place);
      if (region == null) return null;
      const cached = placeFields.get(place);
      if (cached != null) return cached;
      const dist = filled(chokeCount, Infinity);
      for (const at of placeEntries[place]) {
        const fromPlace = data.placeChokes[at + 2];
        if (fromPlace !== NONE) dist[data.placeChokes[at + 1]] = fromPlace;
      }
      const made = field(walkPlaces[place], region, dist, null);
      placeFields.set(place, made);
      return made;
    },
  };
}
