import { PRECISE } from "../../../addon/precise/data";
import type { WorldPos } from "../../../addon/src/core/geometry";
import { PASSAGES } from "../../../addon/src/data/generated/passages";
import type { TravelData } from "../../../addon/src/data/generated/travel";
import { setReportSink } from "../../../addon/src/core/report";
import { passagesFor } from "../../../addon/src/game/routing";
import type { PassageField, Passages } from "../../../addon/src/travel/passages";
import type { PreciseData } from "../../../addon/src/travel/preciseData";
import { checkPrecise, createRegionWalk } from "../../../addon/src/travel/regionWalk";

// Each cached field holds about 100 KB.
export const MAX_CACHED_FIELDS = 10000;

// reportOnce prints through the game's print; here a precise error must stop the tool with its message.
setReportSink((line) => {
  throw new Error(line);
});

let checked: { raw: unknown; data: PreciseData } | null = null;
const cachedPassages = new WeakMap<Passages, Passages>();

// passagesFor falls back to light walks on a bad bundle; the tools must fail instead.
export function requirePrecise(raw: unknown = PRECISE): PreciseData {
  if (checked != null && checked.raw === raw) return checked.data;
  const data = checkPrecise(raw, PASSAGES);
  createRegionWalk(PASSAGES, data);
  checked = { raw, data };
  return data;
}

// fromPoint depends only on the position; routes ask it for the same places millions of times.
export function cacheFields(passages: Passages, maxFields: number = MAX_CACHED_FIELDS): Passages {
  const fields = new Map<string, PassageField | null>();
  return {
    regionAt: (pos: WorldPos) => passages.regionAt(pos),
    fromPlace: (place: number) => passages.fromPlace(place),
    fromPoint(pos: WorldPos): PassageField | null {
      const key = `${pos.continent}:${pos.x}:${pos.y}`;
      if (fields.has(key)) return fields.get(key) ?? null;
      const field = passages.fromPoint(pos);
      if (fields.size >= maxFields) fields.clear();
      fields.set(key, field);
      return field;
    },
  };
}

export function builderPassages(travel: TravelData): Passages | null {
  const passages = passagesFor(travel, requirePrecise());
  if (passages == null) return null;
  const known = cachedPassages.get(passages);
  if (known != null) return known;
  const wrapped = cacheFields(passages);
  cachedPassages.set(passages, wrapped);
  return wrapped;
}
