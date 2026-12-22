import { guard } from "../core/report";
import { surface } from "./skin";
import { COLOR, fill, UI_FEATURE, WINDOW_WIDTH } from "./theme";

export const ROW = 20;
// The scroll thumb's column, right of the rows.
export const ROW_WIDTH = WINDOW_WIDTH - 6;
const SURFACE_INSET = 6;
// Left above a section header, between two blocks.
const BLOCK_GAP = 3;
export const HEADER_DROP = -1;
const THUMB_WIDTH = 3;
const WHEEL_LINES = 3;
const MAX_SECTIONS = 3;

export interface ScrollList {
  frame: WowFrame;
  slots: number;
  wheel(frame: WowFrame): void;
  // headers: line index of each section header, in order.
  show(count: number, headers: number[]): void;
  toTop(): void;
}

export interface ListRow {
  frame: WowFrame;
  setActive(on: boolean): void;
  setHover(on: boolean): void;
}

export function headerLines<T>(lines: T[], isHeader: (line: T) => boolean): number[] {
  const out: number[] = [];
  lines.forEach((line, i) => {
    if (isHeader(line)) out.push(i);
  });
  return out;
}

// A fixed pool of rows over a longer list; bind fills one row slot with a line index, possibly past the end.
export function createScrollList(
  parent: WowFrame, name: string, y: number, height: number, bind: (slot: number, line: number) => void,
): ScrollList {
  const slots = Math.floor(height / ROW);
  const frame = CreateFrame("Frame", name, parent);
  frame.SetSize(WINDOW_WIDTH, slots * ROW);
  frame.SetPoint("TOPLEFT", parent, "TOPLEFT", 0, y);
  const blocks: WowTexture[] = [];
  for (let i = 0; i < MAX_SECTIONS; i++) blocks.push(surface(frame, "block"));
  const thumb = frame.CreateTexture(null, "OVERLAY");
  fill(thumb, COLOR.line);
  thumb.SetWidth(THUMB_WIDTH);
  thumb.Hide();
  let count = 0;
  let headers: number[] = [];
  let offset = 0;

  const draw = (): void => {
    offset = Math.max(0, Math.min(offset, count - slots));
    for (let slot = 0; slot < slots; slot++) bind(slot, offset + slot);
    blocks.forEach((block, i) => {
      const start = (headers[i] ?? count) - offset;
      const from = Math.max(start, 0);
      const to = Math.min((headers[i + 1] ?? count) - offset, slots);
      if (to <= from) {
        block.Hide();
        return;
      }
      const gap = start < 0 ? 0 : BLOCK_GAP;
      block.ClearAllPoints();
      block.SetPoint("TOPLEFT", frame, "TOPLEFT", SURFACE_INSET, -from * ROW - gap);
      block.SetSize(WINDOW_WIDTH - 2 * SURFACE_INSET, (to - from) * ROW - gap);
      block.Show();
    });
    if (count <= slots) {
      thumb.Hide();
      return;
    }
    const full = slots * ROW;
    thumb.SetHeight(Math.max(ROW, (full * slots) / count));
    thumb.ClearAllPoints();
    thumb.SetPoint("TOPRIGHT", frame, "TOPRIGHT", -2, -(full * offset) / count);
    thumb.Show();
  };

  const wheel = (target: WowFrame): void => {
    target.EnableMouseWheel(true);
    target.SetScript("OnMouseWheel", (_, delta) => {
      guard(UI_FEATURE, () => {
        offset -= delta * WHEEL_LINES;
        draw();
      });
    });
  };
  wheel(frame);

  return {
    frame,
    slots,
    wheel: (target) => wheel(target),
    show(lines, starts) {
      count = lines;
      headers = starts;
      draw();
    },
    toTop() {
      offset = 0;
    },
  };
}

export function createListRow(list: ScrollList, name: string, slot: number): ListRow {
  const frame = CreateFrame("Button", name, list.frame);
  frame.SetSize(ROW_WIDTH, ROW);
  frame.SetPoint("TOPLEFT", list.frame, "TOPLEFT", 0, -slot * ROW);
  const active = surface(frame, "active", { dx: SURFACE_INSET, dy: 1 });
  const hover = surface(frame, "hover", { layer: "HIGHLIGHT", dx: SURFACE_INSET, dy: 1 });
  active.Hide();
  list.wheel(frame);
  const toggle = (texture: WowTexture, on: boolean): void => {
    if (on) texture.Show();
    else texture.Hide();
  };
  return { frame, setActive: (on) => toggle(active, on), setHover: (on) => toggle(hover, on) };
}
