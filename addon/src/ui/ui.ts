import type { ArrowApi } from "../arrow/arrowFrame";
import { t } from "../core/l10n";
import { guard } from "../core/report";
import { FEATURES, type AccountDb, type CharDb } from "../core/storage";
import type { QuestInfo, QuestRepository } from "../data/questRepository";
import type { Engine } from "../game/engine";
import type { RouteFollower } from "../route/follower";
import { createAccessTab } from "./accessTab";
import { createBanner, type Banner } from "./banner";
import { createCompletionTab } from "./completionTab";
import { createGroupTab } from "./groupTab";
import { wowMapDeps, type ZoneIndex } from "./maps";
import { createQuestTab } from "./questTab";
import { createSettingsPanel, type SettingsPanel } from "./settingsPanel";
import { setPanelOpacity, setPanelStyle } from "./skin";
import { COLOR, PAD, SIZE, setTextScale, setWindowSize, text, UI_FEATURE } from "./theme";
import { createWindow, type TabId, type TabView, type WindowApi } from "./window";

export interface UiGame {
  engine: Engine;
  repo: QuestRepository;
  follower: RouteFollower;
  quests(): QuestInfo[];
  zones(): ZoneIndex;
  refreshPins(): void;
}

export interface UiContext {
  db(): CharDb;
  account(): AccountDb;
  game(): UiGame | null;
  arrow(): ArrowApi;
  hideAll(): void;
  // Areas of the dungeon the player is in, null outside one.
  dungeonAreas(): Set<number> | null;
}

export interface Ui {
  isShown(): boolean;
  setShown(shown: boolean): void;
  // Redraws the Access tab if it is shown, e.g. once item names reach the client cache.
  refreshAccess(): void;
  refreshCompletion(): void;
  // Shows the Group tab on entering a dungeon, and redraws it there when the quest log changes.
  showGroup(): void;
  refreshGroup(): void;
}

function noticeTab(message: string): TabView {
  return {
    render(parent) {
      const line = text(parent, SIZE.body, COLOR.sub);
      line.SetPoint("TOPLEFT", parent, "TOPLEFT", PAD, -14);
      line.SetText(message);
    },
    refresh() {},
  };
}

function gameTabs(
  db: CharDb, game: UiGame, setTab: (tab: TabId) => void, dungeonAreas: () => Set<number> | null, filtersChanged: () => void,
): Record<TabId, TabView> {
  const { engine, repo } = game;
  const maps = wowMapDeps(repo);
  return {
    quest: createQuestTab({
      db,
      engine,
      repo,
      follower: game.follower,
      areaName: (areaId) => maps.areaName(areaId),
      refreshTargets: () => engine.refreshTargets(true),
      openCompletion: () => setTab("completion"),
    }),
    access: createAccessTab({ db, engine, repo, areaName: (areaId) => maps.areaName(areaId) }),
    completion: createCompletionTab({ db, engine, repo, quests: () => game.quests(), zones: () => game.zones(), filtersChanged: () => filtersChanged() }),
    group: createGroupTab({ db, engine, repo, areaName: (areaId) => maps.areaName(areaId), here: () => dungeonAreas() }),
  };
}

export function createUi(ctx: UiContext): Ui {
  let built: { window: WindowApi; banner: Banner; access: TabView; completion: TabView; group: TabView } | null = null;

  const build = (): { window: WindowApi; banner: Banner; access: TabView; completion: TabView; group: TabView } => {
    const db = ctx.db();
    const account = ctx.account();
    const game = ctx.game();
    setPanelStyle(account.style);
    setPanelOpacity(account.opacity / 100);
    setTextScale(account.fontSize / 100);
    setWindowSize(account.width, account.height);
    let window: WindowApi | null = null;
    let settings: SettingsPanel | null = null;
    const notice = noticeTab(t("questieMissing"));
    const tabs =
      game == null
        ? { quest: notice, access: notice, completion: notice, group: notice }
        : gameTabs(db, game, (tab) => window?.setTab(tab), () => ctx.dungeonAreas(), () => settings?.refresh());
    window = createWindow(
      db,
      account,
      tabs,
      () => ctx.hideAll(),
      () => {
        if (!FEATURES.questMode) return false;
        if (game == null) return true;
        const snap = game.engine.snapshot();
        return snap == null ? null : snap.state.level < snap.maxLevel;
      },
      () => settings?.toggle(),
    );
    const shown = window;
    settings = createSettingsPanel(shown.frame, {
      db,
      account,
      arrow: () => ctx.arrow(),
      refreshTargets() {
        game?.engine.refreshTargets(true);
        tabs.completion.refresh();
      },
      refreshPins: () => game?.refreshPins(),
      setScale: (percent) => shown.setScale(percent),
    });
    game?.engine.onChange(() => guard(UI_FEATURE, () => shown.syncQuestTab()));
    const banner = createBanner(window.frame, () => (game == null || !FEATURES.questMode ? null : game.follower.routesBuild()));
    return { window, banner, access: tabs.access, completion: tabs.completion, group: tabs.group };
  };

  return {
    isShown: () => built?.window.isShown() ?? false,
    setShown(shown) {
      guard(UI_FEATURE, () => {
        if (!shown && built == null) return;
        const ui = built ?? build();
        built = ui;
        ui.window.setShown(shown);
        if (shown) ui.banner.update();
      });
    },
    refreshAccess() {
      const ui = built;
      if (ui != null) guard(UI_FEATURE, () => ui.access.refresh());
    },
    refreshCompletion() {
      const ui = built;
      if (ui != null) guard(UI_FEATURE, () => ui.completion.refresh());
    },
    showGroup() {
      const ui = built;
      if (ui != null) guard(UI_FEATURE, () => ui.window.setTab("group"));
    },
    refreshGroup() {
      const ui = built;
      if (ui != null) guard(UI_FEATURE, () => ui.group.refresh());
    },
  };
}
