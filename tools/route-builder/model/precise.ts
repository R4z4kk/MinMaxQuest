import { PRECISE } from "../../../addon/precise/data";
import type { WorldPos } from "../../../addon/src/core/geometry";
import { PASSAGES } from "../../../addon/src/data/generated/passages";
import type { TravelData } from "../../../addon/src/data/generated/travel";
import { passagesFor } from "../../../addon/src/game/routing";
import type { PassageField, Passages } from "../../../addon/src/travel/passages";
import type { PreciseData } from "../../../addon/src/travel/preciseData";
import { checkPrecise, createRegionWalk } from "../../../addon/src/travel/regionWalk";

const MAX_CACHED_FIELDS = 50000;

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
export function builderPassages(travel: TravelData): Passages | null {
  const passages = passagesFor(travel, requirePrecise());
  if (passages == null) return null;
  const known = cachedPassages.get(passages);
  if (known != null) return known;
  const fields = new Map<string, PassageField | null>();
  const wrapped: Passages = {
    regionAt: (pos: WorldPos) => passages.regionAt(pos),
    fromPlace: (place: number) => passages.fromPlace(place),
    fromPoint(pos: WorldPos): PassageField | null {
      const key = `${pos.continent}:${pos.x}:${pos.y}`;
      if (fields.has(key)) return fields.get(key) ?? null;
      const field = passages.fromPoint(pos);
      if (fields.size >= MAX_CACHED_FIELDS) fields.clear();
      fields.set(key, field);
      return field;
    },
  };
  cachedPassages.set(passages, wrapped);
  return wrapped;
}
