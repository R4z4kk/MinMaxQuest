import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { inflateSync } from "node:zlib";
import type { WorldPos } from "../../addon/src/core/geometry";

// Port of Shortest Path Forever's format 4 reader (Routing/PathGrid.lua decodeDirectedGrid, decodeFloors,
// decodeLinks and decodeTerrain at NAV_COMMIT); the stream layouts are documented at the top of Nav/Nav0.lua.

export interface NavNode {
  cell: number;
  layer: number;
  value: 1 | 2;
}

export interface NavMap {
  map: number;
  cx0: number;
  cy0: number;
  nx: number;
  ny: number;
  cells: number;
  // Step yards into a water node are multiplied by it.
  swim: number;
  nodeCount: number;
  node(i: number): NavNode;
  nodePos(i: number): WorldPos;
  nodeCluster(i: number): number;
  forEachStep(i: number, visit: (to: number, yards: number) => void): void;
  nodeAt(pos: WorldPos): number | null;
}

const TILE = 1600 / 3;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];
const LITERAL = 47;
const REPEAT = 48;
const LONG_DELTA = 63;
const NO_GROUND = 63;
const SUPPORTED_FORMAT = 4;
const SUPPORTED_FLOOR_FORMAT = 1;
const PACKED_LINE = /^data\.packed\.(\w+)\[(\d+)\] = \{((?:"[A-Za-z0-9+/=]*",?\s*)*)\}$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64 = new Int8Array(256).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) B64[ALPHABET.charCodeAt(i)] = i;

interface Header {
  cx0: number;
  cy0: number;
  nx: number;
  ny: number;
  cells: number;
  swim: number;
  counts: Record<string, number>;
}

interface Link {
  dx: number;
  dy: number;
  layer: number;
  cost: number;
}

interface Cluster {
  val: Uint8Array;
  mask: Uint8Array;
  floorCell: number[];
  floorValue: number[];
  links: Map<number, Link[]>;
  ground: Map<number, number | false>;
}

class Stream {
  pos = 0;
  constructor(
    private readonly bytes: Buffer,
    private readonly where: string,
  ) {}

  fork(at: number): Stream {
    const stream = new Stream(this.bytes, this.where);
    stream.pos = at;
    return stream;
  }

  get length(): number {
    return this.bytes.length;
  }

  symAt(at: number): number {
    if (at >= this.bytes.length) throw new Error(`${this.where}: truncated at symbol ${at}`);
    const value = B64[this.bytes[at]];
    if (value < 0) throw new Error(`${this.where}: byte ${this.bytes[at]} at ${at} is not a symbol`);
    return value;
  }

  numAt(at: number, width: number): number {
    let value = 0;
    for (let i = 0; i < width; i++) value = value * 64 + this.symAt(at + i);
    return value;
  }

  sym(): number {
    return this.symAt(this.pos++);
  }

  num(width: number): number {
    const value = this.numAt(this.pos, width);
    this.pos += width;
    return value;
  }

  delta(): number {
    const sym = this.sym();
    return sym === LONG_DELTA ? LONG_DELTA + this.num(3) : sym;
  }
}

function headerNumber(text: string, name: string, file: string): number {
  const match = new RegExp(`\\n\\t${name} = (-?[\\d.]+),`).exec(text);
  if (match == null) throw new Error(`gen-passages: ${name} not found in ${file}`);
  const value = Number(match[1]);
  if (!Number.isFinite(value)) throw new Error(`gen-passages: bad ${name} in ${file}`);
  return value;
}

function readHeader(text: string, file: string, map: number): Header {
  if (!text.includes(`ShortestPathForeverPathData[${map}] = {`)) throw new Error(`gen-passages: ${file} is not the header of map ${map}`);
  const format = headerNumber(text, "format", file);
  const floorFormat = headerNumber(text, "floorFormat", file);
  if (format !== SUPPORTED_FORMAT || floorFormat !== SUPPORTED_FLOOR_FORMAT) {
    throw new Error(`gen-passages: ${file} is format ${format}, floor format ${floorFormat}; only ${SUPPORTED_FORMAT}/${SUPPORTED_FLOOR_FORMAT} is decoded`);
  }
  const countsLine = /\n\tcounts = \{([^}]*)\},/.exec(text);
  if (countsLine == null) throw new Error(`gen-passages: counts not found in ${file}`);
  const counts: Record<string, number> = {};
  for (const part of countsLine[1].split(",")) {
    const match = /^\s*(\w+) = (\d+)\s*$/.exec(part);
    if (match == null) throw new Error(`gen-passages: bad counts entry "${part}" in ${file}`);
    counts[match[1]] = Number(match[2]);
  }
  return {
    cx0: headerNumber(text, "cx0", file),
    cy0: headerNumber(text, "cy0", file),
    nx: headerNumber(text, "nx", file),
    ny: headerNumber(text, "ny", file),
    cells: headerNumber(text, "cells", file),
    swim: headerNumber(text, "swim", file),
    counts,
  };
}

function readPacked(text: string, file: string, map: number, into: Map<string, Map<number, string[]>>): void {
  let owner = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("--")) continue;
    if (line === `local data = ShortestPathForeverPathData[${map}]`) {
      owner = true;
      continue;
    }
    const match = PACKED_LINE.exec(line);
    if (match == null || !owner) throw new Error(`gen-passages: unreadable line in ${file}: ${line.slice(0, 80)}`);
    const field = into.get(match[1]) ?? new Map<number, string[]>();
    into.set(match[1], field);
    const key = Number(match[2]);
    if (field.has(key)) throw new Error(`gen-passages: ${match[1]}[${key}] packed twice (${file})`);
    field.set(key, [...match[3].matchAll(/"([^"]*)"/g)].map((block) => block[1]));
  }
  if (!owner) throw new Error(`gen-passages: ${file} holds no data of map ${map}`);
}

function unpack(blocks: string[], where: string): Buffer {
  try {
    return Buffer.concat(blocks.map((block) => inflateSync(Buffer.from(block, "base64"))));
  } catch (error) {
    throw new Error(`${where}: inflate failed (${error instanceof Error ? error.message : String(error)})`);
  }
}

function decodeGrid(s: Stream, N: number): { val: Uint8Array; mask: Uint8Array } {
  const val = new Uint8Array(N);
  const mask = new Uint8Array(N);
  const count = s.sym();
  if (count > LITERAL) throw new Error(`grid: palette of ${count}`);
  const palette: number[] = [];
  for (let i = 0; i < count; i++) palette.push(s.num(2));
  let n = 0;
  let code = 0;
  while (s.pos < s.length) {
    const sym = s.sym();
    let repeat = 1;
    if (sym >= REPEAT) repeat = sym - REPEAT + 1;
    else if (sym === LITERAL) code = s.num(2);
    else if (sym < count) code = palette[sym];
    else throw new Error(`grid: symbol ${sym} past a palette of ${count}`);
    const value = Math.floor(code / 256);
    if (value > 2) throw new Error(`grid: cell value ${value}`);
    if (n + repeat > N) throw new Error(`grid: more than ${N} cells`);
    val.fill(value, n, n + repeat);
    mask.fill(code % 256, n, n + repeat);
    n += repeat;
  }
  if (n !== N) throw new Error(`grid: ${n} cells, expected ${N}`);
  return { val, mask };
}

function decodeFloors(s: Stream, C: number, val: Uint8Array): Pick<Cluster, "floorCell" | "floorValue" | "links"> {
  const N = C * C;
  const floorCell: number[] = [];
  const floorValue: number[] = [];
  const first = new Map<number, number>();
  const masks = new Map<number, number>();
  const links = new Map<number, Link[]>();
  const cellOf = (node: number): number => (node < N ? node : floorCell[node - N]);
  const addLink = (node: number, dx: number, dy: number, layer: number, cost: number): void => {
    const list = links.get(node);
    if (list == null) links.set(node, [{ dx, dy, layer, cost }]);
    else list.push({ dx, dy, layer, cost });
  };

  let lc = 0;
  for (let i = s.num(3); i > 0; i--) {
    lc += s.delta();
    const node = N + floorCell.length;
    const value = s.sym();
    s.num(2);
    if (value !== 1 && value !== 2) throw new Error(`floor: node ${node} has value ${value}`);
    if (lc >= N) throw new Error(`floor: cell ${lc} out of the cluster`);
    if (!first.has(lc)) first.set(lc, node);
    else if (floorCell[floorCell.length - 1] !== lc) throw new Error(`floor: floors of cell ${lc} are not consecutive`);
    floorCell.push(lc);
    floorValue.push(value);
    masks.set(node, s.num(2));
  }
  const last = N + floorCell.length;

  const bases: number[] = [];
  let base = 0;
  for (let i = s.num(3); i > 0; i--) {
    base += s.delta();
    if (base >= N) throw new Error(`floor: base node ${base} out of the cluster`);
    bases.push(base);
    masks.set(base, s.num(2));
  }

  const overrideLength = s.num(3);
  const overrides = s.fork(s.pos);
  const overrideEnd = s.pos + overrideLength;
  s.pos = overrideEnd;
  let nextOverride = 0;
  const advanceOverride = (): void => {
    nextOverride = overrides.pos >= overrideEnd ? Infinity : nextOverride + overrides.delta();
  };
  advanceOverride();

  const readLanding = (from: number, dx: number, dy: number, at: Stream): void => {
    let layers = at.sym();
    if (layers === 0) {
      for (let n = at.num(2); n > 0; n--) addLink(from, dx, dy, at.sym(), 0);
      return;
    }
    for (let layer = 0; layers > 0; layer++, layers >>= 1) if (layers & 1) addLink(from, dx, dy, layer, 0);
  };

  let ordinal = 0;
  const directedMask = (from: number): void => {
    const bits = masks.get(from) ?? 0;
    const cell = cellOf(from);
    const x = Math.floor(cell / C);
    const y = cell % C;
    for (let d = 0; d < 8; d++) {
      if (((bits >> d) & 1) === 0) continue;
      const tx = x + DX[d];
      const ty = y + DY[d];
      let implicit: number | null = null;
      if (tx >= 0 && ty >= 0 && tx < C && ty < C) {
        const target = tx * C + ty;
        const top = first.get(target);
        if (from < N) {
          if (top != null && floorCell[top + 1 - N] !== target) implicit = 1;
        } else if (top == null) implicit = 0;
      }
      if (implicit == null) {
        readLanding(from, DX[d], DY[d], s);
        continue;
      }
      ordinal++;
      if (ordinal === nextOverride) {
        readLanding(from, DX[d], DY[d], overrides);
        advanceOverride();
      } else addLink(from, DX[d], DY[d], implicit, 0);
    }
  };
  for (let from = N; from < last; from++) directedMask(from);
  for (const from of bases) directedMask(from);
  if (overrides.pos !== overrideEnd) throw new Error(`floor: override stream ends at ${overrides.pos}, expected ${overrideEnd}`);

  for (let i = s.num(3); i > 0; i--) {
    const node = s.num(3);
    if (node >= last || (node < N && val[node] === 0)) throw new Error(`floor: drop from missing node ${node}`);
    const dx = s.sym() - 8;
    const dy = s.sym() - 8;
    const layer = s.sym();
    addLink(node, dx, dy, layer, s.num(2));
  }
  return { floorCell, floorValue, links };
}

function decodeTerrain(s: Stream): Map<number, number | false> {
  const ground = new Map<number, number | false>();
  let cell = -1;
  while (s.pos < s.length) {
    const sym = s.sym();
    cell += sym < LONG_DELTA ? sym + 1 : 64 + s.num(3);
    const layer = s.sym();
    ground.set(cell, layer === NO_GROUND ? false : layer + 1);
  }
  return ground;
}

function navFilesOf(luaFiles: string[], map: number): { header: string; data: string[] } {
  let header: string | null = null;
  const data: string[] = [];
  for (const file of luaFiles) {
    const match = /^Nav(\d+)(_\d+)?\.lua$/.exec(basename(file));
    if (match == null || Number(match[1]) !== map) continue;
    if (match[2] == null) header = file;
    else data.push(file);
  }
  if (header == null || data.length === 0) throw new Error(`gen-passages: no Nav files of map ${map}`);
  return { header, data };
}

export function decodeNavMap(luaFiles: string[], map: number): NavMap {
  const files = navFilesOf(luaFiles, map);
  const header = readHeader(readFileSync(files.header, "utf8"), files.header, map);
  const packed = new Map<string, Map<number, string[]>>();
  for (const file of files.data) readPacked(readFileSync(file, "utf8"), file, map, packed);
  for (const field of ["grid", "floor", "terrain"]) {
    const found = packed.get(field)?.size ?? 0;
    if (found !== header.counts[field]) throw new Error(`gen-passages: map ${map} packs ${found} ${field} clusters, header says ${header.counts[field]}`);
  }

  const { cx0, cy0, nx, ny, cells: C, swim } = header;
  const N = C * C;
  const cs = TILE / C;
  const clusterCount = nx * ny;
  const clusters = new Map<number, Cluster>();
  const grids = packed.get("grid") ?? new Map<number, string[]>();
  for (const [key, blocks] of grids) {
    const k = key - 1;
    const where = `gen-passages: map ${map} cluster ${k}`;
    if (k < 0 || k >= clusterCount) throw new Error(`${where}: out of the ${nx}x${ny} clusters`);
    try {
      const { val, mask } = decodeGrid(new Stream(unpack(blocks, where), "grid"), N);
      const floorBlocks = packed.get("floor")?.get(key);
      const floors = floorBlocks == null ? { floorCell: [], floorValue: [], links: new Map<number, Link[]>() } : decodeFloors(new Stream(unpack(floorBlocks, where), "floor"), C, val);
      const terrainBlocks = packed.get("terrain")?.get(key);
      const ground = terrainBlocks == null ? new Map<number, number | false>() : decodeTerrain(new Stream(unpack(terrainBlocks, where), "terrain"));
      clusters.set(k, { val, mask, ...floors, ground });
    } catch (error) {
      throw new Error(`${where}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  for (const field of ["floor", "terrain"]) {
    for (const key of packed.get(field)?.keys() ?? []) {
      if (!grids.has(key)) throw new Error(`gen-passages: map ${map} has ${field} but no grid for cluster ${key - 1}`);
    }
  }

  let nodeCount = 0;
  const baseIndex: (Int32Array | null)[] = new Array<Int32Array | null>(clusterCount).fill(null);
  const floorStart = new Int32Array(clusterCount).fill(-1);
  for (const [k, cluster] of [...clusters].sort(([a], [b]) => a - b)) {
    const index = new Int32Array(N).fill(-1);
    for (let lc = 0; lc < N; lc++) if (cluster.val[lc] !== 0) index[lc] = nodeCount++;
    baseIndex[k] = index;
    floorStart[k] = nodeCount;
    nodeCount += cluster.floorCell.length;
  }

  const nodeClusterOf = new Int32Array(nodeCount);
  const nodeCell = new Int32Array(nodeCount);
  const nodeLayer = new Uint8Array(nodeCount);
  const nodeValue = new Uint8Array(nodeCount);
  const baseMask = new Uint8Array(nodeCount);
  const firstFloor: (Int32Array | null)[] = new Array<Int32Array | null>(clusterCount).fill(null);
  for (const [k, cluster] of clusters) {
    const index = baseIndex[k];
    if (index == null) throw new Error(`gen-passages: cluster ${k} not indexed`);
    for (let lc = 0; lc < N; lc++) {
      const i = index[lc];
      if (i < 0) continue;
      nodeClusterOf[i] = k;
      nodeCell[i] = lc;
      nodeValue[i] = cluster.val[lc];
      baseMask[i] = cluster.mask[lc];
    }
    const tops = new Int32Array(N).fill(-1);
    for (let f = 0; f < cluster.floorCell.length; f++) {
      const i = floorStart[k] + f;
      const lc = cluster.floorCell[f];
      if (tops[lc] < 0) tops[lc] = i;
      nodeClusterOf[i] = k;
      nodeCell[i] = lc;
      nodeLayer[i] = i - tops[lc] + 1;
      nodeValue[i] = cluster.floorValue[f];
    }
    firstFloor[k] = tops;
  }

  const gxOf = (i: number): number => Math.floor(nodeClusterOf[i] / ny) * C + Math.floor(nodeCell[i] / C);
  const gyOf = (i: number): number => (nodeClusterOf[i] % ny) * C + (nodeCell[i] % C);
  const surface = (gx: number, gy: number, layer: number): number | null => {
    if (gx < 0 || gy < 0 || gx >= nx * C || gy >= ny * C) return null;
    const k = Math.floor(gx / C) * ny + Math.floor(gy / C);
    const lc = (gx % C) * C + (gy % C);
    if (layer === 0) {
      const index = baseIndex[k];
      return index == null || index[lc] < 0 ? null : index[lc];
    }
    const tops = firstFloor[k];
    if (tops == null || tops[lc] < 0) return null;
    const node = tops[lc] + layer - 1;
    return node < nodeCount && nodeClusterOf[node] === k && nodeCell[node] === lc ? node : null;
  };
  const stepYards = (to: number, length: number): number => length * cs * (nodeValue[to] === 2 ? swim : 1);

  const linkStart = new Int32Array(nodeCount + 1);
  const resolved: [number, number, number][] = [];
  for (const [k, cluster] of clusters) {
    const index = baseIndex[k];
    if (index == null) throw new Error(`gen-passages: cluster ${k} not indexed`);
    for (const [local, links] of cluster.links) {
      const from = local < N ? index[local] : floorStart[k] + local - N;
      for (const link of links) {
        const to = surface(gxOf(from) + link.dx, gyOf(from) + link.dy, link.layer);
        if (to == null) continue;
        const yards = link.cost > 0 ? link.cost : stepYards(to, link.dx !== 0 && link.dy !== 0 ? Math.SQRT2 : 1);
        resolved.push([from, to, yards]);
        linkStart[from + 1]++;
      }
    }
  }
  for (let i = 0; i < nodeCount; i++) linkStart[i + 1] += linkStart[i];
  const linkTo = new Int32Array(resolved.length);
  const linkYards = new Float64Array(resolved.length);
  const fill = linkStart.slice(0, nodeCount);
  for (const [from, to, yards] of resolved) {
    const at = fill[from]++;
    linkTo[at] = to;
    linkYards[at] = yards;
  }

  const x0 = cx0 * TILE;
  const y0 = cy0 * TILE;
  const checkNode = (i: number): void => {
    if (!Number.isInteger(i) || i < 0 || i >= nodeCount) throw new Error(`gen-passages: no node ${i} on map ${map}`);
  };

  return {
    map,
    cx0,
    cy0,
    nx,
    ny,
    cells: C,
    swim,
    nodeCount,
    node(i) {
      checkNode(i);
      return { cell: nodeCell[i], layer: nodeLayer[i], value: nodeValue[i] === 2 ? 2 : 1 };
    },
    nodePos(i) {
      checkNode(i);
      return { continent: map, x: x0 + (gxOf(i) + 0.5) * cs, y: y0 + (gyOf(i) + 0.5) * cs };
    },
    nodeCluster(i) {
      checkNode(i);
      return nodeClusterOf[i];
    },
    forEachStep(i, visit) {
      checkNode(i);
      if (nodeLayer[i] === 0) {
        const gx = gxOf(i);
        const gy = gyOf(i);
        const bits = baseMask[i];
        for (let d = 0; d < 8; d++) {
          if (((bits >> d) & 1) === 0) continue;
          const to = surface(gx + DX[d], gy + DY[d], 0);
          if (to != null) visit(to, stepYards(to, d < 4 ? 1 : Math.SQRT2));
        }
      }
      for (let e = linkStart[i]; e < linkStart[i + 1]; e++) visit(linkTo[e], linkYards[e]);
    },
    nodeAt(pos) {
      if (pos.continent !== map) throw new Error(`gen-passages: ${pos.continent}:${pos.x},${pos.y} is not on map ${map}`);
      const gx = Math.floor((pos.x - x0) / cs);
      const gy = Math.floor((pos.y - y0) / cs);
      if (gx < 0 || gy < 0 || gx >= nx * C || gy >= ny * C) return null;
      const layer = clusters.get(Math.floor(gx / C) * ny + Math.floor(gy / C))?.ground.get((gx % C) * C + (gy % C)) ?? 0;
      return layer === false ? null : surface(gx, gy, layer);
    },
  };
}
