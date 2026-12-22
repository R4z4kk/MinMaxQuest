import { entriesFor } from "../access/chains";
import { t } from "../core/l10n";
import { guard } from "../core/report";
import { FEATURES, type CharDb } from "../core/storage";
import type { AccessGroup } from "../data/generated/access";
import type { QuestRepository } from "../data/questRepository";
import type { Engine } from "../game/engine";
import { clientFactionName, clientItemName, clientQuestTitle, itemCount, repEarned } from "../game/playerState";
import { accessLines, accessView, trackedGroups, trackedText, type AccessLine, type ChainView } from "./accessModel";
import { createListRow, createScrollList, HEADER_DROP, headerLines, ROW_WIDTH, type ListRow, type ScrollList } from "./scrollList";
import {
  bar, checkbox, COLOR, createKindIcon, createSectionHeader, fill, GLYPH, onClick, paint, PAD, SIZE, text, UI_FEATURE, WINDOW_HEIGHT,
  type Bar, type Checkbox, type KindIcon, type SectionHeader,
} from "./theme";
import { togglePin } from "./completionTab";
import { CONTENT_TOP, type TabView } from "./window";

export interface AccessDeps {
  db: CharDb;
  engine: Engine;
  repo: QuestRepository;
  areaName(areaId: number): string | null;
}

// The footer line is quest mode only.
const FOOTER = 28;
const BOTTOM_PAD = 6;
const INNER = ROW_WIDTH - 2 * PAD;
const STEP_INDENT = 22;
const ICON_ROOM = 22;
const BAR_WIDTH = 60;
const RIGHT_ROOM = BAR_WIDTH + 6;
const BAR_Y = -8;

interface Row {
  row: ListRow;
  left: WowFontString;
  right: WowFontString;
  header: SectionHeader;
  icon: KindIcon;
  strike: WowTexture;
  bar: Bar;
  track: Checkbox;
  line: AccessLine | null;
}

export function createAccessTab(deps: AccessDeps): TabView {
  const { db, engine, repo } = deps;
  let content: WowFrame | null = null;
  let list: ScrollList | null = null;
  const rows: Row[] = [];
  let lines: AccessLine[] = [];
  let views: ChainView[] = [];
  // Null until the first draw, which opens the groups holding a tracked entry.
  let openGroups: Set<AccessGroup> | null = null;
  let footerTracked: WowFontString | null = null;
  let footerMode: WowFontString | null = null;

  const toggleTracked = (id: string): void => {
    const at = db.trackedChains.indexOf(id);
    if (at < 0) db.trackedChains.push(id);
    else db.trackedChains.splice(at, 1);
    // The route rebuilds its chain insertions.
    engine.refreshTargets(true);
    draw();
  };

  // A pin change redraws through the engine listener.
  const focusEntry = (view: ChainView): boolean => {
    const left = db.expandedChain;
    const opening = left !== view.id;
    db.expandedChain = opening ? view.id : null;
    if (view.focusQuestId == null) {
      const stale = opening && left != null ? (views.find((other) => other.id === left)?.focusQuestId ?? null) : null;
      if (stale == null || db.pinnedQuestId !== stale) return false;
      engine.pin(null);
      return true;
    }
    if (opening) engine.pin(view.focusQuestId);
    else if (db.pinnedQuestId === view.focusQuestId) engine.pin(null);
    else return false;
    return true;
  };

  const clickRow = (row: Row): void => {
    const line = row.line;
    if (line == null) return;
    if (line.kind === "group" && openGroups != null) {
      if (openGroups.has(line.group)) openGroups.delete(line.group);
      else openGroups.add(line.group);
      draw();
    } else if (line.kind === "entry") {
      if (line.view.blockNote != null) return;
      if (!focusEntry(line.view)) draw();
    } else if (line.kind === "step" && line.step.questId != null) {
      togglePin(engine, db, line.step.questId);
      draw();
    }
  };

  const bind = (row: Row, line: AccessLine | null): void => {
    row.line = line;
    if (line == null) {
      row.row.frame.Hide();
      return;
    }
    const { frame } = row.row;
    frame.Show();
    row.strike.Hide();
    row.bar.setShown(false);
    row.track.frame.Hide();
    row.right.Hide();
    row.header.frame.Hide();
    row.icon.frame.Hide();
    row.left.Show();
    row.left.ClearAllPoints();
    const focusId = line.kind === "entry" ? line.view.focusQuestId : line.kind === "step" ? line.step.questId : null;
    const focused = focusId != null && focusId === db.pinnedQuestId;
    row.row.setActive(focused || (line.kind === "entry" && line.view.expanded));
    if (line.kind === "group") {
      row.left.Hide();
      row.header.set(line.label, `${line.count} ${line.open ? GLYPH.dropdown : GLYPH.current}`);
      row.header.frame.Show();
    } else if (line.kind === "entry") {
      const view = line.view;
      row.icon.set(line.icon);
      row.icon.frame.Show();
      row.left.SetPoint("LEFT", frame, "LEFT", PAD + ICON_ROOM, 0);
      row.left.SetWidth(INNER - ICON_ROOM - RIGHT_ROOM);
      row.left.SetText(view.name);
      paint(row.left, view.blockNote != null ? COLOR.sub : view.tracked || focused ? COLOR.accent : view.complete ? COLOR.done : COLOR.rowText);
      if (view.started) {
        row.bar.setShown(true);
        row.bar.setFraction(view.fraction);
      } else if (view.range != null) {
        row.right.SetText(view.range);
        row.right.Show();
      }
    } else if (line.kind === "step") {
      const { state } = line.step;
      row.left.SetPoint("LEFT", frame, "LEFT", PAD + STEP_INDENT, 0);
      row.left.SetWidth(INNER - STEP_INDENT);
      row.left.SetText((state === "current" ? GLYPH.current : "") + line.step.text);
      paint(row.left, state === "done" ? COLOR.done : state === "current" || focused ? COLOR.accent : COLOR.stepText);
      if (state === "done") {
        row.strike.SetWidth(Math.min(row.left.GetStringWidth(), INNER - STEP_INDENT));
        row.strike.Show();
      }
    } else {
      row.left.SetPoint("LEFT", frame, "LEFT", PAD, 0);
      row.left.SetWidth(INNER / 2);
      row.left.SetText(line.view.count);
      paint(row.left, COLOR.sub);
      row.track.set(line.view.tracked);
      if (FEATURES.questMode) row.track.frame.Show();
    }
  };

  const draw = (): void => {
    footerMode?.SetText(t("activeMode").replace("{mode}", t(db.activeMode === "quest" ? "tabQuest" : "tabCompletion")));
    const snap = engine.snapshot();
    if (list == null || snap == null) return;
    views = accessView(entriesFor(snap.faction), {
      level: snap.state.level,
      raceMask: snap.state.raceMask,
      completed: snap.state.completed,
      inLog: snap.state.inLog,
      itemCount: (id) => itemCount(id),
      repEarned: (id) => repEarned(id),
      getQuest: (id) => repo.get(id),
      questTitle: (id) => clientQuestTitle(id),
      itemName: (id) => clientItemName(id),
      factionName: (id) => clientFactionName(id),
      npcName: (id) => repo.npcName(id),
      objectName: (id) => repo.objectName(id),
      zoneName: (areaId) => deps.areaName(areaId),
      expanded: db.expandedChain,
      tracked: db.trackedChains,
      today: date("%Y-%m-%d"),
    });
    if (openGroups == null) openGroups = trackedGroups(views);
    lines = accessLines(views, openGroups);
    list.show(lines.length, headerLines(lines, (line) => line.kind === "group"));
    footerTracked?.SetText(trackedText(db.trackedChains.length));
  };

  const createRow = (parent: ScrollList, slot: number): Row => {
    const name = `MinMaxQuestAccessRow${slot + 1}`;
    const listRow = createListRow(parent, name, slot);
    const { frame } = listRow;
    const left = text(frame, SIZE.body, COLOR.text);
    const right = text(frame, SIZE.small, COLOR.sub, "RIGHT");
    right.SetPoint("RIGHT", frame, "RIGHT", -PAD, 0);
    const header = createSectionHeader(frame, INNER);
    header.frame.SetPoint("LEFT", frame, "LEFT", PAD, HEADER_DROP);
    const icon = createKindIcon(frame);
    icon.frame.SetPoint("LEFT", frame, "LEFT", PAD, 0);
    const strike = frame.CreateTexture(null, "OVERLAY");
    fill(strike, COLOR.done);
    strike.SetHeight(1);
    strike.SetPoint("LEFT", left, "LEFT", 0, 0);
    const row: Row = {
      row: listRow, left, right, header, icon, strike,
      bar: bar(frame, BAR_WIDTH, ROW_WIDTH - PAD - BAR_WIDTH, BAR_Y),
      track: checkbox(frame, `${name}Track`, t("trackInRoute"), () => {
        const line = row.line;
        if (line != null && line.kind === "track") toggleTracked(line.view.id);
      }),
      line: null,
    };
    row.track.frame.SetPoint("RIGHT", frame, "RIGHT", -PAD, 0);
    row.track.frame.SetFrameLevel(frame.GetFrameLevel() + 2);
    onClick(frame, () => clickRow(row));
    frame.SetScript("OnEnter", () => {
      guard(UI_FEATURE, () => {
        const line = row.line;
        if (line == null || line.kind !== "entry" || line.view.blockNote == null) return;
        GameTooltip.SetOwner(frame, "ANCHOR_RIGHT");
        GameTooltip.SetText(line.view.name);
        GameTooltip.AddLine(line.view.blockNote, 1, 1, 1, true);
        GameTooltip.Show();
      });
    });
    frame.SetScript("OnLeave", () => guard(UI_FEATURE, () => GameTooltip.Hide()));
    return row;
  };

  const refresh = (): void => {
    if (content != null && content.IsVisible()) draw();
  };
  engine.onChange(() => guard(UI_FEATURE, refresh));

  return {
    render(parent) {
      content = parent;
      const height = WINDOW_HEIGHT - CONTENT_TOP - (FEATURES.questMode ? FOOTER : BOTTOM_PAD);
      const created = createScrollList(parent, "MinMaxQuestAccessList", 0, height, (slot, line) => bind(rows[slot], lines[line] ?? null));
      for (let i = 0; i < created.slots; i++) rows.push(createRow(created, i));
      list = created;
      if (!FEATURES.questMode) return;
      footerMode = text(parent, SIZE.small, COLOR.sub);
      footerMode.SetPoint("BOTTOMLEFT", parent, "BOTTOMLEFT", PAD, 9);
      footerTracked = text(parent, SIZE.small, COLOR.accent, "RIGHT");
      footerTracked.SetPoint("BOTTOMRIGHT", parent, "BOTTOMRIGHT", -PAD, 9);
    },
    refresh: () => refresh(),
  };
}
