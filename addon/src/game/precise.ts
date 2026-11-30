import type { PassagesData } from "../data/generated/passages";
import type { PreciseData } from "../travel/preciseData";
import { checkPrecise } from "../travel/regionWalk";

export const PRECISE_ADDON = "MinMaxQuest_Precise";
// Set by the precise bundle (addon/precise/entry.ts).
const PRECISE_GLOBAL = "MinMaxQuestPreciseData";

export interface AddonLoader {
  load(name: string): { loaded: boolean; reason: string | null };
  global(name: string): unknown;
  clockMs(): number;
  memoryKb(): number;
}

export type PreciseLoad = { ok: true; data: PreciseData; ms: number; kb: number } | { ok: false; reason: string };

export function loadPrecise(loader: AddonLoader, passages: PassagesData): PreciseLoad {
  const startMs = loader.clockMs();
  const startKb = loader.memoryKb();
  try {
    const result = loader.load(PRECISE_ADDON);
    if (!result.loaded) return { ok: false, reason: result.reason ?? "not loaded" };
    const data = checkPrecise(loader.global(PRECISE_GLOBAL), passages);
    return { ok: true, data, ms: loader.clockMs() - startMs, kb: loader.memoryKb() - startKb };
  } catch (error) {
    return { ok: false, reason: String(error) };
  }
}
