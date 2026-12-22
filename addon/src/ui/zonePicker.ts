import { guard } from "../core/report";
import type { ZoneEntry } from "./maps";
import { panel, surface } from "./skin";
import { COLOR, GLYPH, onClick, PAD, SIZE, text, UI_FEATURE } from "./theme";
import { percentText } from "./viewModel";

export interface ZonePicker {
  toggle(anchor: WowFrame, entries: ZoneEntry[], onSelect: (areaId: number) => void): void;
  hide(): void;
}

const NAME = "MinMaxQuestZonePicker";
const VISIBLE_ROWS = 14;
const ROW_HEIGHT = 16;
const WIDTH = 220;
const PERCENT_WIDTH = 36;
const WHEEL_STEP = 3;

// Plain list frame instead of UIDropDownMenu, which taints.
export function createZonePicker(parent: WowFrame): ZonePicker {
  let frame: WowFrame | null = null;
  const captions: { name: WowFontString; percent: WowFontString }[] = [];
  let entries: ZoneEntry[] = [];
  let offset = 0;
  let chosen: ((areaId: number) => void) | null = null;

  const draw = (): void => {
    captions.forEach((caption, i) => {
      const entry = entries[offset + i];
      caption.name.SetText(entry == null ? "" : (entry.current ? GLYPH.current : "") + entry.name);
      caption.percent.SetText(entry == null ? "" : percentText(entry.progress));
    });
  };

  const build = (): WowFrame => {
    const created = CreateFrame("Frame", NAME, parent);
    created.SetFrameStrata("DIALOG");
    created.SetWidth(WIDTH);
    created.EnableMouse(true);
    created.EnableMouseWheel(true);
    panel(created, { solid: true });
    created.SetScript("OnMouseWheel", (_, delta) => {
      guard(UI_FEATURE, () => {
        const last = Math.max(0, entries.length - VISIBLE_ROWS);
        offset = Math.min(last, Math.max(0, offset - delta * WHEEL_STEP));
        draw();
      });
    });
    for (let i = 0; i < VISIBLE_ROWS; i++) {
      // TSTL shares one loop variable across iterations in Lua: closures need their own copy.
      const slot = i;
      const row = CreateFrame("Button", `${NAME}Row${i + 1}`, created);
      row.SetSize(WIDTH - 2, ROW_HEIGHT);
      row.SetPoint("TOPLEFT", created, "TOPLEFT", 1, -4 - i * ROW_HEIGHT);
      surface(row, "hover", { layer: "HIGHLIGHT", dx: 4 });
      const name = text(row, SIZE.small, COLOR.text);
      name.SetPoint("LEFT", row, "LEFT", PAD - 2, 0);
      name.SetWidth(WIDTH - 2 * PAD - PERCENT_WIDTH);
      const percent = text(row, SIZE.small, COLOR.sub, "RIGHT");
      percent.SetPoint("RIGHT", row, "RIGHT", -(PAD - 2), 0);
      captions.push({ name, percent });
      onClick(row, () => {
        const entry = entries[offset + slot];
        if (entry == null || chosen == null) return;
        created.Hide();
        chosen(entry.areaId);
      });
    }
    UISpecialFrames.push(NAME);
    return created;
  };

  return {
    hide() {
      if (frame != null) frame.Hide();
      chosen = null;
    },
    toggle(anchor, list, onSelect) {
      const picker = frame ?? build();
      frame = picker;
      if (picker.IsShown() && chosen != null) {
        picker.Hide();
        chosen = null;
        return;
      }
      entries = list;
      offset = 0;
      chosen = onSelect;
      picker.ClearAllPoints();
      picker.SetPoint("BOTTOMLEFT", anchor, "TOPLEFT", 0, 6);
      picker.SetHeight(Math.max(1, Math.min(VISIBLE_ROWS, list.length)) * ROW_HEIGHT + 8);
      draw();
      picker.Show();
    },
  };
}
