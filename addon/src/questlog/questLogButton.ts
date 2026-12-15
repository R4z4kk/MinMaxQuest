import { guard } from "../core/report";

// Forever: the quest details have to be shown by Blizzard's own code, or the world map stays tainted (see openQuestLog.ts).
// As Questie 12.20.0 Modules/Tracker/LinePool/TrackerQuestLogButton.lua: one secure button covers the hovered row out of
// combat. A right click opens the quest's map, then the button clicks the quest's title in the map's quest log (or its
// header in Blizzard's tracker), whose handler shows the details. Every other click goes to the row's own handler.

const NAME = "MinMaxQuestQuestLogButton";
const FEATURE = "questLog";
const CHECK_SEC = 0.1;
const AWAY = -100;

interface Covered {
  row: WowFrame;
  left: () => void;
  // The quest whose log it opened, if any.
  right: () => number | null;
}

let overlay: WowSecureButton | null = null;
let covered: Covered | null = null;

function trackerHeader(tracker: WowObjectiveTracker | null, questId: number): WowFrame | null {
  return tracker?.GetExistingBlock(questId)?.HeaderButton ?? null;
}

// A title does not show a hidden quest log panel (collapsed, or the map maximized); Blizzard's tracker header does.
export function detailsButton(questId: number): WowFrame | null {
  const panelShown = QuestMapFrame == null || QuestMapFrame.IsShown();
  const title = panelShown && QuestLogQuests_GetQuestButton != null ? QuestLogQuests_GetQuestButton(questId) : null;
  if (title != null) return title;
  // The header untracks the quest instead with this modifier.
  if (IsModifiedClick != null && IsModifiedClick("QUESTWATCHTOGGLE")) return null;
  return trackerHeader(QuestObjectiveTracker, questId) ?? trackerHeader(CampaignQuestObjectiveTracker, questId);
}

// A secure button can't be moved in combat.
function moveAway(): void {
  covered = null;
  if (overlay == null || InCombatLockdown()) return;
  overlay.ClearAllPoints();
  overlay.SetSize(1, 1);
  overlay.SetPoint("TOPLEFT", UIParent, "BOTTOMLEFT", AWAY, AWAY);
}

function preClick(button: WowSecureButton, mouse: string, down: boolean): void {
  button.SetAttribute("type", null);
  button.SetAttribute("clickbutton", null);
  const row = covered;
  if (down || row == null) return;
  if (mouse !== "RightButton") {
    row.left();
    return;
  }
  const questId = row.right();
  const details = questId == null ? null : detailsButton(questId);
  if (details == null) return;
  button.SetAttribute("type", "click");
  button.SetAttribute("clickbutton", details);
}

function create(): WowSecureButton {
  const button = CreateFrame("Button", NAME, UIParent, "SecureActionButtonTemplate");
  button.SetSize(1, 1);
  button.SetPoint("TOPLEFT", UIParent, "BOTTOMLEFT", AWAY, AWAY);
  button.EnableMouse(true);
  // As the item button: with ActionButtonUseKeyDown on, a secure button registered for up only never fires.
  button.RegisterForClicks("AnyUp", "AnyDown");
  button.SetAttribute("useOnKeyDown", false);
  // The row below keeps its hover.
  button.SetPropagateMouseMotion(true);
  button.SetScript("PreClick", (_, mouse, down) => {
    guard(FEATURE, () => preClick(button, mouse, down));
  });
  let since = 0;
  // A scrolled, hidden or left row would leave the button taking other frames' clicks.
  button.SetScript("OnUpdate", (_, elapsed) => {
    since += elapsed;
    if (since < CHECK_SEC) return;
    since = 0;
    const row = covered;
    if (row != null && (!row.row.IsVisible() || !button.IsMouseOver())) moveAway();
  });
  if (RegisterStateDriver != null) RegisterStateDriver(button, "visibility", "[combat] hide; show");
  button.RegisterEvent("PLAYER_REGEN_DISABLED");
  button.RegisterEvent("PLAYER_REGEN_ENABLED");
  button.SetScript("OnEvent", () => moveAway());
  return button;
}

export function coverRow(row: WowFrame, left: () => void, right: () => number | null): void {
  guard(FEATURE, () => {
    if (InCombatLockdown()) return;
    const button = overlay ?? create();
    overlay = button;
    covered = { row, left, right };
    button.ClearAllPoints();
    button.SetAllPoints(row);
    button.SetFrameStrata(row.GetFrameStrata());
    button.SetFrameLevel(row.GetFrameLevel() + 2);
  });
}
