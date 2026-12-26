import { guard } from "../core/report";
import { ACCOUNT_DEFAULTS } from "../core/storage";
import { coverRow } from "../questlog/questLogButton";
import { border, outline, surface } from "./skin";

export type Color = [number, number, number, number];

function hex(value: number, alpha = 1): Color {
  return [Math.floor(value / 65536) / 255, (Math.floor(value / 256) % 256) / 255, (value % 256) / 255, alpha];
}

export const COLOR = {
  line: [1, 1, 1, 0.12] as Color,
  title: hex(0xf1e7c8),
  done: hex(0x8f8aa8),
  rowText: hex(0xdddddd),
  track: [0, 0, 0, 0.45] as Color,
  text: hex(0xdddddd),
  sub: hex(0xb3acd2),
  accent: hex(0xc9a75a),
  // Blizzard quest text / icon yellow, for map pins and farm areas.
  quest: hex(0xffd100),
  kill: hex(0xf08a74),
  collect: hex(0x8fd0a0),
  grey: hex(0x858585),
  nextText: hex(0xcfcfcf),
  stepText: hex(0xbdbdbd),
};

export const FONT = "Fonts\\ARIALN.TTF";
export const FONT_TITLE = "Fonts\\FRIZQT__.TTF";
export const SIZE = { body: 12, small: 11, label: 10, title: 16, section: 13 };
export const PAD = 10;
export const UI_FEATURE = "window";
// ARIALN lacks most symbol glyphs: textures or Latin-1 characters only.
export const GLYPH = {
  check: "|TInterface\\RAIDFRAME\\ReadyCheck-Ready:0|t ",
  current: "» ",
  close: "×",
  dropdown: "|TInterface\\ChatFrame\\UI-ChatIcon-ScrollDown-Up:12|t",
};
const CHECK_TEXTURE = "Interface\\Buttons\\UI-CheckBox-Check";
export const BUTTON_HEIGHT = 16;
const BUTTON_PADDING = 12;
const BAR_HEIGHT = 4;
const ICON_SIZE = 16;
const HEADER_HEIGHT = 18;
const HEADER_GAP = 6;

const HEX = "0123456789abcdef";

function hexByte(value: number): string {
  const byte = Math.min(255, Math.max(0, Math.round(value * 255)));
  return HEX.charAt(Math.floor(byte / 16)) + HEX.charAt(byte % 16);
}

export function colorCode(c: Color): string {
  return `|cff${hexByte(c[0])}${hexByte(c[1])}${hexByte(c[2])}`;
}

export function fill(texture: WowTexture, c: Color): void {
  texture.SetColorTexture(c[0], c[1], c[2], c[3]);
}

export function paint(fontString: WowFontString, c: Color): void {
  fontString.SetTextColor(c[0], c[1], c[2]);
}

// BetterBags Next open and close times (sonata/themes/next/default.lua:250-251).
export const FADE_IN_SEC = 0.45;
export const FADE_OUT_SEC = 0.24;

export interface Fader {
  show(): void;
  hide(): void;
  closing(): boolean;
}

function fadeGroup(frame: WowFrame, from: number, to: number, seconds: number, smoothing: "IN" | "OUT", done: () => void): WowAnimationGroup | null {
  if (typeof frame.CreateAnimationGroup !== "function") return null;
  try {
    const group = frame.CreateAnimationGroup();
    const alpha = group.CreateAnimation("Alpha");
    alpha.SetFromAlpha(from);
    alpha.SetToAlpha(to);
    alpha.SetDuration(seconds);
    alpha.SetSmoothing(smoothing);
    group.SetScript("OnFinished", () => guard(UI_FEATURE, done));
    return group;
  } catch {
    return null;
  }
}

// Fades a frame in on show and out before hiding it; shows and hides at once without the animation API or off screen.
export function fader(frame: WowFrame): Fader {
  const fadeIn = fadeGroup(frame, 0, 1, FADE_IN_SEC, "OUT", () => frame.SetAlpha(1));
  const fadeOut = fadeGroup(frame, 1, 0, FADE_OUT_SEC, "IN", () => {
    frame.Hide();
    frame.SetAlpha(1);
  });
  const animated = fadeIn != null && fadeOut != null;
  const closing = (): boolean => fadeOut != null && fadeOut.IsPlaying();
  return {
    closing: () => closing(),
    show() {
      const wasClosing = closing();
      fadeOut?.Stop();
      if (frame.IsShown() && !wasClosing) return;
      fadeIn?.Stop();
      if (!animated || wasClosing) {
        frame.SetAlpha(1);
        frame.Show();
        return;
      }
      frame.SetAlpha(0);
      frame.Show();
      fadeIn?.Play();
    },
    hide() {
      if (!frame.IsShown() || closing()) return;
      fadeIn?.Stop();
      frame.SetAlpha(1);
      if (!animated || !frame.IsVisible()) {
        frame.Hide();
        return;
      }
      fadeOut?.Play();
    },
  };
}

type Layout = (width: number, height: number) => void;

const layouts: Layout[] = [];
let width = ACCOUNT_DEFAULTS.width;
let height = ACCOUNT_DEFAULTS.height;

export function windowWidth(): number {
  return width;
}

// Runs the layout now and each time the window size changes.
export function onWindowSize(layout: Layout): void {
  layouts.push(layout);
  layout(width, height);
}

export function setWindowSize(nextWidth: number, nextHeight: number): void {
  width = nextWidth;
  height = nextHeight;
  for (const layout of layouts) layout(width, height);
}

// Keeps a region margin px narrower than the window.
export function spanWindow(region: WowRegion, margin: number, fixedHeight: number | null = null): void {
  onWindowSize((full) => {
    if (fixedHeight == null) region.SetWidth(full - margin);
    else region.SetSize(full - margin, fixedHeight);
  });
}

interface ScaledText {
  fontString: WowFontString;
  font: string;
  size: number;
}

const texts: ScaledText[] = [];
// Re-fits widgets whose size follows their text.
const refits: (() => void)[] = [];
let textScale = 1;

function applyFont(entry: ScaledText): void {
  entry.fontString.SetFont(entry.font, Math.round(entry.size * textScale), "");
}

export function onTextScale(refit: () => void): void {
  refits.push(refit);
}

export function setTextScale(scale: number): void {
  textScale = scale;
  for (const entry of texts) applyFont(entry);
  for (const refit of refits) refit();
}

export function text(parent: WowFrame, size: number, c: Color, justify: "LEFT" | "RIGHT" = "LEFT", font: string = FONT): WowFontString {
  const fontString = parent.CreateFontString(null, "OVERLAY");
  const entry: ScaledText = { fontString, font, size };
  texts.push(entry);
  applyFont(entry);
  paint(fontString, c);
  fontString.SetJustifyH(justify);
  fontString.SetWordWrap(false);
  // Keeps text readable over bright ground behind a see-through panel.
  fontString.SetShadowColor(0, 0, 0, 0.9);
  fontString.SetShadowOffset(1, -1);
  return fontString;
}

// Sizes a font string to its text, cut at max; returns the width.
export function fit(fontString: WowFontString, value: string, max: number): number {
  fontString.SetWidth(0);
  fontString.SetText(value);
  const width = Math.min(Math.ceil(fontString.GetStringWidth()) + 1, max);
  fontString.SetWidth(width);
  return width;
}

export function onClick(frame: WowFrame, handler: () => void): void {
  frame.SetScript("OnClick", () => {
    guard(UI_FEATURE, handler);
  });
}

// right returns the quest whose log it opened, if any: out of combat a secure button covering the row then shows its details.
export function onRowClick(frame: WowFrame, left: () => void, right: () => number | null): void {
  frame.RegisterForClicks("LeftButtonUp", "RightButtonUp");
  frame.SetScript("OnClick", (_, mouse) => {
    guard(UI_FEATURE, mouse === "RightButton" ? right : left);
  });
  frame.SetScript("OnEnter", () => coverRow(frame, left, right));
}

export interface Button {
  frame: WowFrame;
  // max: widest frame, the caption is cut to fit.
  setText(value: string, max?: number): void;
  setPrimary(on: boolean): void;
}

export function button(parent: WowFrame, name: string | null, value: string, handler: () => void): Button {
  const frame = CreateFrame("Button", name, parent);
  frame.SetHeight(BUTTON_HEIGHT);
  surface(frame, "control");
  surface(frame, "hover", { layer: "HIGHLIGHT" });
  const paintEdge = outline(frame, "card", COLOR.line);
  const caption = text(frame, SIZE.small, COLOR.sub);
  caption.SetPoint("CENTER", frame, "CENTER", 0, 0);
  onClick(frame, handler);
  let shown = value;
  let room = Infinity;
  const refit = (): void => frame.SetWidth(fit(caption, shown, room - BUTTON_PADDING) + BUTTON_PADDING);
  refits.push(refit);
  const api: Button = {
    frame,
    setText(next, max = Infinity) {
      shown = next;
      room = max;
      refit();
    },
    setPrimary(on) {
      paintEdge(on ? COLOR.accent : COLOR.line);
      paint(caption, on ? COLOR.text : COLOR.sub);
    },
  };
  api.setText(value);
  return api;
}

export interface Bar {
  setFraction(fraction: number): void;
  setShown(on: boolean): void;
  place(width: number, x: number): void;
}

export function bar(parent: WowFrame, width: number, x: number, y: number): Bar {
  const track = parent.CreateTexture(null, "ARTWORK");
  fill(track, COLOR.track);
  const filled = parent.CreateTexture(null, "OVERLAY");
  fill(filled, COLOR.accent);
  filled.SetPoint("TOPLEFT", track, "TOPLEFT", 0, 0);
  let full = width;
  let part = 0;
  const api: Bar = {
    place(nextWidth, nextX) {
      full = nextWidth;
      track.SetSize(full, BAR_HEIGHT);
      track.ClearAllPoints();
      track.SetPoint("TOPLEFT", parent, "TOPLEFT", nextX, y);
      if (part > 0) filled.SetSize(full * part, BAR_HEIGHT);
    },
    setShown(on) {
      if (on) track.Show();
      else {
        track.Hide();
        filled.Hide();
      }
    },
    setFraction(fraction) {
      part = Math.min(1, Math.max(0, fraction));
      if (part <= 0) {
        filled.Hide();
        return;
      }
      filled.SetSize(full * part, BAR_HEIGHT);
      filled.Show();
    },
  };
  api.place(width, x);
  return api;
}

export interface Checkbox {
  frame: WowFrame;
  set(on: boolean): void;
}

export function checkbox(parent: WowFrame, name: string, value: string, handler: () => void): Checkbox {
  const frame = CreateFrame("Button", name, parent);
  const box = CreateFrame("Frame", null, frame);
  box.SetSize(10, 10);
  box.SetPoint("LEFT", frame, "LEFT", 0, 0);
  border(box, COLOR.sub);
  const check = box.CreateTexture(null, "OVERLAY");
  check.SetTexture(CHECK_TEXTURE);
  check.SetSize(14, 14);
  check.SetPoint("CENTER", box, "CENTER", 0, 0);
  const caption = text(frame, SIZE.small, COLOR.sub);
  caption.SetPoint("LEFT", box, "RIGHT", 4, 0);
  caption.SetText(value);
  const fit = (): void => {
    frame.SetSize(caption.GetStringWidth() + 14, 14);
  };
  fit();
  refits.push(fit);
  onClick(frame, handler);
  return {
    frame,
    set(on) {
      if (on) check.Show();
      else check.Hide();
      paint(caption, on ? COLOR.accent : COLOR.sub);
    },
  };
}

export type IconKind = "accept" | "turnin" | "kill" | "collect" | "fly" | "hearth" | "done" | "progress" | "empty";

const KIND_TEXTURE: Record<IconKind, string | null> = {
  accept: "Interface\\GossipFrame\\AvailableQuestIcon",
  turnin: "Interface\\GossipFrame\\ActiveQuestIcon",
  kill: "Interface\\CURSOR\\Attack",
  collect: "Interface\\CURSOR\\Pickup",
  fly: "Interface\\CURSOR\\Taxi",
  hearth: "Interface\\Icons\\INV_Misc_Rune_01",
  done: "Interface\\RAIDFRAME\\ReadyCheck-Ready",
  progress: null,
  empty: null,
};

const KIND_TINT: Partial<Record<IconKind, Color>> = { kill: COLOR.kill, collect: COLOR.collect };

export interface KindIcon {
  frame: WowFrame;
  set(kind: IconKind): void;
}

export function createKindIcon(parent: WowFrame, size: number = ICON_SIZE): KindIcon {
  const frame = CreateFrame("Frame", null, parent);
  frame.SetSize(size, size);
  const glyph = frame.CreateTexture(null, "ARTWORK");
  glyph.SetAllPoints(frame);
  const mark = text(frame, SIZE.body, COLOR.accent);
  mark.SetPoint("CENTER", frame, "CENTER", 0, 0);
  mark.SetText("»");
  const api: KindIcon = {
    frame,
    set(kind) {
      const path = KIND_TEXTURE[kind];
      if (path != null) {
        const tint = KIND_TINT[kind] ?? null;
        glyph.SetTexture(path);
        glyph.SetDesaturated(tint != null);
        glyph.SetVertexColor(tint?.[0] ?? 1, tint?.[1] ?? 1, tint?.[2] ?? 1, 1);
        glyph.Show();
      } else glyph.Hide();
      if (kind === "progress") mark.Show();
      else mark.Hide();
    },
  };
  api.set("empty");
  return api;
}

export interface SectionHeader {
  frame: WowFrame;
  set(label: string, count: string): void;
}

// margin: how much narrower than the window the header is.
export function createSectionHeader(parent: WowFrame, margin: number): SectionHeader {
  const frame = CreateFrame("Frame", null, parent);
  spanWindow(frame, margin, HEADER_HEIGHT);
  const caption = text(frame, SIZE.section, COLOR.title, "LEFT", FONT_TITLE);
  caption.SetPoint("LEFT", frame, "LEFT", 0, 0);
  const total = text(frame, SIZE.small, COLOR.sub);
  total.SetPoint("LEFT", caption, "RIGHT", HEADER_GAP, 0);
  return {
    frame,
    set(label, count) {
      caption.SetText(label);
      total.SetText(count);
    },
  };
}
