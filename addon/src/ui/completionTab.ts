import { t } from "../core/l10n";
import { guard, reportOnce } from "../core/report";
import type { CharDb } from "../core/storage";
import type { QuestInfo, QuestRepository } from "../data/questRepository";
import { questLabel, type Engine } from "../game/engine";
import { openQuestLog } from "../questlog/openQuestLog";
import { zoneTotals, type ZoneProgress } from "../targets/completion";
import { playerZone, zoneEntries, type ZoneIndex } from "./maps";
import { createListRow, createScrollList, HEADER_DROP, headerLines, type ListRow, type ScrollList } from "./scrollList";
import { confirmSkip } from "./skipDialog";
import { surface } from "./skin";
import {
  bar, button, checkbox, COLOR, createKindIcon, createSectionHeader, fill, fit, FONT_TITLE, GLYPH, onClick, onRowClick, onTextScale, onWindowSize, paint, PAD, SIZE, spanWindow, text,
  UI_FEATURE, windowWidth, type Bar, type Button, type Checkbox, type KindIcon,
  type SectionHeader,
} from "./theme";
import { CONTENT_TOP, type TabView } from "./window";
import {
  completionLines, countText, focusZone, footerTexts, headerZone, logCountText, modeText, MODES, percentText, progressText, stepView, zoneLabel, formatCount,
  type CompletionLine, type Mode,
} from "./viewModel";
import { createZonePicker } from "./zonePicker";

export interface CompletionDeps {
  db: CharDb;
  engine: Engine;
  repo: QuestRepository;
  quests(): QuestInfo[];
  zones(): ZoneIndex;
  // The filters are also in Settings.
  filtersChanged(): void;
}

const MARGIN = 2 * PAD;
const GAP = 8;
const CARD_HEIGHT = 74;
const CARD_ICON = 26;
const CARD_TEXT_X = 46;
const CARD_TIME_WIDTH = 56;
const CARD_ACTIONS_Y = -50;
// Left for the Pinned and Skip buttons, right of the progress bar.
const CARD_BUTTONS_ROOM = 154;
const MODES_Y = -(GAP + CARD_HEIGHT + GAP);
const MODES_HEIGHT = 22;
const LIST_Y = MODES_Y - MODES_HEIGHT - 5;
const FOOTER_INSET = 6;
const FOOTER_HEIGHT = 34;
const FOOTER_MARGIN = 2 * FOOTER_INSET;
const COUNT_GAP = 6;
// Stops short of the size grip.
const FOOTER_BAR_MARGIN = FOOTER_MARGIN + PAD + 20;
const LIST_BOTTOM = FOOTER_HEIGHT + FOOTER_INSET + 4;
const NAME_X = PAD + 22;
const TIME_WIDTH = 44;
const LEVEL_WIDTH = 20;
const EMPTY: ZoneProgress = { done: 0, total: 0 };

interface Line {
  row: ListRow;
  questId: number | null;
  header: SectionHeader;
  icon: KindIcon;
  level: WowFontString;
  name: WowFontString;
  time: WowFontString;
}

function showIf(frame: WowRegion, on: boolean): void {
  if (on) frame.Show();
  else frame.Hide();
}

// Same call as Questie_Forever (Interface 16001) TrackerHeaderFrame.lua; no denominator rather than a guessed one.
export function questLogMax(): number | null {
  const read = C_QuestLog.GetMaxNumQuestsCanAccept;
  const max = read == null ? null : read();
  if (max == null || !(max > 0)) {
    reportOnce("questLogMax", "C_QuestLog.GetMaxNumQuestsCanAccept unavailable: quest log max hidden");
    return null;
  }
  return max;
}

export function togglePin(engine: Engine, db: CharDb, questId: number): void {
  engine.pin(db.pinnedQuestId === questId ? null : questId);
}

// The quest, once its log is opening; null when it could not.
export function openInLog(engine: Engine, repo: QuestRepository, questId: number): number | null {
  return openQuestLog(questId, engine.snapshot()?.state.inLog.has(questId) ?? false, questLabel(questId, repo.get(questId))) ? questId : null;
}

function paintLine(line: Line, data: CompletionLine | null): void {
  const row = data != null && data.kind === "row";
  line.questId = data != null && data.kind === "row" ? data.questId : null;
  showIf(line.row.frame, data != null);
  // A section header lets the mouse through, to drag the window.
  line.row.frame.EnableMouse(row);
  line.row.setActive(data != null && data.kind === "row" && data.tone === "target");
  showIf(line.header.frame, data != null && data.kind === "section");
  showIf(line.icon.frame, row);
  showIf(line.level, row);
  showIf(line.name, row);
  showIf(line.time, row);
  if (data == null) return;
  if (data.kind === "section") {
    line.header.set(data.label, formatCount(data.count));
    return;
  }
  line.icon.set(data.icon);
  line.level.SetText(data.level);
  line.name.SetText(data.name);
  line.time.SetText(data.time);
  const grey = data.tone === "grey";
  paint(line.name, grey ? COLOR.grey : data.tone === "target" ? COLOR.title : COLOR.rowText);
  paint(line.level, grey ? COLOR.grey : COLOR.sub);
  paint(line.time, grey ? COLOR.grey : COLOR.text);
}

export function skipCurrent(engine: Engine, repo: QuestRepository, redraw: () => void): void {
  const current = engine.current();
  if (current == null) return;
  skipStepOrQuest(engine, repo, redraw, current.questId, current.route?.index ?? null);
}

export function skipStepOrQuest(engine: Engine, repo: QuestRepository, redraw: () => void, id: number | null, index: number | null): void {
  if (id == null) {
    if (index != null) engine.skipStep(index);
    redraw();
    return;
  }
  const result = engine.skip(id, false);
  if (result.needsConfirm) {
    confirmSkip({ name: questLabel(id, repo.get(id)) }, result.followUps, result.lost, () => {
      engine.skip(id, true);
      redraw();
    });
  }
  redraw();
}

interface Card {
  icon: KindIcon;
  title: WowFontString;
  detail: WowFontString;
  time: WowFontString;
  bar: Bar;
  skip: Button;
  pinned: Button;
}

function createCard(parent: WowFrame, onSkip: () => void, onUnpin: () => void): Card {
  const frame = CreateFrame("Frame", "MinMaxQuestCurrentCard", parent);
  spanWindow(frame, MARGIN, CARD_HEIGHT);
  frame.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, -GAP);
  surface(frame, "card");
  const accent = frame.CreateTexture(null, "ARTWORK");
  fill(accent, COLOR.accent);
  accent.SetSize(2, CARD_HEIGHT - 2 * GAP);
  accent.SetPoint("LEFT", frame, "LEFT", 0, 0);
  const icon = createKindIcon(frame, CARD_ICON);
  icon.frame.SetPoint("TOPLEFT", frame, "TOPLEFT", 11, -10);
  const title = text(frame, SIZE.section, COLOR.title, "LEFT", FONT_TITLE);
  title.SetPoint("TOPLEFT", frame, "TOPLEFT", CARD_TEXT_X, -10);
  spanWindow(title, MARGIN + CARD_TEXT_X + CARD_TIME_WIDTH + PAD);
  const time = text(frame, SIZE.section, COLOR.accent, "RIGHT");
  time.SetPoint("TOPRIGHT", frame, "TOPRIGHT", -PAD, -10);
  time.SetWidth(CARD_TIME_WIDTH);
  const detail = text(frame, SIZE.body, COLOR.sub);
  detail.SetPoint("TOPLEFT", frame, "TOPLEFT", CARD_TEXT_X, -29);
  spanWindow(detail, MARGIN + CARD_TEXT_X + PAD);
  const skip = button(frame, "MinMaxQuestCompletionSkip", t("skip"), onSkip);
  skip.setPrimary(true);
  skip.frame.SetPoint("TOPRIGHT", frame, "TOPRIGHT", -PAD, CARD_ACTIONS_Y);
  const pinned = button(frame, "MinMaxQuestCompletionUnpin", `${t("pinnedTag")} · ${GLYPH.close}`, onUnpin);
  pinned.frame.SetPoint("RIGHT", skip.frame, "LEFT", -6, 0);
  const progress = bar(frame, 0, CARD_TEXT_X, CARD_ACTIONS_Y - 6);
  onWindowSize((width) => progress.place(width - MARGIN - CARD_TEXT_X - CARD_BUTTONS_ROOM, CARD_TEXT_X));
  return { icon, title, detail, time, skip, pinned, bar: progress };
}

interface ModePicker {
  set(mode: Mode): void;
}

function createModePicker(parent: WowFrame, select: (mode: Mode) => void): ModePicker {
  const frame = CreateFrame("Frame", null, parent);
  spanWindow(frame, MARGIN, MODES_HEIGHT);
  frame.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, MODES_Y);
  surface(frame, "footer");
  const segments = MODES.map((mode, i) => {
    const segment = CreateFrame("Button", `MinMaxQuestCompletionTab${mode}`, frame);
    onWindowSize((full) => {
      const width = (full - MARGIN) / MODES.length;
      segment.SetSize(width, MODES_HEIGHT);
      segment.ClearAllPoints();
      segment.SetPoint("TOPLEFT", frame, "TOPLEFT", i * width, 0);
    });
    const active = surface(segment, "active", { dx: 2, dy: 2 });
    surface(segment, "hover", { layer: "HIGHLIGHT", dx: 2, dy: 2 });
    const caption = text(segment, SIZE.small, COLOR.sub);
    caption.SetPoint("CENTER", segment, "CENTER", 0, 0);
    caption.SetText(modeText(mode));
    onClick(segment, () => select(mode));
    return { mode, active, caption };
  });
  return {
    set(mode) {
      for (const segment of segments) {
        showIf(segment.active, segment.mode === mode);
        paint(segment.caption, segment.mode === mode ? COLOR.title : COLOR.sub);
      }
    },
  };
}

interface Footer {
  name: WowFontString;
  count: WowFontString;
  bar: Bar;
  zone: Button;
  grey: Checkbox;
  elite: Checkbox;
}

type Filter = "grey" | "elite";

function createFooter(
  parent: WowFrame, drag: (handle: WowFrame) => void, openPicker: () => void, toggle: (key: Filter) => void, showTotals: (owner: WowFrame) => void,
): Footer {
  const frame = CreateFrame("Frame", "MinMaxQuestCompletionFooter", parent);
  spanWindow(frame, FOOTER_MARGIN, FOOTER_HEIGHT);
  frame.SetPoint("BOTTOMLEFT", parent, "BOTTOMLEFT", FOOTER_INSET, FOOTER_INSET);
  drag(frame);
  surface(frame, "footer");
  const zone = button(frame, "MinMaxQuestCompletionZone", "", openPicker);
  zone.setPrimary(true);
  zone.frame.SetPoint("TOPLEFT", frame, "TOPLEFT", GAP, -5);
  for (const owner of [frame, zone.frame]) {
    owner.SetScript("OnEnter", () => guard(UI_FEATURE, () => showTotals(frame)));
    owner.SetScript("OnLeave", () => guard(UI_FEATURE, () => GameTooltip.Hide()));
  }
  const name = text(frame, SIZE.small, COLOR.text);
  name.SetPoint("TOPLEFT", frame, "TOPLEFT", GAP, -8);
  const elite = checkbox(frame, "MinMaxQuestFilterElite", t("filterElite"), () => toggle("elite"));
  elite.frame.SetPoint("TOPRIGHT", frame, "TOPRIGHT", -GAP, -6);
  const grey = checkbox(frame, "MinMaxQuestFilterGrey", t("filterGrey"), () => toggle("grey"));
  grey.frame.SetPoint("RIGHT", elite.frame, "LEFT", -GAP, 0);
  const count = text(frame, SIZE.small, COLOR.sub);
  const progress = bar(frame, 0, GAP, -24);
  onWindowSize((width) => progress.place(width - FOOTER_BAR_MARGIN, GAP));
  return { name, count, bar: progress, zone, grey, elite };
}

export function createCompletionTab(deps: CompletionDeps): TabView {
  const { db, engine, repo } = deps;
  let root: WowFrame | null = null;
  let ui: ReturnType<typeof build> | null = null;
  let data: CompletionLine[] = [];
  let index: ZoneIndex | null = null;
  let totals = new Map<number, ZoneProgress>();
  let totalsKey = "";
  let notified = false;
  let shownView = "";

  const loadTotals = (): void => {
    const snap = engine.snapshot();
    if (snap == null) return;
    const quests = deps.quests();
    const { completed, raceMask, classMask } = snap.state;
    const key = `${completed.size}:${raceMask}:${classMask}:${quests.length}`;
    if (key === totalsKey) return;
    totalsKey = key;
    totals = zoneTotals(quests, completed, snap.state);
    if (index == null) index = deps.zones();
  };

  const currentZone = (): number | null => (index == null ? null : playerZone(index));

  // A forced refresh that changes the list already redraws through onChange.
  const applyOptions = (): void => {
    notified = false;
    engine.refreshTargets(true);
    if (!notified) draw();
  };

  const selectMode = (mode: Mode, askZone: () => void): void => {
    db.completion.mode = mode;
    focusZone(db.completion, currentZone());
    applyOptions();
    if (mode === "zone" && db.completion.zoneAreaId == null) askZone();
  };

  const onSkip = (): void => skipCurrent(engine, repo, draw);

  const showTotals = (owner: WowFrame): void => {
    const zoneId = headerZone(db.completion.mode, db.completion.zoneAreaId, currentZone());
    const zone = (zoneId == null ? null : totals.get(zoneId)) ?? EMPTY;
    const sums = footerTexts(totals, zoneId, index);
    // Below the footer: the zone picker opens above it.
    GameTooltip.SetOwner(owner, "ANCHOR_BOTTOM");
    GameTooltip.SetText(zoneLabel(index, zoneId));
    for (const line of [`${progressText(zone)} · ${percentText(zone)}`, sums.continent, sums.total]) if (line !== "") GameTooltip.AddLine(line, 1, 1, 1);
    GameTooltip.Show();
  };

  const createLine = (list: ScrollList, slot: number): Line => {
    const row = createListRow(list, `MinMaxQuestCompletionLine${slot + 1}`, slot);
    const { frame } = row;
    const header = createSectionHeader(frame, MARGIN);
    header.frame.SetPoint("LEFT", frame, "LEFT", PAD, HEADER_DROP);
    const icon = createKindIcon(frame);
    icon.frame.SetPoint("LEFT", frame, "LEFT", PAD, 0);
    const time = text(frame, SIZE.body, COLOR.text, "RIGHT");
    time.SetPoint("RIGHT", frame, "RIGHT", -PAD, 0);
    time.SetWidth(TIME_WIDTH);
    const level = text(frame, SIZE.small, COLOR.sub, "RIGHT");
    level.SetPoint("RIGHT", time, "LEFT", -4, 0);
    level.SetWidth(LEVEL_WIDTH);
    const name = text(frame, SIZE.body, COLOR.rowText);
    name.SetPoint("LEFT", frame, "LEFT", NAME_X, 0);
    name.SetPoint("RIGHT", level, "LEFT", -4, 0);
    const line: Line = { row, questId: null, header, icon, level, name, time };
    onRowClick(
      frame,
      () => {
        if (line.questId == null) return;
        togglePin(engine, db, line.questId);
        draw();
      },
      () => (line.questId == null ? null : openInLog(engine, repo, line.questId)),
    );
    return line;
  };

  const build = (parent: WowFrame, drag: (handle: WowFrame) => void) => {
    const picker = createZonePicker(parent);
    const card = createCard(parent, onSkip, () => {
      engine.pin(null);
      draw();
    });
    const openPicker = (): void => {
      if (index == null) return;
      picker.toggle(footer.zone.frame, zoneEntries(totals, index, currentZone()), (areaId) => {
        db.completion.zoneAreaId = areaId;
        db.completion.mode = "zone";
        applyOptions();
      });
    };
    const modes = createModePicker(parent, (mode) => {
      picker.hide();
      selectMode(mode, openPicker);
    });
    const list = createScrollList(parent, "MinMaxQuestCompletionList", LIST_Y, LIST_BOTTOM, createLine, (line, index) => paintLine(line, data[index] ?? null));
    const footer = createFooter(
      parent,
      drag,
      openPicker,
      (key) => {
        if (key === "grey") db.completion.showTrivial = !db.completion.showTrivial;
        else db.routeElites = !db.routeElites;
        applyOptions();
        deps.filtersChanged();
      },
      showTotals,
    );
    return { card, modes, list, footer };
  };

  const drawCard = (card: Card): void => {
    const current = engine.current();
    const step = stepView(current, engine.hopKind(), (id) => repo.get(id), repo, engine.snapshot()?.log ?? null);
    card.icon.set(step.icon);
    card.title.SetText(step.title);
    card.detail.SetText(step.detail);
    card.time.SetText(step.time);
    card.bar.setShown(step.progress != null);
    if (step.progress != null) card.bar.setFraction(step.progress.have / step.progress.need);
    showIf(card.skip.frame, current != null);
    showIf(card.pinned.frame, db.pinnedQuestId != null);
  };

  const drawFooter = (footer: Footer): void => {
    const { mode, zoneAreaId, showTrivial } = db.completion;
    const inLog = mode === "log";
    const inZone = mode === "zone";
    const zoneId = headerZone(mode, zoneAreaId, currentZone());
    const label = inLog ? modeText("log") : zoneLabel(index, zoneId);
    const zone = (zoneId == null ? null : totals.get(zoneId)) ?? EMPTY;
    const logSize = engine.snapshot()?.state.inLog.size ?? 0;
    const logMax = inLog ? questLogMax() : null;
    const total = inLog ? logMax : zone.total;
    footer.count.SetText(inLog ? logCountText(logSize, logMax) : countText(zone));
    const filters = inLog ? 0 : footer.grey.frame.GetWidth() + footer.elite.frame.GetWidth() + 2 * GAP;
    const room = windowWidth() - FOOTER_MARGIN - 2 * GAP - COUNT_GAP - footer.count.GetStringWidth() - filters;
    if (inZone) footer.zone.setText(`${GLYPH.dropdown} ${label}`, room);
    else fit(footer.name, label, room);
    showIf(footer.zone.frame, inZone);
    showIf(footer.name, !inZone);
    footer.count.ClearAllPoints();
    footer.count.SetPoint("LEFT", inZone ? footer.zone.frame : footer.name, "RIGHT", COUNT_GAP, 0);
    footer.bar.setShown(total != null);
    if (total != null) footer.bar.setFraction(total > 0 ? (inLog ? logSize : zone.done) / total : 0);
    showIf(footer.grey.frame, !inLog);
    showIf(footer.elite.frame, !inLog);
    footer.grey.set(showTrivial);
    footer.elite.set(db.routeElites);
  };

  const draw = (): void => {
    const w = ui;
    if (w == null) return;
    loadTotals();
    drawCard(w.card);
    w.modes.set(db.completion.mode);
    const view = `${db.completion.mode}:${db.completion.zoneAreaId ?? ""}`;
    if (view !== shownView) w.list.toTop();
    shownView = view;
    data = completionLines(engine.targets(), engine.current(), (id) => repo.get(id));
    w.list.show(data.length, headerLines(data, (line) => line.kind === "section"));
    drawFooter(w.footer);
  };

  const refresh = (): void => {
    if (root != null && root.IsVisible()) draw();
  };
  engine.onChange(() => {
    notified = true;
    guard(UI_FEATURE, refresh);
  });
  onTextScale(refresh);
  // The zone name is cut to the room left in the footer.
  onWindowSize(() => {
    if (ui != null && root != null && root.IsVisible()) drawFooter(ui.footer);
  });

  return {
    render(parent, drag) {
      root = parent;
      ui = build(parent, drag);
    },
    refresh: () => refresh(),
  };
}
