import type { PassagesData } from "../../addon/src/data/generated/passages";
import { decodeRow, encodeRow } from "../../addon/src/travel/passageRows";
import { STEP_COL, STEP_ROW, WATER_BIT } from "../../addon/src/travel/preciseCodec";
import type { PreciseData } from "../../addon/src/travel/preciseData";
import { Search, type FineGraph } from "./bake";
import type { NavMap } from "./nav";
import type { Choke, Regions } from "./regions";

export interface PreciseStats {
  continent: number;
  cells: number;
  openCells: number;
  gridBytes: number;
  falseShortcuts: number;
  // Chokes whose cell some bordering core region's open cells cannot walk into on the grid.
  unreachableChokes: number;
}

export interface PreciseBaked {
  grids: PreciseData["grids"];
  stats: PreciseStats[];
}

export interface PreciseMapInput {
  nav: NavMap;
  graph: FineGraph;
  regions: Regions;
  // One node per fine column, the cellVotes rule.
  layer: number[];
  minX: number;
  minY: number;
  rows: number;
  cols: number;
  cellYards: number;
  // Raw fine yards of the choke edges, key from * chokes + to.
  edges: Map<number, number>;
  chokesOf: number[][];
}

const FALSE_SHORTCUT_RATIO = 0.9;
// Grid yards run between cell centres, fine yards between choke nodes: up to a cell off at each end.
const SNAP_CELLS = 2;
const STEPS = STEP_ROW.length;
const DIRECTION = [-1, -1, -1, -1, -1, -1, -1, -1, -1];
STEP_ROW.forEach((row, d) => (DIRECTION[(row + 1) * 3 + STEP_COL[d] + 1] = d));

// The 16 yd walk grid of one map. A cell keeps the largest piece of its layer nodes joined by fine steps inside it,
// and steps towards a neighbour only when every kept node can walk inside the cell to a fine step into the
// neighbour's kept piece: a grid path never joins what the navmesh keeps apart.
export class PreciseMap {
  readonly continent: number;
  private readonly masks: Int32Array;
  private readonly chokeCells: number[];
  private readonly chokes: Choke[];
  private readonly edges: Map<number, number>;
  private readonly chokesOf: number[][];
  private readonly swim: number;
  private readonly minX: number;
  private readonly minY: number;
  private readonly rows: number;
  private readonly cols: number;
  private readonly cellYards: number;

  constructor(input: PreciseMapInput) {
    const { nav, graph, regions, layer, rows, cols, cellYards } = input;
    if (!(cellYards > 0) || rows % 2 !== 0 || cols % 2 !== 0) throw new Error(`gen-passages: map ${nav.map} precise grid ${rows} x ${cols} of ${cellYards} yd is not on 32 yd parents`);
    if (!(nav.swim >= 1)) throw new Error(`gen-passages: map ${nav.map} swim cost ${nav.swim} is not >= 1`);
    this.continent = nav.map;
    this.minX = input.minX;
    this.minY = input.minY;
    this.rows = rows;
    this.cols = cols;
    this.cellYards = cellYards;
    this.swim = nav.swim;
    this.chokes = regions.chokes;
    this.edges = input.edges;
    this.chokesOf = input.chokesOf;
    const count = rows * cols;
    const cellOf = new Int32Array(nav.nodeCount).fill(-1);
    const start = new Int32Array(count + 1);
    for (const node of layer) {
      cellOf[node] = this.cellAt(graph.px[node], graph.py[node]);
      start[cellOf[node] + 1]++;
    }
    for (let cell = 0; cell < count; cell++) start[cell + 1] += start[cell];
    const nodes = new Int32Array(layer.length);
    const fill = start.slice(0, count);
    for (const node of layer) nodes[fill[cellOf[node]]++] = node;

    const kept = new Uint8Array(nav.nodeCount);
    for (let cell = 0; cell < count; cell++) {
      const list = Array.from(nodes.subarray(start[cell], start[cell + 1]));
      const piece = list.map((_, k) => k);
      const find = (k: number): number => (piece[k] === k ? k : (piece[k] = find(piece[k])));
      list.forEach((u, k) => {
        for (let e = graph.start[u]; e < graph.start[u + 1]; e++) {
          const j = list.indexOf(graph.to[e]);
          if (j >= 0) piece[find(j)] = find(k);
        }
      });
      const size = new Array<number>(list.length).fill(0);
      list.forEach((_, k) => size[find(k)]++);
      const largest = size.indexOf(Math.max(...size));
      list.forEach((u, k) => {
        if (find(k) === largest) kept[u] = 1;
      });
    }

    this.masks = new Int32Array(count).fill(-1);
    for (let cell = 0; cell < count; cell++) {
      const list = Array.from(nodes.subarray(start[cell], start[cell + 1])).filter((u) => kept[u] === 1);
      const reach = list.map((_, i) => list.map((__, j) => i === j));
      const exits = list.map(() => 0);
      let moves = false;
      list.forEach((u, i) => {
        for (let e = graph.start[u]; e < graph.start[u + 1]; e++) {
          moves = true;
          const v = graph.to[e];
          const j = list.indexOf(v);
          if (j >= 0) reach[i][j] = true;
          const d = kept[v] === 0 || cellOf[v] === cell ? -1 : this.direction(cell, cellOf[v]);
          if (d >= 0) exits[i] |= 1 << d;
        }
      });
      if (!moves) continue;
      for (let k = 0; k < list.length; k++) for (let i = 0; i < list.length; i++) for (let j = 0; j < list.length; j++) if (reach[i][k] && reach[k][j]) reach[i][j] = true;
      let mask = 0;
      for (let d = 0; d < STEPS; d++) if (reach.every((from) => exits.some((exit, j) => (exit & (1 << d)) !== 0 && from[j]))) mask |= 1 << d;
      const water = list.filter((u) => nav.node(u).value === 2).length;
      this.masks[cell] = mask | (water * 2 > list.length ? WATER_BIT : 0);
    }
    // A choke cell opens both ways towards every neighbour with ground, so a narrow crossing cannot vanish.
    this.chokeCells = regions.chokes.map((choke) => this.cellAt(choke.pos.x, choke.pos.y));
    for (const cell of this.chokeCells) {
      this.masks[cell] = Math.max(this.masks[cell], 0) & WATER_BIT;
      for (let d = 0; d < STEPS; d++) {
        const next = this.neighbour(cell, d);
        if (next < 0 || start[next + 1] === start[next]) continue;
        this.masks[cell] |= 1 << d;
        this.masks[next] = Math.max(this.masks[next], 0) | (1 << this.direction(next, cell));
      }
    }
  }

  // Measures the grid on the regions the game reads, the 32 yd parent cells of the passages map, then encodes it.
  // falseShortcuts: choke edges the grid walks in under FALSE_SHORTCUT_RATIO of their fine yards, past the cell
  // snapping. unreachableChokes: chokes whose cell the other open cells of a core region bordering it do not reach.
  finish(map: PassagesData["maps"][number], regionOffset: number, core: Set<number>): PreciseBaked {
    const { masks, rows, cols, cellYards, chokes, chokeCells } = this;
    if (map.continent !== this.continent || map.minX !== this.minX || map.minY !== this.minY || map.cellYards !== cellYards * 2 || map.rows.length * 2 !== rows || map.cols * 2 !== cols) {
      throw new Error(`gen-passages: map ${this.continent} precise grid is not aligned on its region map (continent ${map.continent}, ${map.rows.length} x ${map.cols} of ${map.cellYards} yd)`);
    }
    const cells = masks.length;
    const cellRegion = new Int32Array(cells);
    map.rows.forEach((row, parentRow) => {
      const ids = decodeRow(row);
      if (ids.length !== map.cols) throw new Error(`gen-passages: map ${this.continent} region row ${parentRow} has ${ids.length} of ${map.cols} cells`);
      for (let cell = parentRow * 2 * cols; cell < (parentRow * 2 + 2) * cols; cell++) {
        const region = ids[Math.floor((cell % cols) / 2)];
        cellRegion[cell] = region >= 0 && core.has(region) ? region - regionOffset : -1;
      }
    });

    const start = new Int32Array(cells + 1);
    const to: number[] = [];
    const yards: number[] = [];
    for (let cell = 0; cell < cells; cell++) {
      for (let d = 0; d < STEPS; d++) {
        if (masks[cell] < 0 || (masks[cell] & (1 << d)) === 0) continue;
        const next = this.neighbour(cell, d);
        to.push(next);
        yards.push(cellYards * Math.hypot(STEP_ROW[d], STEP_COL[d]) * ((masks[next] & WATER_BIT) !== 0 ? this.swim : 1));
      }
      start[cell + 1] = to.length;
    }
    const grid: FineGraph = { start, to: Int32Array.from(to), yards: Float32Array.from(yards), px: new Float64Array(cells), py: new Float64Array(cells) };
    const search = new Search(grid, cellRegion);
    const shortest = new Map<number, number>();
    chokes.forEach((choke, c) => {
      for (const region of [choke.a, choke.b]) {
        const others = this.chokesOf[region].filter((other) => other !== c);
        if (others.length === 0) continue;
        const dist = search.run({ nodes: [chokeCells[c]], yards: [0] }, region, others.map((other) => chokeCells[other]));
        others.forEach((other, k) => {
          const key = c * chokes.length + other;
          shortest.set(key, Math.min(dist[k], shortest.get(key) ?? Infinity));
        });
      }
    });
    let falseShortcuts = 0;
    for (const [key, fine] of this.edges) if ((shortest.get(key) ?? Infinity) < fine * FALSE_SHORTCUT_RATIO - SNAP_CELLS * cellYards) falseShortcuts++;

    const isChokeCell = new Set(chokeCells);
    const sources: number[][] = this.chokesOf.map(() => []);
    for (let cell = 0; cell < cells; cell++) if (masks[cell] >= 0 && cellRegion[cell] >= 0 && !isChokeCell.has(cell)) sources[cellRegion[cell]].push(cell);
    const unreachable = new Set<number>();
    this.chokesOf.forEach((own, region) => {
      if (own.length === 0 || !core.has(regionOffset + region)) return;
      const dist = search.run({ nodes: sources[region], yards: sources[region].map(() => 0) }, region, own.map((c) => chokeCells[c]));
      own.forEach((c, k) => {
        if (dist[k] === Infinity) unreachable.add(c);
      });
    });

    const gridRows: string[] = [];
    for (let row = 0; row < rows; row++) gridRows.push(encodeRow(Array.from(masks.subarray(row * cols, (row + 1) * cols))));
    return {
      grids: [{ continent: this.continent, minX: this.minX, minY: this.minY, cellYards, swim: this.swim, cols, rows: gridRows }],
      stats: [
        {
          continent: this.continent,
          cells,
          openCells: masks.reduce((sum, mask) => sum + (mask >= 0 ? 1 : 0), 0),
          gridBytes: gridRows.reduce((sum, row) => sum + row.length, 0),
          falseShortcuts,
          unreachableChokes: unreachable.size,
        },
      ],
    };
  }

  private cellAt(x: number, y: number): number {
    const { minX, minY, rows, cols, cellYards } = this;
    const row = Math.floor((x - minX) / cellYards);
    const col = Math.floor((y - minY) / cellYards);
    if (!(row >= 0 && row < rows && col >= 0 && col < cols)) throw new Error(`gen-passages: map ${this.continent} point ${x},${y} is off its ${rows} x ${cols} precise grid`);
    return row * cols + col;
  }

  private neighbour(cell: number, d: number): number {
    const { rows, cols } = this;
    const row = Math.floor(cell / cols) + STEP_ROW[d];
    const col = (cell % cols) + STEP_COL[d];
    return row >= 0 && row < rows && col >= 0 && col < cols ? row * cols + col : -1;
  }

  private direction(a: number, b: number): number {
    const { cols } = this;
    const row = Math.floor(b / cols) - Math.floor(a / cols);
    const col = (b % cols) - (a % cols);
    return Math.abs(row) <= 1 && Math.abs(col) <= 1 ? DIRECTION[(row + 1) * 3 + col + 1] : -1;
  }
}
