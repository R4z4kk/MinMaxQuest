import { t } from "../core/l10n";
import { guard } from "../core/report";
import { SECTIONS, SETTINGS, type ActionSetting, type ChoiceSetting, type SettingSection, type SettingsContext, type ToggleSetting } from "./settings";
import { panel, surface } from "./skin";
import { button, BUTTON_HEIGHT, checkbox, COLOR, fader, fill, FONT_TITLE, GLYPH, onClick, paint, PAD, SIZE, text, UI_FEATURE, type Fader } from "./theme";
import { scaleGrip, type Scalable } from "./window";

const NAME = "MinMaxQuestSettings";
const SETTINGS_WIDTH = 320;
const SETTINGS_HEIGHT = 270;
const HEADER = 26;
const FOOTER = 22;
const SIDEBAR = 96;
const SIDEBAR_INSET = 6;
const SECTION_ROW = 20;
const CONTENT_X = SIDEBAR + PAD;
const CONTENT_WIDTH = SETTINGS_WIDTH - CONTENT_X - PAD;
const BODY_Y = -HEADER - 10;
const TOGGLE_ROW = 18;
const LABEL_ROOM = 14;
const ROW_GAP = 8;
const BUTTON_GAP = 4;
const GAP_TO_WINDOW = 4;

export interface SettingsPanel {
  toggle(): void;
  refresh(): void;
}

interface Row {
  section: SettingSection;
  widgets: WowRegion[];
  draw(): void;
  visible(): boolean;
}

function setShown(widget: WowRegion, on: boolean): void {
  if (on) widget.Show();
  else widget.Hide();
}

function toggleRow(parent: WowFrame, setting: ToggleSetting, ctx: SettingsContext, y: number, redraw: () => void): Row {
  const box = checkbox(parent, `MinMaxQuest${setting.id}`, t(setting.label), () => {
    setting.set(ctx, !setting.get(ctx));
    redraw();
  });
  box.frame.SetPoint("TOPLEFT", parent, "TOPLEFT", CONTENT_X, y);
  return { section: setting.section, widgets: [box.frame], draw: () => box.set(setting.get(ctx)), visible: () => true };
}

function choiceRow(parent: WowFrame, setting: ChoiceSetting, ctx: SettingsContext, y: number, redraw: () => void): Row {
  const label = text(parent, SIZE.small, COLOR.sub);
  label.SetPoint("TOPLEFT", parent, "TOPLEFT", CONTENT_X, y);
  label.SetWidth(CONTENT_WIDTH);
  label.SetText(t(setting.label));
  const widgets: WowRegion[] = [label];
  const buttons = setting.choices.map((choice) => {
    const created = button(parent, `MinMaxQuest${setting.id}${choice.value}`, choice.caption(), () => {
      setting.set(ctx, choice.value);
      redraw();
    });
    widgets.push(created.frame);
    return created;
  });
  buttons.forEach((created, i) => {
    if (i === 0) created.frame.SetPoint("TOPLEFT", parent, "TOPLEFT", CONTENT_X, y - LABEL_ROOM);
    else created.frame.SetPoint("LEFT", buttons[i - 1].frame, "RIGHT", BUTTON_GAP, 0);
  });
  return {
    section: setting.section,
    widgets,
    draw() {
      const current = setting.get(ctx);
      buttons.forEach((created, i) => created.setPrimary(setting.choices[i].value === current));
    },
    visible: () => true,
  };
}

function actionRow(parent: WowFrame, setting: ActionSetting, ctx: SettingsContext, y: number): Row {
  const created = button(parent, `MinMaxQuest${setting.id}`, t(setting.label), () => setting.run(ctx));
  created.setPrimary(true);
  created.frame.SetPoint("TOPLEFT", parent, "TOPLEFT", CONTENT_X, y);
  return { section: setting.section, widgets: [created.frame], draw() {}, visible: () => setting.visible(ctx) };
}

function rowHeight(kind: "toggle" | "choice" | "action"): number {
  if (kind === "toggle") return TOGGLE_ROW;
  if (kind === "choice") return LABEL_ROOM + BUTTON_HEIGHT + ROW_GAP;
  return BUTTON_HEIGHT + ROW_GAP;
}

function buildRows(parent: WowFrame, ctx: SettingsContext, redraw: () => void): Row[] {
  const next: Record<SettingSection, number> = { route: BODY_Y, navigation: BODY_Y, display: BODY_Y };
  return SETTINGS.map((setting) => {
    const y = next[setting.section];
    next[setting.section] = y - rowHeight(setting.kind);
    if (setting.kind === "toggle") return toggleRow(parent, setting, ctx, y, redraw);
    if (setting.kind === "choice") return choiceRow(parent, setting, ctx, y, redraw);
    return actionRow(parent, setting, ctx, y);
  });
}

interface SectionTab {
  id: SettingSection;
  set(active: boolean): void;
}

function sectionTab(parent: WowFrame, id: SettingSection, caption: string, index: number, select: () => void): SectionTab {
  const frame = CreateFrame("Button", `${NAME}Section${id}`, parent);
  frame.SetSize(SIDEBAR - SIDEBAR_INSET, SECTION_ROW);
  frame.SetPoint("TOPLEFT", parent, "TOPLEFT", SIDEBAR_INSET, -HEADER - 6 - index * SECTION_ROW);
  surface(frame, "hover", { layer: "HIGHLIGHT", dx: 3, dy: 1 });
  const marker = frame.CreateTexture(null, "OVERLAY");
  fill(marker, COLOR.accent);
  marker.SetSize(2, SECTION_ROW - 6);
  marker.SetPoint("LEFT", frame, "LEFT", 0, 0);
  const label = text(frame, SIZE.small, COLOR.sub);
  label.SetPoint("LEFT", frame, "LEFT", PAD, 0);
  label.SetText(caption);
  onClick(frame, select);
  return {
    id,
    set(active) {
      setShown(marker, active);
      paint(label, active ? COLOR.title : COLOR.sub);
    },
  };
}

function frameChrome(frame: WowFrame, onClose: () => void): void {
  frame.SetSize(SETTINGS_WIDTH, SETTINGS_HEIGHT);
  frame.EnableMouse(true);
  panel(frame);
  const title = text(frame, SIZE.section, COLOR.title, "LEFT", FONT_TITLE);
  title.SetPoint("TOPLEFT", frame, "TOPLEFT", PAD, -7);
  title.SetText(t("settings"));
  const close = CreateFrame("Button", `${NAME}Close`, frame);
  close.SetSize(16, 16);
  close.SetPoint("TOPRIGHT", frame, "TOPRIGHT", -6, -5);
  const cross = text(close, SIZE.title, COLOR.sub);
  cross.SetPoint("CENTER", close, "CENTER", 0, 0);
  cross.SetText(GLYPH.close);
  onClick(close, onClose);
  const sidebar = surface(frame, "footer");
  // Above the panel body, on the same layer.
  sidebar.SetDrawLayer("BACKGROUND", 1);
  sidebar.ClearAllPoints();
  sidebar.SetPoint("TOPLEFT", frame, "TOPLEFT", SIDEBAR_INSET, -HEADER);
  sidebar.SetPoint("BOTTOMRIGHT", frame, "BOTTOMLEFT", SIDEBAR, FOOTER);
  const help = text(frame, SIZE.label, COLOR.sub);
  help.SetPoint("BOTTOMLEFT", frame, "BOTTOMLEFT", PAD, 7);
  help.SetText(t("settingsHelp"));
}

// One generic panel draws every entry of SETTINGS, grouped by section: sections on the left, the chosen one's settings on the right.
export function createSettingsPanel(window: Scalable, ctx: SettingsContext): SettingsPanel {
  let frame: { frame: WowFrame; fade: Fader } | null = null;
  let active: SettingSection = SECTIONS[0].id;
  let rows: Row[] = [];
  let tabs: SectionTab[] = [];

  const draw = (): void => {
    for (const tab of tabs) tab.set(tab.id === active);
    for (const row of rows) {
      const shown = row.section === active && row.visible();
      for (const widget of row.widgets) setShown(widget, shown);
      if (shown) row.draw();
    }
  };

  const build = (): { frame: WowFrame; fade: Fader } => {
    const created = CreateFrame("Frame", NAME, window.frame);
    created.SetPoint("TOPRIGHT", window.frame, "TOPLEFT", -GAP_TO_WINDOW, 0);
    const fade = fader(created);
    frameChrome(created, () => fade.hide());
    tabs = SECTIONS.map((section, i) =>
      sectionTab(created, section.id, t(section.label), i, () => {
        active = section.id;
        draw();
      }),
    );
    rows = buildRows(created, ctx, draw);
    scaleGrip(created, `${NAME}Grip`, window);
    created.Hide();
    // Closes with the window instead of reopening with it.
    created.SetScript("OnHide", () => guard(UI_FEATURE, () => created.Hide()));
    UISpecialFrames.push(NAME);
    return { frame: created, fade };
  };

  return {
    toggle() {
      if (frame != null && frame.frame.IsShown() && !frame.fade.closing()) {
        frame.fade.hide();
        return;
      }
      const current = frame ?? build();
      frame = current;
      current.fade.show();
      draw();
    },
    refresh() {
      if (frame != null && frame.frame.IsShown()) draw();
    },
  };
}
