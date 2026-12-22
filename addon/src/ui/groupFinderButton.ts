import { t } from "../core/l10n";
import { guard, reportOnce } from "../core/report";
import type { GroupSearch } from "./groupModel";
import { surface } from "./skin";
import { UI_FEATURE } from "./theme";

export interface GroupFinderButton {
  // Lays the secure button over a row's button while the mouse is on it; false in combat.
  attach(anchor: WowFrame, search: GroupSearch): boolean;
}

const BUTTON_NAME = "MinMaxQuestGroupFinder";
const TAB_NAME = "MinMaxQuestGroupFinderBrowse";
// The Forever micro button first, then the Classic one.
const MICRO_BUTTONS = ["LFDMicroButton", "LFGMicroButton"];
// Not a secure action: the right button only writes the chat message in PostClick.
const MESSAGE_TYPE = "mmqmessage";

export function questTagged(questId: number): boolean {
  const read = C_QuestLog.GetQuestTagInfo;
  if (read == null) return false;
  const tag = read(questId);
  if (tag == null) return false;
  const group = Enum.QuestTag?.Group ?? null;
  return tag.isElite === true || (group != null && tag.tagID === group);
}

export function writeMessage(text: string): void {
  if (ChatFrame_OpenChat == null) throw new Error("no ChatFrame_OpenChat");
  ChatFrame_OpenChat(text);
}

function microButton(): string | null {
  for (const name of MICRO_BUTTONS) if (_G[name] != null) return name;
  return null;
}

// The group finder is a protected Blizzard panel: it opens through a secure /click, never from addon Lua.
export function createGroupFinderButton(): GroupFinderButton {
  const button = CreateFrame("Button", BUTTON_NAME, UIParent, "SecureActionButtonTemplate");
  button.SetFrameStrata("HIGH");
  button.RegisterForClicks("AnyUp", "AnyDown");
  button.SetAttribute("useOnKeyDown", false);
  button.SetAttribute("type", "macro");
  button.SetAttribute("type2", MESSAGE_TYPE);
  // It takes the mouse from the button under it.
  surface(button, "hover", { layer: "HIGHLIGHT" });
  button.Hide();
  const browseTab = CreateFrame("Button", TAB_NAME, UIParent, "SecureActionButtonTemplate");
  browseTab.SetAttribute("type", "click");

  let current: GroupSearch | null = null;
  let pending: GroupSearch | null = null;
  let browseHooked = false;

  const search = (wanted: GroupSearch): void => {
    const run = C_LFGList.Search;
    if (run == null) throw new Error("no C_LFGList.Search");
    run(wanted.category, 0, 0, null, false, null, wanted.activities);
  };

  const searchOrMessage = (wanted: GroupSearch): void => {
    try {
      search(wanted);
    } catch (error) {
      reportOnce("groupFinderSearch", t("groupSearchFailed").replace("{error}", String(error)));
      writeMessage(wanted.message);
    }
  };

  // Opened on another tab: the search runs when the player opens Browse, inside that click.
  const hookBrowse = (): void => {
    const browse = LFGBrowseFrame;
    if (browseHooked || browse == null) return;
    browseHooked = true;
    browse.HookScript("OnShow", () => {
      guard(UI_FEATURE, () => {
        const wanted = pending;
        pending = null;
        if (wanted != null) searchOrMessage(wanted);
      });
    });
  };

  const hide = (): void => {
    GameTooltip.Hide();
    if (!InCombatLockdown()) button.Hide();
  };

  button.SetScript("PreClick", (_, mouse) => {
    guard(UI_FEATURE, () => {
      if (InCombatLockdown() || mouse !== "LeftButton") return;
      const tab = LFGParentFrame?.BrowsingTab ?? null;
      browseTab.SetAttribute("clickbutton", tab);
      const micro = microButton();
      const open = LFGParentFrame?.IsShown() === true || micro == null ? "" : `/click ${micro}\n`;
      button.SetAttribute("macrotext", `${open}/click ${TAB_NAME}`);
    });
  });
  button.SetScript("PostClick", (_, mouse, down) => {
    guard(UI_FEATURE, () => {
      const wanted = current;
      if (down || wanted == null) return;
      if (mouse !== "LeftButton" || wanted.activities.length === 0) {
        writeMessage(wanted.message);
        return;
      }
      hookBrowse();
      if (LFGBrowseFrame?.IsVisible() === true) {
        searchOrMessage(wanted);
        return;
      }
      pending = wanted;
      print(`MinMaxQuest: ${t("groupBrowse")}`);
    });
  });
  button.SetScript("OnEnter", () => {
    guard(UI_FEATURE, () => {
      GameTooltip.SetOwner(button, "ANCHOR_RIGHT");
      GameTooltip.SetText(t("groupFind"));
      GameTooltip.AddLine(t("groupFindTip"), 1, 1, 1, true);
      GameTooltip.Show();
    });
  });
  button.SetScript("OnLeave", () => guard(UI_FEATURE, hide));

  const events = CreateFrame("Frame", null, UIParent);
  events.RegisterEvent("PLAYER_REGEN_DISABLED");
  events.SetScript("OnEvent", () => guard(UI_FEATURE, () => button.Hide()));

  return {
    attach(anchor, wanted) {
      if (InCombatLockdown()) return false;
      current = wanted;
      button.ClearAllPoints();
      button.SetAllPoints(anchor);
      button.Show();
      return true;
    },
  };
}
