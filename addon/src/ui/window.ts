import { t, type L10nKey } from "../core/l10n";
import { guard } from "../core/report";
import { MAX_SCALE, MIN_SCALE, type AccountDb, type CharDb } from "../core/storage";
import { panel } from "./skin";
import { COLOR, fader, FONT_TITLE, fill, onClick, paint, PAD, SIZE, text, UI_FEATURE, WINDOW_HEIGHT, WINDOW_WIDTH } from "./theme";

export type TabId = CharDb["tab"];

export interface TabView {
  // drag: lets a mouse-enabled frame of the tab move the window.
  render(parent: WowFrame, drag: (handle: WowFrame) => void): void;
  refresh(): void;
}

// A frame whose size follows AccountDb.scale (percent).
export interface Scalable {
  frame: WowFrame;
  scale(): number;
  setScale(percent: number): void;
}

export interface WindowApi extends Scalable {
  setTab(tab: TabId): void;
  isShown(): boolean;
  setShown(shown: boolean): void;
  // Re-applies the tab when the Quest tab availability changed, e.g. on the ding to the maximum level.
  syncQuestTab(): void;
}

const TAB_ORDER: TabId[] = ["quest", "completion", "access", "group"];
const TAB_LABEL: Record<TabId, L10nKey> = { quest: "tabQuest", access: "tabAccess", completion: "tabCompletion", group: "tabGroup" };
const HEADER_HEIGHT = 26;
export const TAB_HEIGHT = 24;
export const CONTENT_TOP = HEADER_HEIGHT + TAB_HEIGHT;
const GEAR_TEXTURE = "Interface\\Buttons\\UI-OptionsButton";
export const EYE_TEXTURE = "Interface\\AddOns\\MinMaxQuest\\media\\eye.tga";
const GRIP_TEXTURE = "Interface\\ChatFrame\\UI-ChatIM-SizeGrabber-Up";
const GRIP_SIZE = 14;
const UNDERLINE_OVERHANG = 12;

export interface TabButton {
  frame: WowFrame;
  setActive(active: boolean): void;
}

export function createTabButton(parent: WowFrame, name: string, value: string, handler: () => void): TabButton {
  const frame = CreateFrame("Button", name, parent);
  const caption = text(frame, SIZE.small, COLOR.sub);
  caption.SetPoint("CENTER", frame, "CENTER", 0, 0);
  caption.SetText(value);
  const underline = frame.CreateTexture(null, "OVERLAY");
  fill(underline, COLOR.accent);
  underline.SetHeight(2);
  underline.SetPoint("BOTTOM", frame, "BOTTOM", 0, 0);
  underline.SetWidth(caption.GetStringWidth() + UNDERLINE_OVERHANG);
  onClick(frame, handler);
  return {
    frame,
    setActive(active) {
      paint(caption, active ? COLOR.title : COLOR.sub);
      if (active) underline.Show();
      else underline.Hide();
    },
  };
}

// Dragging the grip down-right grows the window; the size is the zoom of the whole frame, so layouts stay intact.
export function scaleGrip(parent: WowFrame, name: string, target: Scalable): void {
  const grip = CreateFrame("Button", name, parent);
  grip.SetSize(GRIP_SIZE, GRIP_SIZE);
  grip.SetPoint("BOTTOMRIGHT", parent, "BOTTOMRIGHT", -2, 2);
  // Above the tab contents, which are created later.
  grip.SetFrameLevel(parent.GetFrameLevel() + 10);
  const icon = grip.CreateTexture(null, "OVERLAY");
  icon.SetTexture(GRIP_TEXTURE);
  icon.SetAllPoints(grip);
  grip.EnableMouse(true);
  grip.SetScript("OnMouseDown", () => {
    guard(UI_FEATURE, () => {
      const [x0, y0] = GetCursorPosition();
      const start = target.scale();
      // Cursor pixels per percent: the window is WINDOW_WIDTH wide at 100 %.
      const pixels = (WINDOW_WIDTH * UIParent.GetEffectiveScale()) / 100;
      grip.SetScript("OnUpdate", () => {
        guard(UI_FEATURE, () => {
          const [x, y] = GetCursorPosition();
          const grown = (x - x0 + (y0 - y)) / 2 / pixels;
          target.setScale(Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(start + grown))));
        });
      });
    });
  });
  grip.SetScript("OnMouseUp", () => grip.SetScript("OnUpdate", null));
}

export function placeTabs(parent: WowFrame, tabs: TabButton[], width: number, y: number): void {
  const each = width / tabs.length;
  tabs.forEach((tab, i) => {
    tab.frame.SetSize(each, TAB_HEIGHT);
    tab.frame.ClearAllPoints();
    tab.frame.SetPoint("TOPLEFT", parent, "TOPLEFT", i * each, y);
  });
}

function tooltip(owner: WowFrame, key: L10nKey): void {
  owner.SetScript("OnEnter", () => {
    guard(UI_FEATURE, () => {
      GameTooltip.SetOwner(owner, "ANCHOR_BOTTOM");
      GameTooltip.SetText(t(key));
      GameTooltip.Show();
    });
  });
  owner.SetScript("OnLeave", () => GameTooltip.Hide());
}

// questAvailable: false once the route is over (max level), the Quest tab is then hidden; null while unknown.
export function createWindow(
  db: CharDb,
  account: AccountDb,
  tabs: Record<TabId, TabView>,
  hideAll: () => void,
  questAvailable: () => boolean | null,
  toggleSettings: () => void,
): WindowApi {
  const frame = CreateFrame("Frame", "MinMaxQuestWindow", UIParent);
  frame.SetScale(account.scale / 100);
  frame.SetFrameStrata("MEDIUM");
  frame.SetClampedToScreen(true);
  panel(frame);
  const fade = fader(frame);
  if (db.window != null) frame.SetPoint("TOPLEFT", UIParent, "BOTTOMLEFT", db.window.x, db.window.y);
  else frame.SetPoint("TOPRIGHT", UIParent, "RIGHT", -40, 200);
  frame.SetMovable(true);
  const drag = (handle: WowFrame): void => {
    handle.EnableMouse(true);
    handle.RegisterForDrag("LeftButton");
    handle.SetScript("OnDragStart", () => {
      guard(UI_FEATURE, () => frame.StartMoving());
    });
    handle.SetScript("OnDragStop", () => {
      guard(UI_FEATURE, () => {
        frame.StopMovingOrSizing();
        const left = frame.GetLeft();
        const top = frame.GetTop();
        if (left != null && top != null) db.window = { x: left, y: top };
      });
    });
  };
  drag(frame);

  const title = text(frame, SIZE.title, COLOR.title, "LEFT", FONT_TITLE);
  title.SetPoint("TOPLEFT", frame, "TOPLEFT", PAD, -5);
  title.SetText("MinMaxQuest");

  const gear = CreateFrame("Button", "MinMaxQuestGear", frame);
  gear.SetSize(14, 14);
  gear.SetPoint("TOPRIGHT", frame, "TOPRIGHT", -8, -6);
  const gearIcon = gear.CreateTexture(null, "ARTWORK");
  gearIcon.SetTexture(GEAR_TEXTURE);
  gearIcon.SetSize(14, 14);
  gearIcon.SetPoint("CENTER", gear, "CENTER", 0, 0);
  onClick(gear, toggleSettings);
  tooltip(gear, "settings");

  const eye = CreateFrame("Button", "MinMaxQuestEye", frame);
  eye.SetSize(14, 14);
  eye.SetPoint("TOPRIGHT", gear, "TOPLEFT", -6, 0);
  const eyeIcon = eye.CreateTexture(null, "ARTWORK");
  eyeIcon.SetTexture(EYE_TEXTURE);
  eyeIcon.SetSize(14, 14);
  eyeIcon.SetPoint("CENTER", eye, "CENTER", 0, 0);
  onClick(eye, hideAll);
  tooltip(eye, "hideAll");

  const contents: Partial<Record<TabId, WowFrame>> = {};
  let api: WindowApi | null = null;
  const buttons = TAB_ORDER.map((id) => createTabButton(frame, `MinMaxQuestTab${id}`, t(TAB_LABEL[id]), () => api?.setTab(id)));

  const content = (id: TabId): WowFrame => {
    const existing = contents[id];
    if (existing != null) return existing;
    const created = CreateFrame("Frame", null, frame);
    created.SetPoint("TOPLEFT", frame, "TOPLEFT", 0, -CONTENT_TOP);
    created.SetPoint("BOTTOMRIGHT", frame, "BOTTOMRIGHT", 0, 0);
    contents[id] = created;
    tabs[id].render(created, (handle) => drag(handle));
    return created;
  };

  let quest = true;
  const setTab = (wanted: TabId): void => {
    quest = questAvailable() ?? quest;
    const tab = wanted === "quest" && !quest ? "completion" : wanted;
    db.tab = tab;
    if (tab === "quest" || tab === "completion") db.activeMode = tab;
    const view = tabs[tab];
    frame.SetSize(WINDOW_WIDTH, WINDOW_HEIGHT);
    placeTabs(frame, buttons.filter((_, i) => quest || TAB_ORDER[i] !== "quest"), WINDOW_WIDTH, -HEADER_HEIGHT);
    TAB_ORDER.forEach((id, i) => {
      const active = id === tab;
      buttons[i].setActive(active);
      if (id === "quest") {
        if (quest) buttons[i].frame.Show();
        else buttons[i].frame.Hide();
      }
      const existing = contents[id];
      if (!active && existing != null) existing.Hide();
    });
    content(tab).Show();
    view.refresh();
  };

  // Keeps the top-left corner in place on screen while the zoom changes.
  const setScale = (percent: number): void => {
    if (percent === account.scale) return;
    const before = account.scale;
    const left = frame.GetLeft();
    const top = frame.GetTop();
    account.scale = percent;
    frame.SetScale(percent / 100);
    if (left == null || top == null) return;
    const ratio = before / percent;
    db.window = { x: left * ratio, y: top * ratio };
    frame.ClearAllPoints();
    frame.SetPoint("TOPLEFT", UIParent, "BOTTOMLEFT", db.window.x, db.window.y);
  };
  scaleGrip(frame, "MinMaxQuestWindowGrip", { frame, scale: () => account.scale, setScale: (percent) => setScale(percent) });

  frame.Hide();
  api = {
    frame,
    scale: () => account.scale,
    setScale: (percent) => setScale(percent),
    setTab: (tab) => setTab(tab),
    isShown: () => frame.IsShown() && !fade.closing(),
    setShown(shown) {
      if (!shown) {
        fade.hide();
        return;
      }
      fade.show();
      setTab(db.tab);
    },
    syncQuestTab() {
      const known = questAvailable();
      if (frame.IsShown() && known != null && known !== quest) setTab(db.tab);
    },
  };
  return api;
}
