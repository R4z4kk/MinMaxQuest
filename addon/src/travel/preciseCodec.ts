import type { PassagesData } from "../data/generated/passages";

export const STEP_ROW: number[] = [1, -1, 0, 0, 1, 1, -1, -1];
export const STEP_COL: number[] = [0, 0, 1, -1, 1, -1, 1, -1];
// Bit 8, above the step bits: the cell is mostly water, a step into it costs its grid's swim times its yards.
export const WATER_BIT = 256;

// Step bits of a grid cell, 0 when closed.
export function cellSteps(mask: number): number {
  return mask < 0 ? 0 : mask % WATER_BIT;
}

export function cellWater(mask: number): boolean {
  return mask >= WATER_BIT;
}

export function passagesStamp(data: PassagesData): string {
  return [
    data.source.commit,
    data.source.verifiedOn,
    data.source.walkScale,
    data.source.mergeRatio,
    data.source.minRegionNodes,
    data.source.chokeSpacing,
    data.source.walkPlacesHash,
    data.chokes.length,
    data.chokeEdges.length,
    data.placeChokes.length,
  ].join("|");
}
