import type { PassagesData } from "../data/generated/passages";

export const STEP_ROW: number[] = [1, -1, 0, 0, 1, 1, -1, -1];
export const STEP_COL: number[] = [0, 0, 1, -1, 1, -1, 1, -1];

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
