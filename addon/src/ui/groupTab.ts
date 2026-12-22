import { t } from "../core/l10n";
import { guard } from "../core/report";
import type { CharDb } from "../core/storage";
import { GROUP_FINDER } from "../data/generated/groupFinder";
import type { QuestRepository } from "../data/questRepository";
import type { Engine } from "../game/engine";
import { clientQuestTitle, questObjectives } from "../game/playerState";
import { openInLog, togglePin } from "./completionTab";
import { createGroupFinderButton, questTagged, writeMessage, type GroupFinderButton } from "./groupFinderButton";
import { groupLines, type GroupLine, type GroupSection } from "./groupModel";
import { createListRow, createScrollList, HEADER_DROP, headerLines, ROW, ROW_WIDTH, type ListRow, type ScrollList } from "./scrollList";
import {
  button, COLOR, createSectionHeader, GLYPH, onRowClick, paint, PAD, SIZE, text, UI_FEATURE, WINDOW_HEIGHT,
  type Button, type SectionHeader,
} from "./theme";
import { CONTENT_TOP, type TabView } from "./window";

export interface GroupDeps {
  db: CharDb;
  engine: Engine;
  repo: QuestRepository;
  areaName(areaId: number): string | null;
  // Areas of the dungeon the player is in, null outside one.
  here(): Set<number> | null;
}

const LIST_HEIGHT = WINDOW_HEIGHT - CONTENT_TOP - 6;
const INNER = ROW_WIDTH - 2 * PAD;
const QUEST_INDENT = 14;
const OBJECTIVE_INDENT = 2 * QUEST_INDENT;
const FIND_ROOM = 44;

interface Row {
  row: ListRow;
  left: WowFontString;
  header: SectionHeader;
  find: Button;
  map: Button;
  line: GroupLine | null;
}

// OpenMap shows the dungeon map when the world map opens inside one (its dungeonInside option).
function openDungeonMap(): void {
  if (InCombatLockdown()) {
    print(`MinMaxQuest: ${t("dungeonMapCombat")}`);
    return;
  }
  if (WorldMapFrame?.IsShown() !== true) ToggleWorldMap?.();
}

export function createGroupTab(deps: GroupDeps): TabView {
  const { db, engine, repo } = deps;
  let content: WowFrame | null = null;
  let list: ScrollList | null = null;
  let empty: WowFontString | null = null;
  let finder: GroupFinderButton | null = null;
  const rows: Row[] = [];
  let lines: GroupLine[] = [];
  const open = new Set<GroupSection>(["dungeons", "elites"]);

  // Inside a dungeon its map replaces the group finder.
  const searchOf = (line: GroupLine | null) =>
    line == null || line.kind === "section" || line.kind === "objective" || (line.kind === "dungeon" && line.here) ? null : line.search;
  const hasMap = (line: GroupLine | null): boolean => line?.kind === "dungeon" && line.here && OpenMapAPI != null;

  const bind = (row: Row, line: GroupLine | null): void => {
    row.line = line;
    if (line == null) {
      row.row.frame.Hide();
      return;
    }
    const { frame } = row.row;
    frame.Show();
    row.row.setHover(line.kind === "section" || line.kind === "quest");
    row.row.setActive(line.kind === "quest" && line.quest.questId === db.pinnedQuestId);
    row.header.frame.Hide();
    row.left.Hide();
    if (searchOf(line) == null) row.find.frame.Hide();
    else row.find.frame.Show();
    if (hasMap(line)) row.map.frame.Show();
    else row.map.frame.Hide();
    if (line.kind === "section") {
      row.header.set(line.label, `${line.count} ${line.open ? GLYPH.dropdown : GLYPH.current}`);
      row.header.frame.Show();
      return;
    }
    row.left.Show();
    row.left.ClearAllPoints();
    if (line.kind === "dungeon") {
      row.left.SetPoint("LEFT", frame, "LEFT", PAD, 0);
      row.left.SetWidth(INNER - FIND_ROOM);
      row.left.SetText(line.name);
      paint(row.left, COLOR.title);
      return;
    }
    if (line.kind === "objective") {
      row.left.SetPoint("LEFT", frame, "LEFT", PAD + OBJECTIVE_INDENT, 0);
      row.left.SetWidth(INNER - OBJECTIVE_INDENT);
      row.left.SetText(line.objective.text);
      paint(row.left, line.objective.done ? COLOR.done : COLOR.sub);
      return;
    }
    const indent = line.search == null ? QUEST_INDENT : 0;
    row.left.SetPoint("LEFT", frame, "LEFT", PAD + indent, 0);
    row.left.SetWidth(INNER - indent - FIND_ROOM);
    row.left.SetText((line.quest.complete ? GLYPH.check : "") + line.quest.name);
    const pinned = line.quest.questId === db.pinnedQuestId;
    paint(row.left, pinned ? COLOR.accent : line.quest.complete ? COLOR.done : COLOR.rowText);
  };

  const draw = (): void => {
    const snap = engine.snapshot();
    if (list == null || snap == null) return;
    lines = groupLines(GROUP_FINDER, {
      inLog: snap.state.inLog,
      complete: (id) => snap.log.get(id)?.complete === true,
      getQuest: (id) => repo.get(id),
      tagged: (id) => questTagged(id),
      questTitle: (id) => clientQuestTitle(id),
      zoneName: (areaId) => deps.areaName(areaId),
      open,
      here: deps.here(),
      objectives: (id) => questObjectives(id),
    });
    list.show(lines.length, headerLines(lines, (line) => line.kind === "section"));
    const total = lines.reduce((n, line) => n + (line.kind === "section" ? line.count : 0), 0);
    if (empty != null) {
      if (total === 0) empty.Show();
      else empty.Hide();
    }
  };

  // The quest whose log it opened, if any.
  const clickRow = (row: Row, right: boolean): number | null => {
    const line = row.line;
    if (line == null || line.kind === "dungeon" || line.kind === "objective") return null;
    if (line.kind === "section") {
      if (open.has(line.section)) open.delete(line.section);
      else open.add(line.section);
      draw();
      return null;
    }
    if (right) return openInLog(engine, repo, line.quest.questId);
    togglePin(engine, db, line.quest.questId);
    draw();
    return null;
  };

  const hoverFind = (row: Row): void => {
    const search = searchOf(row.line);
    if (search == null) return;
    if (finder == null && !InCombatLockdown()) finder = createGroupFinderButton();
    if (finder != null && finder.attach(row.find.frame, search)) return;
    GameTooltip.SetOwner(row.find.frame, "ANCHOR_RIGHT");
    GameTooltip.SetText(t("groupCombat"));
    GameTooltip.Show();
  };

  const createRow = (parent: ScrollList, slot: number): Row => {
    const name = `MinMaxQuestGroupRow${slot + 1}`;
    const listRow = createListRow(parent, name, slot);
    const { frame } = listRow;
    const left = text(frame, SIZE.body, COLOR.text);
    const header = createSectionHeader(frame, INNER);
    header.frame.SetPoint("LEFT", frame, "LEFT", PAD, HEADER_DROP);
    // Reached only when the secure button is not laid over it, i.e. in combat: the chat message still works.
    const find = button(frame, `${name}Find`, t("groupFind"), () => {
      const search = searchOf(row.line);
      if (search != null) writeMessage(search.message);
    });
    find.frame.SetPoint("RIGHT", frame, "RIGHT", -PAD, 0);
    find.frame.SetFrameLevel(frame.GetFrameLevel() + 2);
    find.frame.SetScript("OnEnter", () => guard(UI_FEATURE, () => hoverFind(row)));
    find.frame.SetScript("OnLeave", () => guard(UI_FEATURE, () => GameTooltip.Hide()));
    const map = button(frame, `${name}Map`, t("dungeonMap"), () => openDungeonMap());
    map.frame.SetPoint("RIGHT", frame, "RIGHT", -PAD, 0);
    map.frame.SetFrameLevel(frame.GetFrameLevel() + 2);
    map.frame.SetScript("OnEnter", () =>
      guard(UI_FEATURE, () => {
        GameTooltip.SetOwner(map.frame, "ANCHOR_RIGHT");
        GameTooltip.SetText(t("dungeonMapTip"));
        GameTooltip.Show();
      }),
    );
    map.frame.SetScript("OnLeave", () => guard(UI_FEATURE, () => GameTooltip.Hide()));
    const row: Row = { row: listRow, left, header, find, map, line: null };
    onRowClick(frame, () => {
      clickRow(row, false);
    }, () => clickRow(row, true));
    return row;
  };

  const refresh = (): void => {
    if (content != null && content.IsVisible()) draw();
  };
  engine.onChange(() => guard(UI_FEATURE, refresh));

  return {
    render(parent) {
      content = parent;
      const created = createScrollList(parent, "MinMaxQuestGroupList", 0, LIST_HEIGHT, (slot, line) => bind(rows[slot], lines[line] ?? null));
      for (let i = 0; i < created.slots; i++) rows.push(createRow(created, i));
      empty = text(parent, SIZE.body, COLOR.sub);
      empty.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, -3 * ROW);
      empty.SetWidth(INNER);
      empty.SetWordWrap(true);
      empty.SetText(t("groupEmpty"));
      empty.Hide();
      list = created;
    },
    refresh: () => refresh(),
  };
}
