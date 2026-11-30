import type { WorldPos } from "../../src/core/geometry";
import type { PassagesData } from "../../src/data/generated/passages";
import { encodeRow } from "../../src/travel/passageRows";
import type { RegionWalk } from "../../src/travel/passages";
import { encodeChunks, passagesStamp, STEP_COL, STEP_ROW, WATER_BIT } from "../../src/travel/preciseCodec";
import type { PreciseData } from "../../src/travel/preciseData";
import { checkPrecise, createRegionWalk } from "../../src/travel/regionWalk";

export const CELL = 16;
export const WALK_SCALE = 1.1;
export const SWIM = 3;
export const pos = (x: number, y: number, continent = 0): WorldPos => ({ continent, x, y });
export const centre = (row: number, col: number): WorldPos => pos((row + 0.5) * CELL, (col + 0.5) * CELL);
export const straight = (a: WorldPos, b: WorldPos): number => Math.hypot(a.x - b.x, a.y - b.y);
export const fill = (rows: number, cols: number, region: number): number[][] => Array.from({ length: rows }, () => Array.from({ length: cols }, () => region));

// One char per 16 yd cell, rows along x: "#" closed, "." ground, "~" water. A step goes to an open neighbour; a
// diagonal also needs both orthogonal cells open.
export function masks(picture: string[]): number[][] {
  const open = (row: number, col: number): boolean => row >= 0 && row < picture.length && col >= 0 && col < picture[0].length && picture[row][col] !== "#";
  return picture.map((line, row) =>
    [...line].map((char, col) => {
      if (char === "#") return -1;
      let mask = char === "~" ? WATER_BIT : 0;
      STEP_ROW.forEach((dRow, d) => {
        const dCol = STEP_COL[d];
        if (open(row + dRow, col + dCol) && open(row + dRow, col) && open(row, col + dCol)) mask += 2 ** d;
      });
      return mask;
    }),
  );
}

// regions: one id per 32 yd cell; chokes: [x, y, regionA, regionB] on continent 0.
export function passages(regions: number[][], chokes: number[][] = []): PassagesData {
  return {
    source: {
      name: "Shortest Path Forever navmesh",
      commit: "test",
      walkScale: WALK_SCALE,
      mergeRatio: 0.8,
      minRegionNodes: 1000,
      chokeSpacing: 256,
      verifiedOn: "2026-11-29",
      expiresOn: "2026-12-29",
      walkPlacesHash: 0,
    },
    maps: [{ continent: 0, minX: 0, minY: 0, cellYards: CELL * 2, cols: regions[0].length, rows: regions.map(encodeRow) }],
    chokes: chokes.flatMap(([x, y, a, b]) => [0, x, y, a, b]),
    chokeEdges: [],
    placeRegion: [],
    placeChokes: [],
  };
}

export function precise(data: PassagesData, picture: string[], chunkCols = 64): PreciseData {
  return preciseOf(data, masks(picture), chunkCols);
}

export function preciseOf(data: PassagesData, cells: number[][], chunkCols = 64): PreciseData {
  return {
    source: {
      name: "Shortest Path Forever navmesh",
      commit: "test",
      passagesStamp: passagesStamp(data),
      cellYards: CELL,
      verifiedOn: "2026-11-29",
      expiresOn: "2026-12-29",
    },
    grids: [{ continent: 0, minX: 0, minY: 0, cellYards: CELL, swim: SWIM, cols: cells[0].length, chunkCols, rows: cells.flatMap((row) => encodeChunks(row, chunkCols)) }],
  };
}

export function walkFor(data: PassagesData, picture: string[]): RegionWalk {
  return createRegionWalk(data, checkPrecise(precise(data, picture), data));
}

export function walkOn(picture: string[], regions: number[][], chokes: number[][] = []): RegionWalk {
  return walkFor(passages(regions, chokes), picture);
}

// Cell masks as masks() builds them, edited before encoding.
export function walkOnMasks(cells: number[][], regions: number[][], chokes: number[][] = []): RegionWalk {
  const data = passages(regions, chokes);
  return createRegionWalk(data, checkPrecise(preciseOf(data, cells), data));
}
