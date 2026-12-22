import type { ArrowApi } from "../arrow/arrowFrame";
import { currentLocale, resolveLanguage, t, type L10nKey } from "../core/l10n";
import { FONT_SIZES, OPACITIES, SCALES, type AccountDb, type CharDb } from "../core/storage";
import { setPanelOpacity, setPanelStyle } from "./skin";
import { setTextScale } from "./theme";

export interface SettingsContext {
  db: CharDb;
  account: AccountDb;
  arrow(): ArrowApi;
  refreshTargets(): void;
  refreshPins(): void;
  setScale(percent: number): void;
}

export type SettingSection = "route" | "navigation" | "display";

export const SECTIONS: { id: SettingSection; label: L10nKey }[] = [
  { id: "route", label: "sectionRoute" },
  { id: "navigation", label: "sectionNavigation" },
  { id: "display", label: "sectionDisplay" },
];

export interface Choice {
  // Widget name suffix and stored value; 0 stands for "off" where the stored value is null.
  value: string | number;
  caption(): string;
}

interface Base {
  // Widget name: MinMaxQuest<id>, plus the choice value for a choice button.
  id: string;
  section: SettingSection;
  label: L10nKey;
}

export interface ToggleSetting extends Base {
  kind: "toggle";
  get(ctx: SettingsContext): boolean;
  set(ctx: SettingsContext, on: boolean): void;
}

export interface ChoiceSetting extends Base {
  kind: "choice";
  choices: Choice[];
  get(ctx: SettingsContext): string | number;
  set(ctx: SettingsContext, value: string | number): void;
}

export interface ActionSetting extends Base {
  kind: "action";
  visible(ctx: SettingsContext): boolean;
  run(ctx: SettingsContext): void;
}

export type Setting = ToggleSetting | ChoiceSetting | ActionSetting;

const fixed = (caption: string) => () => caption;

// Adding a setting: one entry here plus its l10n strings.
export const SETTINGS: Setting[] = [
  {
    id: "RouteElites", section: "route", label: "includeElites", kind: "toggle",
    get: (ctx) => ctx.db.routeElites,
    set(ctx, on) {
      ctx.db.routeElites = on;
      ctx.refreshTargets();
    },
  },
  {
    id: "RouteDungeons", section: "route", label: "includeDungeons", kind: "toggle",
    get: (ctx) => ctx.db.routeDungeons,
    set(ctx, on) {
      ctx.db.routeDungeons = on;
      ctx.refreshTargets();
    },
  },
  {
    id: "ShowGrey", section: "route", label: "showGrey", kind: "toggle",
    get: (ctx) => ctx.db.completion.showTrivial,
    set(ctx, on) {
      ctx.db.completion.showTrivial = on;
      ctx.refreshTargets();
    },
  },
  {
    id: "Gap", section: "route", label: "maxQuestLevel", kind: "choice",
    choices: [{ value: 0, caption: () => t("off") }, { value: 1, caption: fixed("-1") }, { value: 2, caption: fixed("-2") }, { value: 3, caption: fixed("-3") }],
    get: (ctx) => ctx.db.minLevelGap ?? 0,
    set(ctx, value) {
      ctx.db.minLevelGap = value === 0 || typeof value !== "number" ? null : value;
      ctx.refreshTargets();
    },
  },
  {
    id: "AutoFly", section: "navigation", label: "autoFly", kind: "toggle",
    get: (ctx) => ctx.db.autoFly,
    set(ctx, on) {
      ctx.db.autoFly = on;
    },
  },
  {
    id: "NativeWaypoint", section: "navigation", label: "nativeWaypoint", kind: "toggle",
    get: (ctx) => ctx.db.nativeWaypoint,
    set(ctx, on) {
      ctx.db.nativeWaypoint = on;
      ctx.refreshPins();
    },
  },
  {
    id: "LockArrow", section: "navigation", label: "lockArrow", kind: "toggle",
    get: (ctx) => ctx.arrow().isLocked(),
    set: (ctx, on) => ctx.arrow().setLocked(on),
  },
  {
    id: "Language", section: "display", label: "language", kind: "choice",
    choices: [{ value: "auto", caption: () => t("languageAuto") }, { value: "enUS", caption: fixed("English") }, { value: "frFR", caption: fixed("Français") }],
    get: (ctx) => ctx.account.locale,
    set(ctx, value) {
      if (value === "auto" || value === "enUS" || value === "frFR") ctx.account.locale = value;
    },
  },
  {
    id: "Scale", section: "display", label: "uiScale", kind: "choice",
    choices: SCALES.map((percent) => ({ value: percent, caption: fixed(`${percent}%`) })),
    get: (ctx) => ctx.account.scale,
    set(ctx, value) {
      if (typeof value === "number") ctx.setScale(value);
    },
  },
  {
    id: "FontSize", section: "display", label: "textSize", kind: "choice",
    choices: FONT_SIZES.map((percent) => ({ value: percent, caption: fixed(`${percent}%`) })),
    get: (ctx) => ctx.account.fontSize,
    set(ctx, value) {
      if (typeof value !== "number") return;
      ctx.account.fontSize = value;
      setTextScale(value / 100);
    },
  },
  {
    id: "Style", section: "display", label: "panelStyle", kind: "choice",
    choices: [{ value: "night", caption: () => t("styleNight") }, { value: "layers", caption: () => t("styleLayers") }],
    get: (ctx) => ctx.account.style,
    set(ctx, value) {
      if (value !== "night" && value !== "layers") return;
      ctx.account.style = value;
      setPanelStyle(value);
    },
  },
  {
    id: "Opacity", section: "display", label: "panelOpacity", kind: "choice",
    choices: OPACITIES.map((percent) => ({ value: percent, caption: fixed(`${percent}%`) })),
    get: (ctx) => ctx.account.opacity,
    set(ctx, value) {
      if (typeof value !== "number") return;
      ctx.account.opacity = value;
      setPanelOpacity(value / 100);
    },
  },
  {
    id: "Reload", section: "display", label: "reload", kind: "action",
    visible: (ctx) => resolveLanguage(ctx.account.locale) !== currentLocale(),
    run: () => ReloadUI(),
  },
];
