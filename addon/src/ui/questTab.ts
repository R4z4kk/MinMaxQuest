import { formatDistance, formatDuration } from "../core/geometry";
import { currentLocale, t } from "../core/l10n";
import { guard } from "../core/report";
import type { CharDb } from "../core/storage";
import type { QuestRepository } from "../data/questRepository";
import type { Engine } from "../game/engine";
import type { RouteFollower, RouteView } from "../route/follower";
import { openInLog, skipStepOrQuest, togglePin } from "./completionTab";
import type { StepType } from "../route/format";
import {
  bar, button, checkbox, COLOR, createKindIcon, createSectionHeader, GLYPH, onClick, onRowClick, onWindowSize, paint, PAD, SIZE, spanWindow, text, UI_FEATURE,
  type Bar, type Button, type Checkbox, type IconKind, type KindIcon, type SectionHeader,
} from "./theme";
import { formatCount } from "./viewModel";
import type { TabView } from "./window";

export interface QuestDeps {
  db: CharDb;
  engine: Engine;
  repo: QuestRepository;
  follower: RouteFollower;
  areaName(areaId: number): string | null;
  refreshTargets(): void;
  openCompletion(): void;
}

const MARGIN = 2 * PAD;
const NEXT_SLOTS = 3;
const DUNGEON_COLUMNS = 2;
const ICON_ROOM = 22;
const SKIP_ROOM = 46;
const DISTANCE_ROOM = 50;
const LINE = 16;
const HEADER = 18;
const BODY_GAP = 4;
const BANNER_Y = -4;
const CURRENT_Y = -24;
const CURRENT_ROW_Y = -46;
const PROGRESS_Y = -64;
const PROGRESS_X = PAD + ICON_ROOM + 44;
const NEXT_Y = -82;
const NEXT_ROW_Y = -104;
const NEXT_PITCH = 18;
const DUNGEONS_Y = -162;
const DUNGEONS_BODY_Y = DUNGEONS_Y - HEADER - BODY_GAP;
const SECONDS_PER_HOUR = 3600;

const STEP_ICON: Record<StepType, IconKind> = {
  accept: "accept",
  turnin: "turnin",
  complete: "kill",
  grind: "kill",
  dungeon: "kill",
  fly: "fly",
  getFlightPath: "fly",
  hearth: "hearth",
  setHearth: "hearth",
};

export function stepIcon(type: StepType): IconKind {
  return STEP_ICON[type];
}

interface NextRow {
  hit: WowFrame;
  icon: KindIcon;
  text: WowFontString;
}

function remainingText(seconds: number): string {
  return seconds >= SECONDS_PER_HOUR ? `${formatCount(seconds / SECONDS_PER_HOUR)} h` : formatDuration(seconds);
}

export function createQuestTab(deps: QuestDeps): TabView {
  const { db, follower } = deps;
  let root: WowFrame | null = null;
  // Starts closed so the route stays in view.
  let dungeonsOpen = false;
  const dungeonBoxes = new Map<number, Checkbox>();
  const routeWidgets: WowRegion[] = [];
  let message: WowFontString | null = null;
  let openCompletion: Button | null = null;
  let banner: WowFontString | null = null;
  let resync: Button | null = null;
  let currentIcon: KindIcon | null = null;
  let currentText: WowFontString | null = null;
  let nextRows: NextRow[] = [];
  let nextHeader: SectionHeader | null = null;
  let footer: WowFontString | null = null;
  let progressText: WowFontString | null = null;
  let progressBar: Bar | null = null;
  let nextDistance: WowFontString | null = null;
  let viewed: RouteView | null = null;
  let dungeonsHeader: SectionHeader | null = null;

  const toggleDungeon = (areaId: number): void => {
    const at = db.dungeonReturns.indexOf(areaId);
    if (at < 0) db.dungeonReturns.push(areaId);
    else db.dungeonReturns.splice(at, 1);
    deps.refreshTargets();
    draw();
  };

  const setShown = (widget: WowRegion, on: boolean): void => {
    if (on) widget.Show();
    else widget.Hide();
  };

  const drawDungeons = (): void => {
    dungeonBoxes.forEach((box, areaId) => {
      box.set(db.dungeonReturns.includes(areaId));
      setShown(box.frame, dungeonsOpen);
    });
    dungeonsHeader?.set(t("dungeons"), `${dungeonBoxes.size} ${dungeonsOpen ? GLYPH.dropdown : GLYPH.current}`);
  };

  const drawRoute = (view: RouteView): void => {
    const level = deps.engine.snapshot()?.state.level ?? 0;
    const off = view.levelGap != null;
    banner?.SetText(off ? t("routeOff").replace("{level}", String(level)).replace("{expected}", String(level - (view.levelGap ?? 0))) : "");
    if (resync != null) setShown(resync.frame, off);
    viewed = view;
    currentIcon?.set(view.currentType == null ? "empty" : stepIcon(view.currentType));
    currentText?.SetText(view.currentText ?? "");
    const progress = view.currentProgress != null && view.currentProgress.need > 0 ? view.currentProgress : null;
    progressText?.SetText(progress == null ? "" : `${progress.have}/${progress.need}`);
    progressBar?.setShown(progress != null);
    progressBar?.setFraction(progress == null ? 0 : progress.have / progress.need);
    nextDistance?.SetText(view.nextDistance == null ? "" : formatDistance(view.nextDistance, currentLocale()));
    nextHeader?.set(t("sectionNext"), String(view.nextTexts.length));
    nextRows.forEach((row, i) => {
      const type = view.nextTypes[i];
      setShown(row.icon.frame, type != null);
      if (type != null) row.icon.set(stepIcon(type));
      row.text.SetText(view.nextTexts[i] ?? "");
      const questId = view.nextQuestIds[i] ?? 0;
      setShown(row.hit, type != null);
      paint(row.text, questId !== 0 && questId === db.pinnedQuestId ? COLOR.accent : COLOR.nextText);
    });
    footer?.SetText(
      t("routeFooter")
        .replace("{level}", String(level))
        .replace("{step}", formatCount((view.current ?? 0) + 1))
        .replace("{total}", formatCount(view.total))
        .replace("{left}", remainingText(view.remainingSeconds)),
    );
  };

  const draw = (): void => {
    const view = follower.view();
    const missing = follower.unavailable() != null;
    const finished = !missing && view != null && view.finished;
    const active = !missing && view != null && !view.finished;
    for (const widget of routeWidgets) setShown(widget, active);
    if (message != null) setShown(message, missing || finished);
    if (openCompletion != null) setShown(openCompletion.frame, missing || finished);
    if (missing || finished) message?.SetText(t(missing ? "routesMissing" : "routeFinished"));
    if (active && view != null) drawRoute(view);
    else {
      banner?.SetText("");
      progressBar?.setShown(false);
      if (resync != null) setShown(resync.frame, false);
    }
    drawDungeons();
  };

  const refresh = (): void => {
    if (root != null && root.IsVisible()) draw();
  };
  deps.engine.onChange(() => guard(UI_FEATURE, refresh));

  const renderDungeons = (parent: WowFrame): void => {
    const toggle = CreateFrame("Button", "MinMaxQuestSectionDungeons", parent);
    spanWindow(toggle, MARGIN, HEADER);
    toggle.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, DUNGEONS_Y);
    dungeonsHeader = createSectionHeader(toggle, MARGIN);
    dungeonsHeader.frame.SetPoint("TOPLEFT", toggle, "TOPLEFT", 0, 0);
    onClick(toggle, () => {
      dungeonsOpen = !dungeonsOpen;
      draw();
    });
    follower.returnDungeons().forEach((areaId, i) => {
      const box = checkbox(parent, `MinMaxQuestDungeon${areaId}`, deps.areaName(areaId) ?? `#${areaId}`, () => toggleDungeon(areaId));
      onWindowSize((width) => {
        const x = PAD + (i % DUNGEON_COLUMNS) * ((width - MARGIN) / DUNGEON_COLUMNS);
        box.frame.ClearAllPoints();
        box.frame.SetPoint("TOPLEFT", parent, "TOPLEFT", x, DUNGEONS_BODY_Y - Math.floor(i / DUNGEON_COLUMNS) * LINE);
      });
      dungeonBoxes.set(areaId, box);
    });
  };

  // Split from render: Lua 5.1 refuses a function with more than 60 upvalues.
  const renderRoute = (parent: WowFrame): void => {
    message = text(parent, SIZE.body, COLOR.sub);
    message.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, -30);
    spanWindow(message, MARGIN);
    message.SetWordWrap(true);
    openCompletion = button(parent, "MinMaxQuestOpenCompletion", t("openCompletion"), () => deps.openCompletion());
    openCompletion.setPrimary(true);
    openCompletion.frame.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, -66);

    banner = text(parent, SIZE.small, COLOR.accent);
    banner.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, BANNER_Y - 3);
    spanWindow(banner, MARGIN + 60);
    resync = button(parent, "MinMaxQuestResync", t("resync"), () => {
      follower.resync();
      deps.refreshTargets();
      draw();
    });
    resync.setPrimary(true);
    resync.frame.SetPoint("TOPRIGHT", parent, "TOPRIGHT", -PAD, BANNER_Y);

    const currentHeader = createSectionHeader(parent, MARGIN);
    currentHeader.frame.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, CURRENT_Y);
    currentHeader.set(t("currentStep"), "");
    currentIcon = createKindIcon(parent);
    currentIcon.frame.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, CURRENT_ROW_Y);
    currentText = text(parent, SIZE.body, COLOR.text);
    currentText.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD + ICON_ROOM, CURRENT_ROW_Y - 2);
    spanWindow(currentText, MARGIN + ICON_ROOM + SKIP_ROOM);
    const currentHit = CreateFrame("Button", "MinMaxQuestCurrentRow", parent);
    spanWindow(currentHit, MARGIN + SKIP_ROOM, LINE);
    currentHit.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, CURRENT_ROW_Y);
    onRowClick(
      currentHit,
      () => {
        if (db.pinnedQuestId == null) return;
        deps.engine.pin(null);
        draw();
      },
      () => {
        const questId = viewed?.currentQuestId ?? null;
        return questId == null ? null : openInLog(deps.engine, deps.repo, questId);
      },
    );
    const skip = button(parent, "MinMaxQuestRouteSkip", t("skip"), () => {
      const view = viewed;
      if (view != null) skipStepOrQuest(deps.engine, deps.repo, draw, view.currentQuestId, view.currentIndex);
    });
    skip.setPrimary(true);
    skip.frame.SetPoint("TOPRIGHT", parent, "TOPRIGHT", -PAD, CURRENT_ROW_Y);
    progressText = text(parent, SIZE.small, COLOR.accent);
    progressText.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD + ICON_ROOM, PROGRESS_Y);
    progressText.SetWidth(40);
    const progress = bar(parent, 0, PROGRESS_X, PROGRESS_Y - 4);
    onWindowSize((width) => progress.place(width - PROGRESS_X - PAD, PROGRESS_X));
    progressBar = progress;

    nextHeader = createSectionHeader(parent, MARGIN);
    nextHeader.frame.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, NEXT_Y);
    nextRows = [];
    for (let i = 0; i < NEXT_SLOTS; i++) {
      const y = NEXT_ROW_Y - i * NEXT_PITCH;
      const icon = createKindIcon(parent);
      icon.frame.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, y);
      const line = text(parent, SIZE.small, COLOR.nextText);
      line.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD + ICON_ROOM, y - 2);
      spanWindow(line, MARGIN + ICON_ROOM + DISTANCE_ROOM);
      const hit = CreateFrame("Button", `MinMaxQuestNextRow${i + 1}`, parent);
      spanWindow(hit, MARGIN, NEXT_PITCH);
      hit.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, y);
      // TSTL shares the loop variable between closures: keep this slot's own copy.
      const slot = i;
      onRowClick(
        hit,
        () => {
          const questId = viewed?.nextQuestIds[slot] ?? 0;
          if (questId === 0) return;
          togglePin(deps.engine, db, questId);
          draw();
        },
        () => {
          const questId = viewed?.nextQuestIds[slot] ?? 0;
          return questId === 0 ? null : openInLog(deps.engine, deps.repo, questId);
        },
      );
      nextRows.push({ hit, icon, text: line });
    }
    nextDistance = text(parent, SIZE.small, COLOR.sub, "RIGHT");
    nextDistance.SetPoint("TOPRIGHT", parent, "TOPRIGHT", -PAD, NEXT_ROW_Y - 2);
    nextDistance.SetWidth(DISTANCE_ROOM);
    footer = text(parent, SIZE.small, COLOR.sub);
    footer.SetPoint("BOTTOMLEFT", parent, "BOTTOMLEFT", PAD, 9);
    routeWidgets.push(
      currentHeader.frame, currentIcon.frame, currentText, currentHit, skip.frame, progressText, nextHeader.frame, nextDistance, footer,
      ...nextRows.flatMap((row) => [row.hit, row.icon.frame, row.text]),
    );
  };

  const view: TabView = {
    render(parent) {
      root = parent;
      renderRoute(parent);
      renderDungeons(parent);
    },
    refresh: () => refresh(),
  };
  return view;
}
