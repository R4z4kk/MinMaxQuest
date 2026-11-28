import type { WorldPos } from "../../addon/src/core/geometry";
import { encodeRow } from "../../addon/src/travel/passageRows";
import { STEP_COL, STEP_ROW } from "../../addon/src/travel/preciseCodec";
import type { PreciseData } from "../../addon/src/travel/preciseData";
import { Search, type FineGraph } from "./bake";
import type { NavMap } from "./nav";
import type { Regions } from "./regions";

export interface PreciseStats {
  continent: number;
  cells: number;
  openCells: number;
  fields: number;
  gridBytes: number;
  fieldBytes: number;
  falseShortcuts: number;
  // Chokes whose cell some bordering region's open cells cannot walk into on the grid.
  unreachableChokes: number;
}

export interface PreciseBaked {
  grids: PreciseData["grids"];
  regionBoxes: number[];
  chokeFields: string[];
  placeFields: string[];
  stats: PreciseStats[];
}

// One map: chokeFields by local choke * 2 + side, placeFields by walk place ("" off this map).
export type PreciseMapBaked = PreciseBaked;

export interface PreciseMapInput {
  nav: NavMap;
  graph: FineGraph;
  regions: Regions;
  // One node per fine column, the cellVotes rule.
  layer: number[];
  regionOffset: number;
  minX: number;
  minY: number;
  rows: number;
  cols: number;
  cellYards: number;
}

// Raw walked yards from an origin to each cell of a region box, row-major; scaled once walkScale is known.
interface RawField {
  x: number;
  y: number;
  region: number;
  walks: Float64Array;
}

const FALSE_SHORTCUT_RATIO = 0.9;
const EPSILON = 1e-9;
const DIRECTION = [-1, -1, -1, -1, -1, -1, -1, -1, -1];
STEP_ROW.forEach((row, d) => (DIRECTION[(row + 1) * 3 + STEP_COL[d] + 1] = d));

// The 16 yd walk grid of one map (step masks, -1 closed) and its distance fields, fed by bakePassages' searches.
export class PreciseMap {
  private readonly cellStart: Int32Array;
  private readonly cellNodes: Int32Array;
  private readonly masks: Int32Array;
  // [row0, col0, rows, cols] per local region, on whole 32 yd parent cells.
  private readonly boxes: Int32Array;
  private readonly chokeRaw: (RawField | null)[];
  private readonly placeRaw = new Map<number, RawField>();
  private falseShortcuts = 0;
  private unreachableChokes = 0;

  constructor(private readonly input: PreciseMapInput) {
    const { nav, graph, regions, layer, rows, cols } = input;
    if (!(input.cellYards > 0) || rows % 2 !== 0 || cols % 2 !== 0) throw new Error(`gen-passages: map ${nav.map} precise grid ${rows} x ${cols} of ${input.cellYards} yd is not on 32 yd parents`);
    const count = rows * cols;
    const cellOfNode = new Int32Array(nav.nodeCount).fill(-1);
    this.cellStart = new Int32Array(count + 1);
    for (const node of layer) {
      cellOfNode[node] = this.cellAt(graph.px[node], graph.py[node]);
      this.cellStart[cellOfNode[node] + 1]++;
    }
    for (let cell = 0; cell < count; cell++) this.cellStart[cell + 1] += this.cellStart[cell];
    this.cellNodes = new Int32Array(layer.length);
    const fill = this.cellStart.slice(0, count);
    for (const node of layer) this.cellNodes[fill[cellOfNode[node]]++] = node;

    this.masks = new Int32Array(count).fill(-1);
    for (const u of layer) {
      const a = cellOfNode[u];
      for (let e = graph.start[u]; e < graph.start[u + 1]; e++) {
        if (this.masks[a] < 0) this.masks[a] = 0;
        const b = cellOfNode[graph.to[e]];
        const d = b < 0 || b === a ? -1 : this.direction(a, b);
        if (d >= 0) this.masks[a] |= 1 << d;
      }
    }
    for (const choke of regions.chokes) {
      const cell = this.cellAt(choke.pos.x, choke.pos.y);
      this.masks[cell] = 0;
      for (let d = 0; d < STEP_ROW.length; d++) {
        const next = this.neighbour(cell, d);
        if (next < 0 || this.cellStart[next + 1] === this.cellStart[next]) continue;
        this.masks[cell] |= 1 << d;
        this.masks[next] = Math.max(this.masks[next], 0) | (1 << this.direction(next, cell));
      }
    }

    const low = new Int32Array(regions.regionCount * 2).fill(rows + cols);
    const high = new Int32Array(regions.regionCount * 2).fill(-1);
    for (const node of layer) {
      const region = regions.regionOf[node];
      const cell = cellOfNode[node];
      const at = [Math.floor(cell / cols), cell % cols];
      for (let k = 0; k < 2; k++) {
        low[region * 2 + k] = Math.min(low[region * 2 + k], at[k]);
        high[region * 2 + k] = Math.max(high[region * 2 + k], at[k]);
      }
    }
    this.boxes = new Int32Array(regions.regionCount * 4);
    for (let region = 0; region < regions.regionCount; region++) {
      if (high[region * 2] < 0) continue;
      for (let k = 0; k < 2; k++) {
        const first = low[region * 2 + k] - (low[region * 2 + k] % 2);
        this.boxes[region * 4 + k] = first;
        this.boxes[region * 4 + 2 + k] = high[region * 2 + k] - (high[region * 2 + k] % 2) + 2 - first;
      }
    }
    this.chokeRaw = regions.chokes.flatMap(() => [null, null]);
  }

  // Layer nodes of the region's box cells, row-major: the search targets a field reads back.
  fieldTargets(region: number): number[] {
    const nodes: number[] = [];
    this.forBoxCells(region, (cell) => {
      for (let k = this.cellStart[cell]; k < this.cellStart[cell + 1]; k++) nodes.push(this.cellNodes[k]);
    });
    return nodes;
  }

  // dist from `from` on holds the yards to fieldTargets(region of that side).
  chokeField(choke: number, region: number, dist: number[], from: number): void {
    const { pos, a, b } = this.input.regions.chokes[choke];
    if (region !== a && region !== b) throw new Error(`gen-passages: map ${this.input.nav.map} choke ${choke} does not border region ${region}`);
    this.chokeRaw[choke * 2 + (region === a ? 0 : 1)] = { x: pos.x, y: pos.y, region, walks: this.walks(region, dist, from) };
  }

  placeField(place: number, pos: WorldPos, region: number, dist: number[], from: number): void {
    this.placeRaw.set(place, { x: pos.x, y: pos.y, region, walks: this.walks(region, dist, from) });
  }

  // falseShortcuts: choke edges (key from * chokes + to, raw fine yards) the grid walks in under FALSE_SHORTCUT_RATIO of
  // them. unreachableChokes: chokes whose cell the other open cells of a bordering region do not reach.
  measureGrid(edges: Map<number, number>, chokesOf: number[][]): void {
    const { regions } = this.input;
    const cells = this.masks.length;
    const start = new Int32Array(cells + 1);
    const to: number[] = [];
    const yards: number[] = [];
    for (let cell = 0; cell < cells; cell++) {
      for (let d = 0; d < STEP_ROW.length; d++) {
        if (this.masks[cell] < 0 || (this.masks[cell] & (1 << d)) === 0) continue;
        to.push(this.neighbour(cell, d));
        yards.push(this.input.cellYards * Math.hypot(STEP_ROW[d], STEP_COL[d]));
      }
      start[cell + 1] = to.length;
    }
    const cellRegion = new Int32Array(cells).fill(-1);
    for (let cell = 0; cell < cells; cell++) {
      const votes = new Map<number, number>();
      for (let k = this.cellStart[cell]; k < this.cellStart[cell + 1]; k++) {
        const region = regions.regionOf[this.cellNodes[k]];
        votes.set(region, (votes.get(region) ?? 0) + 1);
      }
      let best = 0;
      for (const [region, count] of votes) {
        if (count > best || (count === best && region < cellRegion[cell])) {
          best = count;
          cellRegion[cell] = region;
        }
      }
    }
    const grid: FineGraph = { start, to: Int32Array.from(to), yards: Float32Array.from(yards), px: new Float64Array(cells), py: new Float64Array(cells) };
    const search = new Search(grid, cellRegion);
    const chokeCell = regions.chokes.map((choke) => this.cellAt(choke.pos.x, choke.pos.y));
    const shortest = new Map<number, number>();
    regions.chokes.forEach((choke, c) => {
      for (const region of [choke.a, choke.b]) {
        const others = chokesOf[region].filter((other) => other !== c);
        if (others.length === 0) continue;
        const dist = search.run({ nodes: [chokeCell[c]], yards: [0] }, region, others.map((other) => chokeCell[other]));
        others.forEach((other, k) => {
          const key = c * regions.chokes.length + other;
          shortest.set(key, Math.min(dist[k], shortest.get(key) ?? Infinity));
        });
      }
    });
    this.falseShortcuts = 0;
    for (const [key, fine] of edges) if ((shortest.get(key) ?? Infinity) < fine * FALSE_SHORTCUT_RATIO) this.falseShortcuts++;

    const isChokeCell = new Set(chokeCell);
    const sources: number[][] = Array.from({ length: regions.regionCount }, () => []);
    for (let cell = 0; cell < cells; cell++) if (this.masks[cell] >= 0 && cellRegion[cell] >= 0 && !isChokeCell.has(cell)) sources[cellRegion[cell]].push(cell);
    const unreachable = new Set<number>();
    chokesOf.forEach((own, region) => {
      if (own.length === 0) return;
      const dist = search.run({ nodes: sources[region], yards: sources[region].map(() => 0) }, region, own.map((c) => chokeCell[c]));
      own.forEach((c, k) => {
        if (dist[k] === Infinity) unreachable.add(c);
      });
    });
    this.unreachableChokes = unreachable.size;
  }

  finish(walkScale: number, excessStepYards: number, placeCount: number): PreciseMapBaked {
    const { nav, regionOffset, minX, minY, rows, cols, cellYards } = this.input;
    if (!(walkScale > 0) || !(excessStepYards > 0)) throw new Error(`gen-passages: precise walkScale ${walkScale} / excessStepYards ${excessStepYards} is not > 0`);
    const encode = (field: RawField | null): string => {
      if (field == null) return "";
      const [row0, col0, , boxCols] = this.boxes.subarray(field.region * 4, field.region * 4 + 4);
      const values = Array.from(field.walks, (walk, k) => {
        if (walk === Infinity) return -1;
        const x = minX + (row0 + Math.floor(k / boxCols) + 0.5) * cellYards;
        const y = minY + (col0 + (k % boxCols) + 0.5) * cellYards;
        return Math.max(0, Math.ceil((walk * walkScale - Math.hypot(x - field.x, y - field.y)) / excessStepYards - EPSILON));
      });
      return encodeRow(values);
    };
    const gridRows: string[] = [];
    for (let row = 0; row < rows; row++) gridRows.push(encodeRow(Array.from(this.masks.subarray(row * cols, (row + 1) * cols))));
    const chokeFields = this.chokeRaw.map(encode);
    const placeFields = new Array<string>(placeCount).fill("");
    for (const [place, field] of this.placeRaw) {
      if (place < 0 || place >= placeCount) throw new Error(`gen-passages: map ${nav.map} place field ${place} is not one of ${placeCount} places`);
      placeFields[place] = encode(field);
    }
    const regionBoxes: number[] = [];
    for (let region = 0; region < this.boxes.length / 4; region++) regionBoxes.push(regionOffset + region, ...this.boxes.subarray(region * 4, region * 4 + 4));
    const fields = [...chokeFields, ...placeFields].filter((field) => field !== "");
    return {
      grids: [{ continent: nav.map, minX, minY, cellYards, cols, rows: gridRows }],
      regionBoxes,
      chokeFields,
      placeFields,
      stats: [
        {
          continent: nav.map,
          cells: this.masks.length,
          openCells: this.masks.reduce((sum, mask) => sum + (mask >= 0 ? 1 : 0), 0),
          fields: fields.length,
          gridBytes: gridRows.reduce((sum, row) => sum + row.length, 0),
          fieldBytes: fields.reduce((sum, field) => sum + field.length, 0),
          falseShortcuts: this.falseShortcuts,
          unreachableChokes: this.unreachableChokes,
        },
      ],
    };
  }

  private cellAt(x: number, y: number): number {
    const { minX, minY, rows, cols, cellYards } = this.input;
    const row = Math.floor((x - minX) / cellYards);
    const col = Math.floor((y - minY) / cellYards);
    if (!(row >= 0 && row < rows && col >= 0 && col < cols)) throw new Error(`gen-passages: map ${this.input.nav.map} point ${x},${y} is off its ${rows} x ${cols} precise grid`);
    return row * cols + col;
  }

  private neighbour(cell: number, d: number): number {
    const { rows, cols } = this.input;
    const row = Math.floor(cell / cols) + STEP_ROW[d];
    const col = (cell % cols) + STEP_COL[d];
    return row >= 0 && row < rows && col >= 0 && col < cols ? row * cols + col : -1;
  }

  private direction(a: number, b: number): number {
    const { cols } = this.input;
    const row = Math.floor(b / cols) - Math.floor(a / cols);
    const col = (b % cols) - (a % cols);
    return Math.abs(row) <= 1 && Math.abs(col) <= 1 ? DIRECTION[(row + 1) * 3 + col + 1] : -1;
  }

  private forBoxCells(region: number, visit: (cell: number) => void): void {
    const [row0, col0, rows, cols] = this.boxes.subarray(region * 4, region * 4 + 4);
    for (let row = row0; row < row0 + rows; row++) for (let col = col0; col < col0 + cols; col++) visit(row * this.input.cols + col);
  }

  private walks(region: number, dist: number[], from: number): Float64Array {
    const [, , rows, cols] = this.boxes.subarray(region * 4, region * 4 + 4);
    const walks = new Float64Array(rows * cols);
    let at = from;
    let k = 0;
    this.forBoxCells(region, (cell) => {
      let best = Infinity;
      for (let n = this.cellStart[cell]; n < this.cellStart[cell + 1]; n++) best = Math.min(best, dist[at++]);
      walks[k++] = best;
    });
    if (at !== dist.length) throw new Error(`gen-passages: map ${this.input.nav.map} region ${region} field read ${at - from} of ${dist.length - from} yards`);
    return walks;
  }
}

export function joinPrecise(parts: PreciseMapBaked[], placeCount: number): PreciseBaked {
  const joined: PreciseBaked = { grids: [], regionBoxes: [], chokeFields: [], placeFields: new Array<string>(placeCount).fill(""), stats: [] };
  for (const part of parts) {
    joined.grids.push(...part.grids);
    joined.regionBoxes.push(...part.regionBoxes);
    joined.chokeFields.push(...part.chokeFields);
    joined.stats.push(...part.stats);
    part.placeFields.forEach((field, place) => {
      if (field === "") return;
      if (joined.placeFields[place] !== "") throw new Error(`gen-passages: place ${place} has a precise field on two maps`);
      joined.placeFields[place] = field;
    });
  }
  return joined;
}
