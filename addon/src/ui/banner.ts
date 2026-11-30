import { expiredConstants, expiredRecords, type Expirable } from "../core/constants";
import { TRAVEL } from "../data/generated/travel";
import { getBuildOverride } from "../game/buildOverride";
import { COLOR, panel, PAD, SIZE, text } from "./theme";
import { bannerText } from "./viewModel";

export interface Banner {
  update(): void;
}

function clientBuild(): string | null {
  const override = getBuildOverride();
  if (override != null) return override;
  const [version, build] = GetBuildInfo();
  return version == null || build == null ? null : `${version}.${build}`;
}

// Informational only: never blocks the window.
// preciseSource: the loaded precise data's source while precise pathing runs.
export function createBanner(window: WowFrame, routesBuild: () => string | null, preciseSource: () => Expirable | null): Banner {
  const frame = CreateFrame("Frame", null, window);
  frame.SetHeight(18);
  frame.SetPoint("BOTTOMLEFT", window, "TOPLEFT", 0, 2);
  frame.SetPoint("BOTTOMRIGHT", window, "TOPRIGHT", 0, 2);
  panel(frame);
  const message = text(frame, SIZE.small, COLOR.accent);
  message.SetPoint("LEFT", frame, "LEFT", PAD, 0);
  message.SetPoint("RIGHT", frame, "RIGHT", -PAD, 0);
  frame.Hide();
  return {
    update() {
      const today = date("%Y-%m-%d");
      const precise = preciseSource();
      const expired = expiredConstants(today).concat(precise == null ? [] : expiredRecords({ PRECISE: precise }, today));
      const value = bannerText(expired, clientBuild(), TRAVEL.source.build, routesBuild());
      if (value == null) {
        frame.Hide();
        return;
      }
      message.SetText(value);
      frame.Show();
    },
  };
}
