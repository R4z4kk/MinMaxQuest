import { afterEach, beforeEach, expect, it } from "vitest";
import { button, checkbox, COLOR, FONT,createKindIcon, createSectionHeader, fader, FADE_IN_SEC, FADE_OUT_SEC, FONT_TITLE, panel, setPanelOpacity, setTextScale, SIZE, text, WASH_HEIGHT, WINDOW_HEIGHT, WINDOW_WIDTH, type IconKind } from "../src/ui/theme";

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

it("exposes the BetterBags constants", () => {
  expect(FONT_TITLE).toBe("Fonts\\FRIZQT__.TTF");
  expect([SIZE.title, SIZE.section, WINDOW_WIDTH, WINDOW_HEIGHT]).toEqual([16, 13, 320, 480]);
  expect(COLOR.sub[0]).toBeCloseTo(0x9d / 255);
});

it("builds a 16 px kind icon with a 12 px glyph", () => {
  const icon = createKindIcon(new Proxy({}, {}) as WowFrame);
  expect(icon.frame).toBeDefined();
  expect(log).toContain("frame|SetSize|16|16");
  expect(log).toContain("texture|SetSize|12|12");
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

it("draws a section header with its count and a line to the edge", () => {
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
  expect(log.some((c) => c.startsWith("texture|SetPoint|LEFT|obj|RIGHT"))).toBe(true);
  expect(log.some((c) => c.startsWith("texture|SetPoint|RIGHT|obj|RIGHT|0"))).toBe(true);
});

it("uses the BetterBags Next panel body, wash, edge and open / close times", () => {
  expect(COLOR.bg).toEqual([0.045, 0.04, 0.085, 0.94]);
  expect(COLOR.wash).toEqual([0.55, 0.45, 1.0, 0.16]);
  expect(COLOR.line).toEqual([0.78, 0.72, 1.0, 0.35]);
  expect([WASH_HEIGHT, FADE_IN_SEC, FADE_OUT_SEC]).toEqual([220, 0.45, 0.24]);
});

const colorGlobals = globalThis as unknown as { CreateColor?: (r: number, g: number, b: number, a: number) => string };

it("adds the top wash as an additive gradient no taller than the panel", () => {
  colorGlobals.CreateColor = (r, g, b, a) => `${r}/${g}/${b}/${a}`;
  try {
    panel(fake("frame", log).api, 160);
    expect(log).toContain("texture|SetBlendMode|ADD");
    expect(log).toContain("texture|SetGradient|VERTICAL|0.55/0.45/1/0|0.55/0.45/1/0.16");
    expect(log).toContain("texture|SetHeight|160");
  } finally {
    delete colorGlobals.CreateColor;
  }
});

it("draws a plain body without CreateColor or without a height", () => {
  panel(fake("frame", log).api, 480);
  colorGlobals.CreateColor = () => "c";
  try {
    panel(fake("frame", log).api);
  } finally {
    delete colorGlobals.CreateColor;
  }
  expect(log.some((c) => c.includes("SetGradient") || c.includes("SetBlendMode"))).toBe(false);
});

it("repaints every panel body with the chosen opacity", () => {
  panel(fake("frame", log).api);
  setPanelOpacity(0.6);
  expect(log.filter((c) => c === "texture|SetColorTexture|0.045|0.04|0.085|0.6").length).toBeGreaterThan(0);
  panel(fake("frame", log).api);
  expect(log).toContain("texture|SetColorTexture|0.045|0.04|0.085|0.6");
  setPanelOpacity(COLOR.bg[3]);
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
    expect(log).toContain("frame|SetWidth|52");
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
