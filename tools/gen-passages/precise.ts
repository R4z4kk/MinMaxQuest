import type { PassagesData } from "../../addon/src/data/generated/passages";
import { decodeRow } from "../../addon/src/travel/passageRows";
import { cellSteps, cellWater, encodeChunks, STEP_COL, STEP_ROW, WATER_BIT } from "../../addon/src/travel/preciseCodec";
import type { PreciseData } from "../../addon/src/travel/preciseData";
import type { FineGraph } from "./bake";
import type { NavMap } from "./nav";
import type { Choke, Regions } from "./regions";

export interface PreciseStats {
  continent: number;
  cells: number;
  openCells: number;
  gridBytes: number;
  // Choke edges the grid walks in under FALSE_SHORTCUT_RATIO of their fine yards, past the cell snapping.
  falseShortcuts: number;
  // Choke pairs the grid joins in a region where the navmesh does not.
  inventedEdges: number;
  // Choke edges the navmesh walks in a core region and the grid does not: those legs fall back to light in game.
  disconnectedEdges: number;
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
// Grid cells per shipped chunk: the runtime decodes one chunk, not a whole row, per cell it reads.
const CHUNK_COLS = 64;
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
      // Ties keep the piece whose root comes first in the cell's layer order.
      const largest = size.indexOf(Math.max(...size));
      list.forEach((u, k) => {
        if (find(k) === largest) kept[u] = 1;
      });
    }

    this.masks = new Int32Array(count).fill(-1);
    const water = new Int32Array(count);
    for (let cell = 0; cell < count; cell++) {
      const list = Array.from(nodes.subarray(start[cell], start[cell + 1])).filter((u) => kept[u] === 1);
      water[cell] = list.filter((u) => nav.node(u).value === 2).length * 2 > list.length ? WATER_BIT : 0;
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
      this.masks[cell] = mask | water[cell];
    }
    // A choke cell opens both ways towards every neighbour with ground, so a narrow crossing cannot vanish.
    this.chokeCells = regions.chokes.map((choke) => this.cellAt(choke.pos.x, choke.pos.y));
    for (const cell of this.chokeCells) {
      this.masks[cell] = water[cell];
      for (let d = 0; d < STEPS; d++) {
        const next = this.neighbour(cell, d);
        if (next < 0 || start[next + 1] === start[next]) continue;
        this.masks[cell] |= 1 << d;
        this.masks[next] = (this.masks[next] < 0 ? water[next] : this.masks[next]) | (1 << this.direction(next, cell));
      }
    }
  }

  // Measures the grid on the regions the game reads (the 32 yd parent cells of the passages map, core regions only),
  // then encodes it.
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
        if ((cellSteps(masks[cell]) & (1 << d)) === 0) continue;
        const next = this.neighbour(cell, d);
        to.push(next);
        yards.push(cellYards * Math.hypot(STEP_ROW[d], STEP_COL[d]) * (cellWater(masks[next]) ? this.swim : 1));
      }
      start[cell + 1] = to.length;
    }
    // A region's search runs on its cells and the 8 cells around each of its chokes; the cell of a choke of other
    // regions only is reached but not crossed.
    const around = new Map<number, number[]>();
    const sides = new Map<number, number[]>();
    const add = (into: Map<number, number[]>, cell: number, region: number): void => {
      const list = into.get(cell);
      if (list == null) into.set(cell, [region]);
      else if (!list.includes(region)) list.push(region);
    };
    chokes.forEach((choke, c) => {
      for (const region of [choke.a, choke.b]) {
        add(sides, chokeCells[c], region);
        add(around, chokeCells[c], region);
        for (let d = 0; d < STEPS; d++) if (this.neighbour(chokeCells[c], d) >= 0) add(around, this.neighbour(chokeCells[c], d), region);
      }
    });
    const enters = (cell: number, region: number): boolean => cellRegion[cell] === region || (around.get(cell)?.includes(region) ?? false);
    const crosses = (cell: number, region: number): boolean => enters(cell, region) && (sides.get(cell)?.includes(region) ?? true);
    const dist = new Float64Array(cells).fill(Infinity);
    const walk = (sources: number[], region: number, targets: number[]): number[] => {
      const wanted = new Set(targets);
      const open = new Set(sources);
      const touched: number[] = [];
      const heap: number[][] = [];
      const push = (key: number, cell: number): void => {
        if (dist[cell] === Infinity) touched.push(cell);
        dist[cell] = key;
        heap.push([key, cell]);
        for (let i = heap.length - 1; i > 0; ) {
          const parent = (i - 1) >> 1;
          if (heap[parent][0] <= heap[i][0]) break;
          [heap[parent], heap[i]] = [heap[i], heap[parent]];
          i = parent;
        }
      };
      const pop = (): number[] => {
        const top = heap[0];
        const last = heap.pop();
        if (last == null) throw new Error("gen-passages: pop from an empty grid heap");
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
      for (const cell of sources) push(0, cell);
      let left = wanted.size;
      while (heap.length > 0 && left > 0) {
        const [key, u] = pop();
        if (key > dist[u]) continue;
        if (wanted.has(u)) left--;
        if (!open.has(u) && !crosses(u, region)) continue;
        for (let e = start[u]; e < start[u + 1]; e++) {
          const v = to[e];
          if ((enters(v, region) || wanted.has(v)) && key + yards[e] < dist[v]) push(key + yards[e], v);
        }
      }
      const result = targets.map((cell) => dist[cell]);
      for (const cell of touched) dist[cell] = Infinity;
      return result;
    };

    const shortest = new Map<number, number>();
    chokes.forEach((choke, c) => {
      for (const region of [choke.a, choke.b]) {
        const others = this.chokesOf[region].filter((other) => other !== c);
        if (others.length === 0 || !core.has(regionOffset + region)) continue;
        const reach = walk([chokeCells[c]], region, others.map((other) => chokeCells[other]));
        others.forEach((other, k) => {
          const key = c * chokes.length + other;
          shortest.set(key, Math.min(reach[k], shortest.get(key) ?? Infinity));
        });
      }
    });
    let falseShortcuts = 0;
    let disconnectedEdges = 0;
    for (const [key, fine] of this.edges) {
      const grid = shortest.get(key);
      if (grid === Infinity) disconnectedEdges++;
      else if (grid != null && grid < fine * FALSE_SHORTCUT_RATIO - SNAP_CELLS * cellYards) falseShortcuts++;
    }
    let inventedEdges = 0;
    for (const [key, grid] of shortest) if (grid < Infinity && !this.edges.has(key)) inventedEdges++;

    const sources: number[][] = this.chokesOf.map(() => []);
    for (let cell = 0; cell < cells; cell++) if (masks[cell] >= 0 && cellRegion[cell] >= 0 && !sides.has(cell)) sources[cellRegion[cell]].push(cell);
    const unreachable = new Set<number>();
    this.chokesOf.forEach((own, region) => {
      if (own.length === 0 || !core.has(regionOffset + region)) return;
      const reach = walk(sources[region], region, own.map((c) => chokeCells[c]));
      own.forEach((c, k) => {
        if (reach[k] === Infinity) unreachable.add(c);
      });
    });

    const gridRows: string[] = [];
    for (let row = 0; row < rows; row++) gridRows.push(...encodeChunks(Array.from(masks.subarray(row * cols, (row + 1) * cols)), CHUNK_COLS));
    return {
      grids: [{ continent: this.continent, minX: this.minX, minY: this.minY, cellYards, swim: this.swim, cols, chunkCols: CHUNK_COLS, rows: gridRows }],
      stats: [
        {
          continent: this.continent,
          cells,
          openCells: masks.reduce((sum, mask) => sum + (mask >= 0 ? 1 : 0), 0),
          gridBytes: gridRows.reduce((sum, row) => sum + row.length, 0),
          falseShortcuts,
          inventedEdges,
          disconnectedEdges,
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
