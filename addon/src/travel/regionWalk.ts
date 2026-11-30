import { CONSTANTS } from "../core/constants";
import { distance, type WorldPos } from "../core/geometry";
import { reportOnce } from "../core/report";
import type { PassagesData } from "../data/generated/passages";
import { decodeRow } from "./passageRows";
import type { RegionField, RegionWalk, TargetField } from "./passages";
import { cellSteps, cellWater, passagesStamp, STEP_COL, STEP_ROW } from "./preciseCodec";
import type { PreciseData } from "./preciseData";

// Cells one search settles before it stops (about 170 yd around the player); farther cells of the region answer a
// lower bound. Chosen 350 over 450 and 400: the GitHub CI runner is about 1.5x slower than the dev machine, so both cold
// refresh medians must stay well under 3.2 ms to keep the 5 ms budget with margin; measured 2026-11-30 in addon/test/preciseLua.test.ts.
export const MAX_SEARCH_CELLS = 350;
// Grid chunks and region map rows kept decoded across calls; past it they are dropped at the next call. 1024 cuts
// little time for 1 MB more Lua memory (measured 2026-11-29 in addon/test/preciseLua.test.ts).
export const MAX_DECODED_CHUNKS = 256;
// Cells a target field settles before it stops (about 800 yd of open ground around its target). Largest of 30000,
// 16000 and 8000 where Lua memory stays within 15 MB on the full quest log panel, both while the field grows (its own
// decoded rows: 16.3, 15.2, 14.4 MB) and once complete (14.4, 14.2, 14.2 MB); measured 2026-11-30 in
// addon/test/preciseLua.test.ts.
export const MAX_TARGET_CELLS = 8000;
// Decoded chunks and region rows a growing target field keeps for itself; past it, it reads the shared cache, so a
// long, narrow field cannot hold more. Of 256, 128 and 64, the heaviest panel field peaks at +1.32, +1.19 and +1.10 MB
// (its rows past the cap land in the shared cache instead) and the worst grow takes 3.1, 4.0 and 5.6 ms; measured
// 2026-11-30 in addon/test/preciseLua.test.ts.
export const MAX_OWN_ROWS = 256;
const SOURCE_NAME = "Shortest Path Forever navmesh";
const CHOKE_STRIDE = 5;
const NONE = -1;
const STEP_BIT: number[] = STEP_ROW.map((_, d) => 2 ** d);
const STEP_LENGTH: number[] = STEP_ROW.map((row, d) => Math.sqrt(row * row + STEP_COL[d] * STEP_COL[d]));
const DIRECTION: number[] = [NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE];
STEP_ROW.forEach((row, d) => (DIRECTION[(row + 1) * 3 + STEP_COL[d] + 1] = d));
const OPPOSITE: number[] = STEP_ROW.map((row, d) => DIRECTION[(1 - row) * 3 - STEP_COL[d] + 1]);

interface Grid {
  continent: number;
  minX: number;
  minY: number;
  cellYards: number;
  swim: number;
  rowCount: number;
  cols: number;
  chunkCols: number;
  chunkCount: number;
  rows: string[];
  regionCols: number;
  regionRows: string[];
  // Decoded grid chunks by chunk index.
  masks: Record<number, number[]>;
  regions: Record<number, number[]>;
  // Regions of the chokes sitting in a cell, by cell.
  sides: Record<number, number[]>;
}

interface Cell {
  row: number;
  col: number;
}

// A growing target field's own decoded grid chunks and region map rows, by chunk index and region row.
interface Decoded {
  masks: Record<number, number[]>;
  regions: Record<number, number[]>;
  count: number;
}

interface Search {
  // Grid yards of the last settled cell.
  frontier: number;
  truncated: boolean;
  inDomain: (this: void, row: number, col: number) => boolean;
}

let fallbacks = 0;

// Times a precise method answered null or caught an error, since module load.
export function preciseFallbacks(): number {
  return fallbacks;
}

function fail(message: string): never {
  throw new Error("precise: " + message);
}

function miss(): null {
  fallbacks += 1;
  return null;
}

function failed(error: unknown): null {
  fallbacks += 1;
  reportOnce("precise", String(error));
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function field(record: Record<string, unknown>, key: string, what: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) return fail(what + " " + key + " is not a number");
  return value;
}

function text(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") return fail("source " + key + " is not a string");
  return value;
}

function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isIndex(value: number, length: number): boolean {
  return value >= 0 && value < length && Math.floor(value) === value;
}

function cellOf(grid: { minX: number; minY: number; cellYards: number }, x: number, y: number): Cell {
  if (!Number.isFinite(x) || !Number.isFinite(y)) fail("position " + x + ", " + y + " is not finite");
  return { row: Math.floor((x - grid.minX) / grid.cellYards), col: Math.floor((y - grid.minY) / grid.cellYards) };
}

function validate(raw: unknown, passages: PassagesData): void {
  if (!isRecord(raw) || !isRecord(raw.source)) return fail("data is not a table with a source");
  const source = raw.source;
  if (source.name !== SOURCE_NAME) fail("source name is not " + SOURCE_NAME);
  text(source, "commit");
  for (const key of ["verifiedOn", "expiresOn"] as const) {
    const value = text(source, key);
    if (value !== passages.source[key]) fail("source " + key + " " + value + " is not the passages' " + passages.source[key] + ": regenerate with gen:passages");
  }
  field(source, "cellYards", "source");
  const stamp = text(source, "passagesStamp");
  const expected = passagesStamp(passages);
  if (stamp !== expected) fail("stamp " + stamp + " does not match passages " + expected + ": regenerate with gen:passages");
  const grids = raw.grids;
  if (!isList(grids) || grids.length !== passages.maps.length) fail("grids do not match the " + passages.maps.length + " passages maps");
  const boxes: Record<number, { minX: number; minY: number; cellYards: number; rowCount: number; cols: number }> = {};
  for (const map of passages.maps) {
    const matching = grids.filter((grid) => isRecord(grid) && grid.continent === map.continent);
    const grid: unknown = matching[0];
    if (matching.length !== 1 || !isRecord(grid)) return fail("no single grid for continent " + map.continent);
    const what = "grid of continent " + map.continent;
    const rows = grid.rows;
    const chunkCols = field(grid, "chunkCols", what);
    if (!isIndex(chunkCols - 1, Infinity)) fail(what + " chunkCols " + chunkCols + " is not a positive integer");
    if (
      field(grid, "minX", what) !== map.minX ||
      field(grid, "minY", what) !== map.minY ||
      field(grid, "cellYards", what) !== map.cellYards / 2 ||
      field(grid, "cols", what) !== map.cols * 2 ||
      !isList(rows) ||
      rows.length !== map.rows.length * 2 * Math.ceil((map.cols * 2) / chunkCols) ||
      !rows.every((row) => typeof row === "string")
    ) {
      fail(what + " is not aligned on its passages map (" + map.rows.length + " x " + map.cols + " of " + map.cellYards + " yd, chunks of " + chunkCols + ")");
    }
    if (!(field(grid, "swim", what) >= 1)) fail(what + " swim is below 1");
    boxes[map.continent] = { minX: map.minX, minY: map.minY, cellYards: map.cellYards / 2, rowCount: map.rows.length * 2, cols: map.cols * 2 };
  }
  for (let at = 0; at < passages.chokes.length; at += CHOKE_STRIDE) {
    const box = boxes[passages.chokes[at]];
    const choke = at / CHOKE_STRIDE;
    if (box == null) return fail("choke " + choke + " is on continent " + passages.chokes[at] + " with no grid");
    const cell = cellOf(box, passages.chokes[at + 1], passages.chokes[at + 2]);
    if (!isIndex(cell.row, box.rowCount) || !isIndex(cell.col, box.cols)) fail("choke " + choke + " is off the grid of continent " + passages.chokes[at]);
  }
}

// Shape and stamp only: chunks are decoded on demand.
export function checkPrecise(raw: unknown, passages: PassagesData): PreciseData {
  validate(raw, passages);
  return raw as PreciseData;
}

export function createRegionWalk(passages: PassagesData, precise: PreciseData): RegionWalk {
  const walkScale = passages.source.walkScale;
  const grids: Record<number, Grid> = {};
  for (const map of passages.maps) {
    const data = precise.grids.find((grid) => grid.continent === map.continent);
    if (data == null) return fail("no grid for continent " + map.continent);
    const chunkCount = Math.ceil(data.cols / data.chunkCols);
    grids[map.continent] = {
      continent: map.continent,
      minX: data.minX,
      minY: data.minY,
      cellYards: data.cellYards,
      swim: data.swim,
      rowCount: data.rows.length / chunkCount,
      cols: data.cols,
      chunkCols: data.chunkCols,
      chunkCount,
      rows: data.rows,
      regionCols: map.cols,
      regionRows: map.rows,
      masks: {},
      regions: {},
      sides: {},
    };
  }
  const chokes = passages.chokes;
  const regionChokes: Record<number, number[]> = {};
  for (let at = 0; at < chokes.length; at += CHOKE_STRIDE) {
    const grid = grids[chokes[at]];
    if (grid == null) continue;
    const cell = cellOf(grid, chokes[at + 1], chokes[at + 2]);
    const key = cell.row * grid.cols + cell.col;
    for (const region of [chokes[at + 3], chokes[at + 4]]) {
      const sides = grid.sides[key] ?? [];
      if (sides.indexOf(region) < 0) sides.push(region);
      grid.sides[key] = sides;
      const own = regionChokes[region] ?? [];
      own.push(at / CHOKE_STRIDE);
      regionChokes[region] = own;
    }
  }

  let decoded = 0;
  const heapKey: number[] = [];
  const heapCell: number[] = [];

  const trim = (): void => {
    if (decoded <= MAX_DECODED_CHUNKS) return;
    for (const map of passages.maps) {
      grids[map.continent].masks = {};
      grids[map.continent].regions = {};
    }
    decoded = 0;
  };

  const decodeChunk = (grid: Grid, index: number, chunk: number): number[] => {
    const masks = decodeRow(grid.rows[index]);
    const expected = Math.min(grid.chunkCols, grid.cols - chunk * grid.chunkCols);
    if (masks.length !== expected) fail("grid chunk " + index + " of continent " + grid.continent + " has " + masks.length + " cells, expected " + expected);
    return masks;
  };

  const decodeRegions = (grid: Grid, parentRow: number): number[] => {
    const ids = decodeRow(grid.regionRows[parentRow]);
    if (ids.length !== grid.regionCols) fail("region row " + parentRow + " of continent " + grid.continent + " has " + ids.length + " cells, expected " + grid.regionCols);
    return ids;
  };

  const maskAt = (grid: Grid, row: number, col: number): number => {
    if (row < 0 || row >= grid.rowCount || col < 0 || col >= grid.cols) return NONE;
    const chunk = Math.floor(col / grid.chunkCols);
    const index = row * grid.chunkCount + chunk;
    let masks = grid.masks[index];
    if (masks == null) {
      masks = decodeChunk(grid, index, chunk);
      grid.masks[index] = masks;
      decoded += 1;
    }
    return masks[col - chunk * grid.chunkCols];
  };

  const regionAt = (grid: Grid, row: number, col: number): number => {
    const parentRow = Math.floor(row / 2);
    let ids = grid.regions[parentRow];
    if (ids == null) {
      ids = decodeRegions(grid, parentRow);
      grid.regions[parentRow] = ids;
      decoded += 1;
    }
    return ids[Math.floor(col / 2)];
  };

  // A growing target field's own decoded rows: its frontier spans more than MAX_DECODED_CHUNKS, so the shared cache
  // would be dropped and decoded again on every grow (measured 2026-11-30 in addon/test/preciseLua.test.ts).
  const ownMaskAt = (grid: Grid, own: Decoded, row: number, col: number): number => {
    if (row < 0 || row >= grid.rowCount || col < 0 || col >= grid.cols) return NONE;
    const chunk = Math.floor(col / grid.chunkCols);
    const index = row * grid.chunkCount + chunk;
    let masks = own.masks[index];
    if (masks == null) {
      if (own.count >= MAX_OWN_ROWS) return maskAt(grid, row, col);
      masks = grid.masks[index] ?? decodeChunk(grid, index, chunk);
      own.masks[index] = masks;
      own.count += 1;
    }
    return masks[col - chunk * grid.chunkCols];
  };

  const ownRegionAt = (grid: Grid, own: Decoded, row: number, col: number): number => {
    const parentRow = Math.floor(row / 2);
    let ids = own.regions[parentRow];
    if (ids == null) {
      if (own.count >= MAX_OWN_ROWS) return regionAt(grid, row, col);
      ids = grid.regions[parentRow] ?? decodeRegions(grid, parentRow);
      own.regions[parentRow] = ids;
      own.count += 1;
    }
    return ids[Math.floor(col / 2)];
  };

  const steps = (mask: number, d: number): boolean => Math.floor(cellSteps(mask) / STEP_BIT[d]) % 2 === 1;

  const push = (heapKey: number[], heapCell: number[], size: number, key: number, cell: number): void => {
    let index = size;
    heapKey[index] = key;
    heapCell[index] = cell;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (heapKey[parent] <= key) break;
      heapKey[index] = heapKey[parent];
      heapCell[index] = heapCell[parent];
      index = parent;
    }
    heapKey[index] = key;
    heapCell[index] = cell;
  };

  // Moves the last of size + 1 entries to the root and sifts it down.
  const popInto = (heapKey: number[], heapCell: number[], size: number): void => {
    const key = heapKey[size];
    const cell = heapCell[size];
    let index = 0;
    while (true) {
      let child = index * 2 + 1;
      if (child >= size) break;
      if (child + 1 < size && heapKey[child + 1] < heapKey[child]) child += 1;
      if (heapKey[child] >= key) break;
      heapKey[index] = heapKey[child];
      heapCell[index] = heapCell[child];
      index = child;
    }
    heapKey[index] = key;
    heapCell[index] = cell;
  };

  // The rule tools/gen-passages/precise.ts measures: the region's cells plus the 3 x 3 cells around each of its
  // chokes; the cell of a choke of other regions only is reached but not crossed. The source is always crossed.
  const aroundChokes = (grid: Grid, region: number): Record<number, boolean> => {
    const { cols } = grid;
    const around: Record<number, boolean> = {};
    for (const choke of regionChokes[region] ?? []) {
      const at = choke * CHOKE_STRIDE;
      if (chokes[at] !== grid.continent) continue;
      const cell = cellOf(grid, chokes[at + 1], chokes[at + 2]);
      for (let dRow = -1; dRow <= 1; dRow++) {
        for (let dCol = -1; dCol <= 1; dCol++) {
          const row = cell.row + dRow;
          const col = cell.col + dCol;
          if (row >= 0 && row < grid.rowCount && col >= 0 && col < cols) around[row * cols + col] = true;
        }
      }
    }
    return around;
  };

  const crossed = (grid: Grid, cell: number, root: number, region: number): boolean => {
    if (cell === root) return true;
    const sides = grid.sides[cell];
    return sides == null || sides.indexOf(region) >= 0;
  };

  const search = (grid: Grid, source: number, region: number, dist: Record<number, number>, prev: Record<number, number>): Search => {
    const { cols } = grid;
    const around = aroundChokes(grid, region);
    dist[source] = 0;
    prev[source] = NONE;
    push(heapKey, heapCell, 0, 0, source);
    let size = 1;
    let settled = 0;
    let frontier = 0;
    let truncated = false;
    while (size > 0) {
      const key = heapKey[0];
      const u = heapCell[0];
      if (key <= dist[u] && settled === MAX_SEARCH_CELLS) {
        truncated = true;
        break;
      }
      size -= 1;
      if (size > 0) popInto(heapKey, heapCell, size);
      if (key > dist[u]) continue;
      settled += 1;
      frontier = key;
      if (!crossed(grid, u, source, region)) continue;
      const row = Math.floor(u / cols);
      const col = u - row * cols;
      const mask = maskAt(grid, row, col);
      for (let d = 0; d < STEP_BIT.length; d++) {
        if (!steps(mask, d)) continue;
        const nextRow = row + STEP_ROW[d];
        const nextCol = col + STEP_COL[d];
        if (nextRow < 0 || nextRow >= grid.rowCount || nextCol < 0 || nextCol >= cols) continue;
        const v = nextRow * cols + nextCol;
        if (around[v] !== true && regionAt(grid, nextRow, nextCol) !== region) continue;
        const candidate = key + grid.cellYards * STEP_LENGTH[d] * (cellWater(maskAt(grid, nextRow, nextCol)) ? grid.swim : 1);
        const known = dist[v];
        if (known != null && candidate >= known) continue;
        dist[v] = candidate;
        prev[v] = u;
        push(heapKey, heapCell, size, candidate, v);
        size += 1;
      }
    }
    // Queued cells hold their latest key; drop them so that only settled cells answer.
    if (truncated) {
      for (let index = 0; index < size; index++) {
        const v = heapCell[index];
        if (heapKey[index] === dist[v]) {
          delete dist[v];
          delete prev[v];
        }
      }
    }
    const inDomain = (row: number, col: number): boolean => around[row * cols + col] === true || regionAt(grid, row, col) === region;
    return { frontier, truncated, inDomain };
  };

  const sight = (grid: Grid, from: Cell, to: Cell): boolean => {
    if (maskAt(grid, from.row, from.col) < 0 || maskAt(grid, to.row, to.col) < 0) return false;
    const rows = Math.abs(to.row - from.row);
    const cols = Math.abs(to.col - from.col);
    const rowSign = to.row > from.row ? 1 : -1;
    const colSign = to.col > from.col ? 1 : -1;
    let row = from.row;
    let col = from.col;
    let rowSteps = 0;
    let colSteps = 0;
    while (rowSteps < rows || colSteps < cols) {
      // Which cell border the line crosses next; both at once is a diagonal step.
      const order = (1 + 2 * colSteps) * rows - (1 + 2 * rowSteps) * cols;
      const dRow = order >= 0 ? rowSign : 0;
      const dCol = order <= 0 ? colSign : 0;
      if (!steps(maskAt(grid, row, col), DIRECTION[(dRow + 1) * 3 + dCol + 1])) return false;
      row += dRow;
      col += dCol;
      if (dRow !== 0) rowSteps += 1;
      if (dCol !== 0) colSteps += 1;
    }
    return true;
  };

  const centre = (grid: Grid, cell: number): WorldPos => {
    const row = Math.floor(cell / grid.cols);
    return { continent: grid.continent, x: grid.minX + (row + 0.5) * grid.cellYards, y: grid.minY + (cell - row * grid.cols + 0.5) * grid.cellYards };
  };

  // Turns along a chain of cells, simplified by sight from its first cell; both ends excluded.
  const turnsAlong = (grid: Grid, chain: number[]): WorldPos[] => {
    const cellAt = (index: number): Cell => {
      const row = Math.floor(chain[index] / grid.cols);
      return { row, col: chain[index] - row * grid.cols };
    };
    const turns: WorldPos[] = [];
    const last = chain.length - 1;
    let from = 0;
    while (from < last) {
      let to = from + 1;
      while (to < last && sight(grid, cellAt(from), cellAt(to + 1))) to += 1;
      if (to === last) break;
      turns.push(centre(grid, chain[to]));
      from = to;
    }
    return turns;
  };

  const makeField = (grid: Grid, origin: WorldPos, source: number, dist: Record<number, number>, prev: Record<number, number>, done: Search): RegionField => {
    const reached = (pos: WorldPos): number | null => {
      if (pos.continent !== grid.continent) return null;
      const cell = cellOf(grid, pos.x, pos.y);
      if (maskAt(grid, cell.row, cell.col) < 0) return null;
      const key = cell.row * grid.cols + cell.col;
      return dist[key] == null ? null : key;
    };
    // A truncated search walks at least to its frontier before reaching an open cell of its domain; past it, a target
    // is priced no lower than light prices it.
    const beyond = (pos: WorldPos): boolean => {
      if (!done.truncated || pos.continent !== grid.continent) return false;
      const cell = cellOf(grid, pos.x, pos.y);
      return maskAt(grid, cell.row, cell.col) >= 0 && done.inDomain(cell.row, cell.col);
    };
    const yards = (pos: WorldPos): number | null => {
      const cell = reached(pos);
      if (cell == null) return beyond(pos) ? Math.max(done.frontier * walkScale, distance(origin, pos) * CONSTANTS.detourFactor.value) : miss();
      if (cell === source) return distance(origin, pos) * walkScale;
      return (dist[cell] + distance(centre(grid, cell), pos)) * walkScale;
    };
    return {
      yardsTo(pos: WorldPos): number | null {
        try {
          trim();
          return yards(pos);
        } catch (error) {
          return failed(error);
        }
      },
      yardsToChoke(choke: number): number | null {
        try {
          trim();
          if (!isIndex(choke, chokes.length / CHOKE_STRIDE)) fail("choke " + choke + " is not a choke");
          const at = choke * CHOKE_STRIDE;
          return yards({ continent: chokes[at], x: chokes[at + 1], y: chokes[at + 2] });
        } catch (error) {
          return failed(error);
        }
      },
      pathTo(pos: WorldPos): WorldPos[] | null {
        try {
          trim();
          const target = reached(pos);
          if (target == null) return beyond(pos) ? null : miss();
          const chain: number[] = [];
          for (let cell = target; cell !== NONE; cell = prev[cell]) chain.push(cell);
          chain.reverse();
          return turnsAlong(grid, chain);
        } catch (error) {
          return failed(error);
        }
      },
    };
  };

  // Dijkstra from the target over the search's domain, each step taken backwards: v is relaxed from u when v's mask
  // steps to u, and water costs where the step enters (u). Its own heap: a player search may run between two grows.
  const makeTargetField = (grid: Grid, root: number, region: number): TargetField => {
    const { cols } = grid;
    const around = aroundChokes(grid, region);
    const dist: Record<number, number> = {};
    const prev: Record<number, number> = {};
    let keys: number[] = [];
    let cells: number[] = [];
    let size = 1;
    let settled = 0;
    // Grid yards of the last settled cell: a cell at most this far is final.
    let frontier = -1;
    let complete = false;
    const none = (): Decoded => ({ masks: {}, regions: {}, count: 0 });
    let own = none();
    dist[root] = 0;
    prev[root] = NONE;
    push(keys, cells, 0, 0, root);

    const settle = (budget: number): void => {
      let left = budget;
      while (size > 0 && left > 0 && settled < MAX_TARGET_CELLS) {
        const key = keys[0];
        const u = cells[0];
        size -= 1;
        if (size > 0) popInto(keys, cells, size);
        if (key > dist[u]) continue;
        settled += 1;
        left -= 1;
        frontier = key;
        if (!crossed(grid, u, root, region)) continue;
        const row = Math.floor(u / cols);
        const col = u - row * cols;
        const swim = cellWater(ownMaskAt(grid, own, row, col)) ? grid.swim : 1;
        for (let d = 0; d < STEP_BIT.length; d++) {
          const nextRow = row + STEP_ROW[d];
          const nextCol = col + STEP_COL[d];
          if (nextRow < 0 || nextRow >= grid.rowCount || nextCol < 0 || nextCol >= cols) continue;
          const v = nextRow * cols + nextCol;
          // Most neighbours are already known: their test is the cheapest.
          const candidate = key + grid.cellYards * STEP_LENGTH[d] * swim;
          const known = dist[v];
          if (known != null && candidate >= known) continue;
          if (!steps(ownMaskAt(grid, own, nextRow, nextCol), OPPOSITE[d])) continue;
          if (around[v] !== true && ownRegionAt(grid, own, nextRow, nextCol) !== region) continue;
          dist[v] = candidate;
          prev[v] = u;
          push(keys, cells, size, candidate, v);
          size += 1;
        }
      }
      if (size === 0 || settled >= MAX_TARGET_CELLS) {
        complete = true;
        keys = [];
        cells = [];
        size = 0;
        own = none();
      }
    };

    const settledAt = (pos: WorldPos): number | null => {
      if (pos.continent !== grid.continent) return null;
      const cell = cellOf(grid, pos.x, pos.y);
      if (maskAt(grid, cell.row, cell.col) < 0) return null;
      const at = cell.row * cols + cell.col;
      const known = dist[at];
      return known == null || known > frontier ? null : at;
    };

    return {
      grow(budget: number): boolean {
        if (complete) return true;
        try {
          trim();
          settle(budget);
        } catch (error) {
          failed(error);
          complete = true;
          frontier = -1;
          own = none();
        }
        return complete;
      },
      pathFrom(pos: WorldPos): WorldPos[] | null {
        try {
          trim();
          const start = settledAt(pos);
          if (start == null) return null;
          const chain: number[] = [];
          for (let at = start; at !== NONE; at = prev[at]) chain.push(at);
          return turnsAlong(grid, chain);
        } catch (error) {
          return failed(error);
        }
      },
      reaches(pos: WorldPos): boolean {
        try {
          trim();
          return settledAt(pos) != null;
        } catch (error) {
          failed(error);
          return false;
        }
      },
    };
  };

  return {
    from(pos: WorldPos, region: number): RegionField | null {
      try {
        trim();
        const grid = grids[pos.continent];
        if (grid == null) return miss();
        if (!isIndex(region, Infinity)) fail("region " + region + " is not a region");
        const cell = cellOf(grid, pos.x, pos.y);
        if (maskAt(grid, cell.row, cell.col) < 0) return miss();
        const source = cell.row * grid.cols + cell.col;
        const dist: Record<number, number> = {};
        const prev: Record<number, number> = {};
        return makeField(grid, pos, source, dist, prev, search(grid, source, region, dist, prev));
      } catch (error) {
        return failed(error);
      }
    },
    toward(target: WorldPos, region: number): TargetField | null {
      try {
        trim();
        const grid = grids[target.continent];
        if (grid == null) return miss();
        if (!isIndex(region, Infinity)) fail("region " + region + " is not a region");
        const cell = cellOf(grid, target.x, target.y);
        if (maskAt(grid, cell.row, cell.col) < 0) return miss();
        return makeTargetField(grid, cell.row * grid.cols + cell.col, region);
      } catch (error) {
        return failed(error);
      }
    },
    sees(a: WorldPos, b: WorldPos): boolean {
      try {
        trim();
        const grid = grids[a.continent];
        if (grid == null || b.continent !== a.continent) return false;
        return sight(grid, cellOf(grid, a.x, a.y), cellOf(grid, b.x, b.y));
      } catch (error) {
        failed(error);
        return false;
      }
    },
  };
}
