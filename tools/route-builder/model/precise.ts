import { PRECISE } from "../../../addon/precise/data";
import { PASSAGES } from "../../../addon/src/data/generated/passages";
import type { PreciseData } from "../../../addon/src/travel/preciseData";
import { checkPrecise, createRegionWalk } from "../../../addon/src/travel/regionWalk";

// passagesFor falls back to light walks on a bad bundle; the tools must fail instead.
export function requirePrecise(raw: unknown = PRECISE): PreciseData {
  const data = checkPrecise(raw, PASSAGES);
  createRegionWalk(PASSAGES, data);
  return data;
}
