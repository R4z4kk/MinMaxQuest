import { walkChain } from "../access/chains";
import { playerPosition, type ArrowApi } from "../arrow/arrowFrame";
import { formatDuration } from "../core/geometry";
import { t } from "../core/l10n";
import { guard } from "../core/report";
import type { QuestRepository } from "../data/questRepository";
import type { Target } from "../targets/completion";
import { preciseFallbacks } from "../travel/regionWalk";
import { setBuildOverride } from "./buildOverride";
import { describeTarget, targetQuest, type Engine } from "./engine";

const LISTED_TARGETS = 5;
const NORTH_TEST_YARDS = 100;

export interface CommandGame {
  engine: Engine;
  repo: QuestRepository;
}

export interface CommandContext {
  repository(): QuestRepository | null;
  arrow(): ArrowApi;
  game(): CommandGame | null;
  toggleWindow(): void;
  // Load cost of the precise data, null until it is loaded.
  precise(): { ms: number; kb: number } | null;
}

export interface Commands {
  handle(message: string): void;
  targetChanged(current: Target | null): void;
}

function say(message: string): void {
  print(`MinMaxQuest: ${message}`);
}

function questName(repo: QuestRepository, id: number): string {
  return `[${id}] ${repo.get(id)?.name ?? "?"}`;
}

export function createCommands(ctx: CommandContext): Commands {
  let pendingSkip: number | null = null;

  const arrowCommand = (command: string): void => {
    if (command !== "move" && command !== "lock" && command !== "test") {
      say(t("arrowUsage"));
      return;
    }
    const api = ctx.arrow();
    if (command !== "test") {
      api.setLocked(command === "lock");
      return;
    }
    const pos = playerPosition();
    if (pos == null) {
      say(t("positionUnavailable"));
      return;
    }
    api.setTarget({ pos: { continent: pos.continent, x: pos.x + NORTH_TEST_YARDS, y: pos.y }, label: "Test", restYards: 0 });
  };

  const questCommand = (arg: string): void => {
    const repo = ctx.repository();
    if (repo == null) return;
    const id = Number(arg);
    const quest = Number.isFinite(id) ? repo.get(id) : null;
    if (quest == null) say(t("questNotFound"));
    else {
      say(
        t("questInfo")
          .replace("{id}", String(quest.id))
          .replace("{name}", quest.name)
          .replace("{level}", String(quest.level))
          .replace("{n}", String(quest.objectives.length)),
      );
    }
    const error = repo.lastError();
    if (error != null) say(t("repositoryLastError").replace("{error}", error));
  };

  const chainCommand = (arg: string): void => {
    const repo = ctx.repository();
    if (repo == null) return;
    const id = Number(arg);
    const steps = Number.isFinite(id) ? walkChain([id], (questId) => repo.get(questId)) : [];
    if (steps.length === 0) {
      say(t("questNotFound"));
      return;
    }
    say(steps.map((step) => questName(repo, step)).join(" > "));
  };

  const targetsCommand = (game: CommandGame): void => {
    const list = game.engine.targets();
    if (list.length === 0) {
      say(t("noTarget"));
      return;
    }
    for (const target of list.slice(0, LISTED_TARGETS)) {
      const quest = targetQuest(target, (id) => game.repo.get(id));
      const tag = target.questId == null ? `#${target.route?.index ?? ""}` : String(target.questId);
      say(`[${tag}] ${describeTarget(target, quest)} · ${formatDuration(target.seconds)}`);
    }
  };

  const skipCommand = (game: CommandGame, confirm: boolean): void => {
    const current = game.engine.current();
    if (!confirm && current != null && current.questId == null && current.route != null) {
      pendingSkip = null;
      game.engine.skipStep(current.route.index);
      say(`${t("skipped")}: ${describeTarget(current, null)}`);
      return;
    }
    const id = confirm && pendingSkip != null ? pendingSkip : current?.questId;
    if (id == null) {
      say(t("noTarget"));
      return;
    }
    const result = game.engine.skip(id, confirm && pendingSkip === id);
    if (result.needsConfirm) {
      pendingSkip = id;
      const xp =
        result.lost == null ? t("lostXpUnknown") : t("lostXp").replace("{xp}", String(Math.round(result.lost.xp)));
      say(
        t("skipConfirm")
          .replace("{n}", String(result.followUps.length))
          .replace("{xp}", xp)
          .replace("{quest}", questName(game.repo, id)),
      );
      return;
    }
    pendingSkip = null;
    say(`${t("skipped")}: ${questName(game.repo, id)}`);
  };

  const skippedCommand = (game: CommandGame): void => {
    const ids = game.engine.skipped();
    if (ids.length === 0) say(t("noSkipped"));
    else say(t("skippedList").replace("{list}", ids.map((id) => questName(game.repo, id)).join(", ")));
  };

  const unskipCommand = (game: CommandGame, arg: string): void => {
    if (arg === "all") {
      say(t("unskippedAll").replace("{n}", String(game.engine.unskipAll())));
      return;
    }
    const id = arg === "" ? NaN : Number(arg);
    if (!Number.isFinite(id)) {
      say(t("unskipUsage"));
      return;
    }
    if (game.engine.unskip(id)) say(`${t("unskipped")}: ${questName(game.repo, id)}`);
    else say(t("notSkipped").replace("{quest}", questName(game.repo, id)));
  };

  const pinCommand = (game: CommandGame, arg: string | null): void => {
    if (arg == null) {
      game.engine.pin(null);
      say(t("unpinned"));
      return;
    }
    const id = Number(arg);
    if (!Number.isFinite(id) || game.repo.get(id) == null) {
      say(t("questNotFound"));
      return;
    }
    game.engine.pin(id);
    say(`${t("pinned")}: ${questName(game.repo, id)}`);
  };

  const profileCommand = (game: CommandGame): void => {
    const { first, last } = game.engine.profile();
    if (first == null || last == null) say(t("profileNone"));
    else say(t("profile").replace("{last}", last.toFixed(1)).replace("{first}", first.toFixed(1)));
    const precise = ctx.precise();
    if (precise == null) return;
    say(
      t("profilePrecise")
        .replace("{ms}", precise.ms.toFixed(1))
        .replace("{kb}", String(Math.round(precise.kb)))
        .replace("{fallbacks}", String(preciseFallbacks())),
    );
  };

  const withGame = (run: (game: CommandGame) => void): void => {
    guard("engine", () => {
      const game = ctx.game();
      if (game != null) run(game);
    });
  };

  return {
    handle(message) {
      const text = message.trim();
      const space = text.indexOf(" ");
      const command = space < 0 ? text : text.slice(0, space);
      const arg = space < 0 ? "" : text.slice(space + 1).trim();
      if (command === "") ctx.toggleWindow();
      else if (command === "arrow") guard("arrow", () => arrowCommand(arg));
      else if (command === "q") guard("repository", () => questCommand(arg));
      else if (command === "chain") guard("repository", () => chainCommand(arg));
      else if (command === "targets") withGame(targetsCommand);
      else if (command === "skip") withGame((game) => skipCommand(game, arg === "confirm"));
      else if (command === "skipped") withGame(skippedCommand);
      else if (command === "unskip") withGame((game) => unskipCommand(game, arg));
      else if (command === "pin") withGame((game) => pinCommand(game, arg === "" ? null : arg));
      else if (command === "unpin") withGame((game) => pinCommand(game, null));
      else if (command === "debug" && arg === "prof") withGame(profileCommand);
      else if (command === "debug" && arg.startsWith("build ")) {
        const build = arg.slice(6).trim();
        setBuildOverride(build);
        say(`${t("buildOverride")}: ${build}`);
      } else say(t("help"));
    },
    targetChanged(current) {
      if (pendingSkip != null && current?.questId !== pendingSkip) pendingSkip = null;
    },
  };
}
