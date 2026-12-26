export type LanguageSetting = "auto" | "enUS" | "frFR";
export type PanelStyle = "night" | "layers";

// Quest mode off: the Quest tab and the route are hidden, Completion drives the arrow. Tests turn it on.
export const FEATURES = { questMode: false };

export interface AccountDb {
  version: 1;
  locale: LanguageSetting;
  // Zoom in percent, shared by the main window and the settings panel.
  scale: number;
  // Main window size before the zoom.
  width: number;
  height: number;
  // Panel background opacity in percent.
  opacity: number;
  style: PanelStyle;
  // Text size in percent, on top of the window size.
  fontSize: number;
}

export interface CharDb {
  version: 1;
  tab: "quest" | "access" | "completion" | "group";
  activeMode: "quest" | "completion";
  window: { x: number; y: number } | null;
  arrow: { x: number; y: number; locked: boolean } | null;
  itemButton: { x: number; y: number } | null;
  hidden: boolean;
  completion: {
    mode: "proximity" | "zone" | "log";
    zoneAreaId: number | null;
    showTrivial: boolean;
  };
  minLevelGap: number | null;
  routeElites: boolean;
  routeDungeons: boolean;
  autoFly: boolean;
  nativeWaypoint: boolean;
  pinnedQuestId: number | null;
  skippedQuests: number[];
  trackedChains: string[];
  knownTaxiNodes: number[];
  taxiNames: { [nodeId: number]: string };
  expandedChain: string | null;
  hearthPos: { continent: number; x: number; y: number } | null;
  route: { variant: string | null; startIndex: number; skippedSteps: number[] };
  dungeonReturns: number[];
  usedSpots: { [key: string]: { continent: number; x: number; y: number }[] };
}

export const ACCOUNT_DEFAULTS: AccountDb = { version: 1, locale: "auto", scale: 100, width: 320, height: 480, opacity: 75, style: "night", fontSize: 100 };
export const SCALES = [80, 90, 100, 115, 130, 150];
// 94, the former default, is left out on purpose: a stored 94 falls back to the new default.
export const OPACITIES = [45, 60, 75, 85, 100];
// Above 120 % the text no longer fits the fixed row heights.
export const FONT_SIZES = [90, 100, 110, 120];
export const MIN_SCALE = 80;
export const MAX_SCALE = 150;
export const MIN_WIDTH = 260;
export const MAX_WIDTH = 640;
export const MIN_HEIGHT = 280;
export const MAX_HEIGHT = 800;

export const CHAR_DEFAULTS: CharDb = {
  version: 1,
  tab: "quest",
  activeMode: "quest",
  window: null,
  arrow: null,
  itemButton: null,
  hidden: false,
  completion: { mode: "proximity", zoneAreaId: null, showTrivial: true },
  minLevelGap: null,
  routeElites: false,
  routeDungeons: false,
  autoFly: true,
  nativeWaypoint: true,
  pinnedQuestId: null,
  skippedQuests: [],
  trackedChains: [],
  knownTaxiNodes: [],
  taxiNames: {},
  expandedChain: null,
  hearthPos: null,
  route: { variant: null, startIndex: 0, skippedSteps: [] },
  dungeonReturns: [],
  usedSpots: {},
};

// Sample values describing the shape of fields whose default is null.
const CHAR_SHAPES = {
  window: { x: 0, y: 0 },
  arrow: { x: 0, y: 0, locked: false },
  itemButton: { x: 0, y: 0 },
  completion: { zoneAreaId: 0 },
  minLevelGap: 0,
  pinnedQuestId: 0,
  expandedChain: "",
  hearthPos: { continent: 0, x: 0, y: 0 },
  route: { variant: "" },
};

type Dict = Record<string, unknown>;

function merge(saved: unknown, defaults: unknown, shape: unknown): unknown {
  if (defaults == null) {
    if (saved == null) return null;
    if (shape == null) return saved;
    return typeof saved === typeof shape ? merge(saved, shape, null) : null;
  }
  if (typeof defaults !== "object") return typeof saved === typeof defaults ? saved : defaults;
  const defs = defaults as Dict;
  const keys = Object.keys(defs);
  const source: Dict | null = typeof saved === "object" && saved != null ? (saved as Dict) : null;
  if (keys.length === 0) return source ?? (Array.isArray(defaults) ? [] : {});
  const shapes: Dict = typeof shape === "object" && shape != null ? (shape as Dict) : {};
  // Lua drops null-valued keys, so nullable fields are enumerated from the shape too.
  for (const key of Object.keys(shapes)) if (defs[key] == null) keys.push(key);
  const out: Dict = {};
  for (const key of keys) out[key] = merge(source == null ? null : source[key], defs[key], shapes[key]);
  return out;
}

// Fills missing keys, replaces wrong primitive types, drops unknown keys.
// Empty-object defaults act as free-form containers (arrays, maps): saved tables are kept as is.
export function withDefaults<T>(saved: unknown, defaults: T, shape: unknown = null): T {
  return merge(saved, defaults, shape) as T;
}

function isIndex(value: unknown): boolean {
  return typeof value === "number" && value >= 0 && Math.floor(value) === value;
}

function isSpotList(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  for (const item of value) {
    if (typeof item !== "object" || item == null) return false;
    const { continent, x, y } = item as Dict;
    if (typeof continent !== "number" || typeof x !== "number" || typeof y !== "number") return false;
  }
  return true;
}

function isIndexList(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  for (const item of value) if (!isIndex(item)) return false;
  return true;
}

function isBetween(value: number, min: number, max: number): boolean {
  return Math.floor(value) === value && value >= min && value <= max;
}

export function loadCharDb(saved: unknown): CharDb {
  const db = withDefaults(saved, CHAR_DEFAULTS, CHAR_SHAPES);
  if (db.tab !== "quest" && db.tab !== "access" && db.tab !== "completion" && db.tab !== "group") db.tab = CHAR_DEFAULTS.tab;
  if (db.activeMode !== "quest" && db.activeMode !== "completion") db.activeMode = CHAR_DEFAULTS.activeMode;
  if (!FEATURES.questMode) {
    if (db.tab === "quest") db.tab = "completion";
    db.activeMode = "completion";
  }
  if (!isIndex(db.route.startIndex)) db.route.startIndex = 0;
  if (!isIndexList(db.route.skippedSteps)) db.route.skippedSteps = [];
  if (!isIndexList(db.dungeonReturns)) db.dungeonReturns = [];
  for (const key of Object.keys(db.usedSpots)) if (!isSpotList(db.usedSpots[key])) delete db.usedSpots[key];
  if (db.completion.mode !== "proximity" && db.completion.mode !== "zone" && db.completion.mode !== "log") {
    db.completion.mode = CHAR_DEFAULTS.completion.mode;
  }
  return db;
}

export function loadAccountDb(saved: unknown): AccountDb {
  const db = withDefaults(saved, ACCOUNT_DEFAULTS);
  if (db.locale !== "auto" && db.locale !== "enUS" && db.locale !== "frFR") db.locale = ACCOUNT_DEFAULTS.locale;
  if (!isBetween(db.scale, MIN_SCALE, MAX_SCALE)) db.scale = ACCOUNT_DEFAULTS.scale;
  if (!isBetween(db.width, MIN_WIDTH, MAX_WIDTH)) db.width = ACCOUNT_DEFAULTS.width;
  if (!isBetween(db.height, MIN_HEIGHT, MAX_HEIGHT)) db.height = ACCOUNT_DEFAULTS.height;
  if (!OPACITIES.includes(db.opacity)) db.opacity = ACCOUNT_DEFAULTS.opacity;
  if (db.style !== "night" && db.style !== "layers") db.style = ACCOUNT_DEFAULTS.style;
  if (!FONT_SIZES.includes(db.fontSize)) db.fontSize = ACCOUNT_DEFAULTS.fontSize;
  return db;
}
