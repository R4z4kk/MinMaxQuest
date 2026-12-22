import { afterEach, beforeEach, expect, it } from "vitest";
import { button, checkbox, COLOR, createKindIcon, createSectionHeader, fader, FADE_IN_SEC, FADE_OUT_SEC, FONT, FONT_TITLE, setTextScale, SIZE, text, WINDOW_HEIGHT, WINDOW_WIDTH, type IconKind } from "../src/ui/theme";

interface Fake {
  name: string;
  calls: string[];
  children: Fake[];
  api: WowFrame;
}

const all: Fake[] = [];

function fake(name: string, log: string[]): Fake {
  const self: Fake = { name, calls: log, children: [], api: null as unknown as WowFrame };
  const make = (childName: string) => {
    const child = fake(childName, log);
    self.children.push(child);
    return child.api;
  };
  self.api = new Proxy({}, {
    get: (_, method: string) => {
      if (method === "CreateTexture") return () => make("texture");
      if (method === "CreateFontString") return () => make("font");
      if (method === "GetStringWidth") return () => 40;
      return (...args: unknown[]) => {
        log.push(`${name}|${method}|${args.map((a) => (typeof a === "object" && a != null ? "obj" : String(a))).join("|")}`);
      };
    },
  }) as WowFrame;
  all.push(self);
  return self;
}

const globals = globalThis as unknown as { CreateFrame: (kind: string, name: string | null, parent: WowFrame) => WowFrame };
let log: string[] = [];
let created: Fake[] = [];

beforeEach(() => {
  log = [];
  all.length = 0;
  globals.CreateFrame = () => fake("frame", log).api;
  created = all;
});

afterEach(() => {
  delete (globals as { CreateFrame?: unknown }).CreateFrame;
});

const ICONS: [IconKind, string][] = [
  ["accept", "Interface\\GossipFrame\\AvailableQuestIcon"],
  ["turnin", "Interface\\GossipFrame\\ActiveQuestIcon"],
  ["kill", "Interface\\CURSOR\\Attack"],
  ["collect", "Interface\\CURSOR\\Pickup"],
  ["fly", "Interface\\CURSOR\\Taxi"],
  ["hearth", "Interface\\Icons\\INV_Misc_Rune_01"],
  ["done", "Interface\\RAIDFRAME\\ReadyCheck-Ready"],
];

it("exposes the window constants", () => {
  expect(FONT_TITLE).toBe("Fonts\\FRIZQT__.TTF");
  expect([SIZE.title, SIZE.section, WINDOW_WIDTH, WINDOW_HEIGHT]).toEqual([16, 13, 320, 480]);
});

it("builds a 16 px kind icon, or a bigger one on request, without a box", () => {
  const icon = createKindIcon(new Proxy({}, {}) as WowFrame);
  expect(icon.frame).toBeDefined();
  expect(log).toContain("frame|SetSize|16|16");
  expect(created.filter((f) => f.name === "texture").length).toBe(1);
  createKindIcon(new Proxy({}, {}) as WowFrame, 26);
  expect(log).toContain("frame|SetSize|26|26");
});

for (const [kind, path] of ICONS) {
  it(`sets the ${kind} kind icon texture`, () => {
    const icon = createKindIcon(new Proxy({}, {}) as WowFrame);
    log.length = 0;
    icon.set(kind);
    expect(log).toContain(`texture|SetTexture|${path}`);
    expect(log).toContain("texture|Show|");
    expect(log).toContain("font|Hide|");
  });
}

it("tints kill and collect and leaves the yellow quest marks as they are", () => {
  const icon = createKindIcon(new Proxy({}, {}) as WowFrame);
  const tint = (kind: IconKind) => {
    log.length = 0;
    icon.set(kind);
    return log.filter((c) => c.startsWith("texture|SetDesaturated") || c.startsWith("texture|SetVertexColor"));
  };
  expect(tint("kill")).toEqual(["texture|SetDesaturated|true", `texture|SetVertexColor|${COLOR.kill.join("|")}`]);
  expect(tint("collect")).toEqual(["texture|SetDesaturated|true", `texture|SetVertexColor|${COLOR.collect.join("|")}`]);
  expect(tint("accept")).toEqual(["texture|SetDesaturated|false", "texture|SetVertexColor|1|1|1|1"]);
});

it("starts empty so » is hidden before the first set", () => {
  createKindIcon(new Proxy({}, {}) as WowFrame);
  expect(log).toContain("texture|Hide|");
  expect(log.lastIndexOf("font|Hide|")).toBeGreaterThan(log.indexOf("font|SetText|»"));
});

it("shows » with no texture for progress", () => {
  const icon = createKindIcon(new Proxy({}, {}) as WowFrame);
  expect(log).toContain("font|SetText|»");
  log.length = 0;
  icon.set("progress");
  expect(log).toContain("font|Show|");
  expect(log).toContain("texture|Hide|");
  expect(log.some((c) => c.startsWith("texture|SetTexture|"))).toBe(false);
});

it("shows neither glyph nor text for empty", () => {
  const icon = createKindIcon(new Proxy({}, {}) as WowFrame);
  log.length = 0;
  icon.set("empty");
  expect(log).toContain("texture|Hide|");
  expect(log).toContain("font|Hide|");
});

it("draws a section header with its count and no rule", () => {
  const header = createSectionHeader(new Proxy({}, {}) as WowFrame, 300);
  expect(header.frame).toBeDefined();
  header.set("KEYS", "3/5");
  expect(log).toContain("font|SetText|KEYS");
  expect(log).toContain("font|SetText|3/5");
  const frames = created.filter((f) => f.name === "frame");
  expect(frames.length).toBe(1);
  expect(log).toContain("frame|SetSize|300|18");
  const fonts = created.filter((f) => f.name === "font");
  expect(fonts.length).toBe(2);
  expect(log).toContain(`font|SetFont|${FONT_TITLE}|13|`);
  expect(log).toContain("font|SetFont|Fonts\\ARIALN.TTF|11|");
  expect(log).not.toContain("font|SetFont|Fonts\\ARIALN.TTF|10|");
  expect(created.some((f) => f.name === "texture")).toBe(false);
});

it("uses the BetterBags Next open and close times", () => {
  expect([FADE_IN_SEC, FADE_OUT_SEC]).toEqual([0.45, 0.24]);
});

it("resizes every text and re-fits buttons and checkboxes to the chosen text size", () => {
  const parent = fake("frame", log).api;
  text(parent, SIZE.title, COLOR.text, "LEFT", FONT_TITLE);
  button(parent, null, "Go", () => {});
  checkbox(parent, "Box", "On", () => {});
  log.length = 0;
  try {
    setTextScale(1.2);
    expect(log).toContain(`font|SetFont|${FONT_TITLE}|19|`);
    expect(log).toContain(`font|SetFont|${FONT}|13|`);
    expect(log).toContain("frame|SetWidth|53");
    expect(log).toContain("frame|SetSize|54|14");
    text(parent, SIZE.body, COLOR.text);
    expect(log).toContain(`font|SetFont|${FONT}|14|`);
  } finally {
    setTextScale(1);
  }
});

interface FakeGroup {
  playing: boolean;
  finish(): void;
}

function fadingFrame(animated = true) {
  const calls: string[] = [];
  const groups: FakeGroup[] = [];
  let shown = false;
  const frame = {
    IsShown: () => shown,
    IsVisible: () => shown,
    Show: () => {
      shown = true;
      calls.push("Show");
    },
    Hide: () => {
      shown = false;
      calls.push("Hide");
    },
    SetAlpha: (alpha: number) => calls.push(`SetAlpha|${alpha}`),
    CreateAnimationGroup: animated
      ? () => {
          let onFinished = () => {};
          const group: FakeGroup = { playing: false, finish: () => {
            group.playing = false;
            onFinished();
          } };
          groups.push(group);
          const animation = { SetFromAlpha() {}, SetToAlpha() {}, SetDuration() {}, SetSmoothing() {} };
          return {
            CreateAnimation: () => animation,
            SetScript: (_: string, handler: () => void) => {
              onFinished = handler;
            },
            Play: () => {
              group.playing = true;
            },
            Stop: () => {
              group.playing = false;
            },
            IsPlaying: () => group.playing,
          };
        }
      : null,
  } as unknown as WowFrame;
  return { frame, calls, groups };
}

it("fades a frame in from 0 and out before hiding it", () => {
  const { frame, calls, groups } = fadingFrame();
  const fade = fader(frame);
  const [fadeIn, fadeOut] = groups;
  fade.show();
  expect(calls).toEqual(["SetAlpha|0", "Show"]);
  expect(fadeIn.playing).toBe(true);
  fadeIn.finish();
  expect(calls.pop()).toBe("SetAlpha|1");
  fade.hide();
  expect(fadeOut.playing).toBe(true);
  expect(fade.closing()).toBe(true);
  expect(frame.IsShown()).toBe(true);
  fadeOut.finish();
  expect(calls.slice(-2)).toEqual(["Hide", "SetAlpha|1"]);
  expect(fade.closing()).toBe(false);
});

it("shows again at full alpha when reopened while fading out", () => {
  const { frame, calls, groups } = fadingFrame();
  const fade = fader(frame);
  fade.show();
  groups[0].finish();
  fade.hide();
  calls.length = 0;
  fade.show();
  expect(groups[1].playing).toBe(false);
  expect(calls).toEqual(["SetAlpha|1", "Show"]);
  expect(fade.closing()).toBe(false);
});

it("shows and hides at once without the animation API", () => {
  const { frame, calls } = fadingFrame(false);
  const fade = fader(frame);
  fade.show();
  fade.hide();
  expect(calls).toEqual(["SetAlpha|1", "Show", "SetAlpha|1", "Hide"]);
  expect(fade.closing()).toBe(false);
});
