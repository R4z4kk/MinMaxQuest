// Questie's Forever path: QuestMapFrame_OpenToQuestDetails taints the world map, and opening it from addon code in controller mode crashes the client.
import { t } from "../core/l10n";

function say(message: string): void {
  print(`MinMaxQuest: ${message}`);
}

function questMap(questId: number): number | null {
  const fromQuest = GetQuestUiMapID == null ? null : GetQuestUiMapID(questId);
  const uiMapId = fromQuest != null && fromQuest !== 0 ? fromQuest : C_Map.GetBestMapForUnit("player");
  return uiMapId != null && uiMapId !== 0 ? uiMapId : null;
}

// True once the quest is selected and its map asked to open.
export function openQuestLog(questId: number, inLog: boolean, label: string): boolean {
  if (!inLog) {
    say(t("notInLog").replace("{quest}", label));
    return false;
  }
  const gamepad = InputUtil?.IsGamepadUIEnabled;
  if (gamepad != null && gamepad()) {
    say(t("logGamepad"));
    return false;
  }
  if (InCombatLockdown()) {
    say(t("logInCombat"));
    return false;
  }
  const select = C_QuestLog.SetSelectedQuest;
  const open = C_Map.OpenWorldMap;
  const uiMapId = questMap(questId);
  if (select == null || open == null || uiMapId == null) {
    say(t("logUnavailable"));
    return false;
  }
  select(questId);
  open(uiMapId);
  return true;
}
