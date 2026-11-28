import type { AccessEntry, AccessStep } from "./types";

export type KeyStepKind = "kill" | "click" | "item" | "quest";

export interface KeyDef {
  item: number;
  name: { enUS: string; frFR: string };
  faction: AccessEntry["faction"];
  // Steps before the key, in order; every item, the key included, comes from the step just before it.
  obtain: { kind: KeyStepKind; ref: number }[];
}

// Door keys Attune does not list. Item, source and doors are checked at generation against cmangos classic-db
// (item_template, creature/gameobject loot, quest_template rewards, gameobject_template doors) and wago.tools Lock;
// faction against QuestieDB requiredRaces. frFR names: QuestieDB v1.1.6 l10n/Forever/lookupItems/frFR.lua.
export const KEYS: KeyDef[] = [
  {
    item: 5396,
    name: { enUS: "Key to Searing Gorge", frFR: "Clé de la gorge des Vents brûlants" },
    faction: "A",
    obtain: [
      { kind: "kill", ref: 5833 },
      { kind: "item", ref: 10000 },
      { kind: "quest", ref: 3181 },
      { kind: "quest", ref: 3182 },
      { kind: "quest", ref: 3201 },
    ],
  },
  { item: 6893, name: { enUS: "Workshop Key", frFR: "Clé d'atelier" }, faction: "AH", obtain: [{ kind: "kill", ref: 6235 }] },
  { item: 11140, name: { enUS: "Prison Cell Key", frFR: "Clé de la prison" }, faction: "AH", obtain: [{ kind: "kill", ref: 9018 }] },
  { item: 12382, name: { enUS: "Key to the City", frFR: "Clé de la ville" }, faction: "AH", obtain: [{ kind: "kill", ref: 10435 }] },
  { item: 13873, name: { enUS: "Viewing Room Key", frFR: "Clé de la Chambre des visions" }, faction: "AH", obtain: [{ kind: "kill", ref: 11622 }] },
  { item: 18249, name: { enUS: "Crescent Key", frFR: "Clé en croissant" }, faction: "AH", obtain: [{ kind: "kill", ref: 14354 }] },
  { item: 18266, name: { enUS: "Gordok Courtyard Key", frFR: "Clé de la cour des Gordok" }, faction: "AH", obtain: [{ kind: "click", ref: 179516 }] },
  { item: 18268, name: { enUS: "Gordok Inner Door Key", frFR: "Clé de la porte intérieure des Gordok" }, faction: "AH", obtain: [{ kind: "kill", ref: 14326 }] },
];

export function keyEntryId(item: number): string {
  return `key-${item}`;
}

const STEP_GAP = 10;

export function keyEntry(def: KeyDef): AccessEntry {
  const kinds: { kind: AccessStep["kind"]; ref: number }[] = [...def.obtain, { kind: "item", ref: def.item }, { kind: "end", ref: 0 }];
  const steps = kinds.map(({ kind, ref }, i): AccessStep => ({ id: (i + 1) * STEP_GAP, kind, ref, follows: i === 0 ? [] : [i * STEP_GAP], origin: "cmangos" }));
  return { id: keyEntryId(def.item), group: "key", faction: def.faction, levels: null, name: { ...def.name }, steps };
}
