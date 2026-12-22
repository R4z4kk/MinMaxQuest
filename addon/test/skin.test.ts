import { beforeEach, expect, it } from "vitest";
import { panel, setPanelOpacity, setPanelStyle, SKINS, surface, UI_MEDIA } from "../src/ui/skin";

let log: string[] = [];

function frame(sliced: boolean): WowFrame {
  const texture = () =>
    new Proxy({}, {
      get: (_, method: string) =>
        method === "SetTextureSliceMargins" && !sliced
          ? null
          : (...args: unknown[]) => log.push(`${method}|${args.map((a) => (typeof a === "object" ? "obj" : String(a))).join("|")}`),
    });
  return { CreateTexture: (_: unknown, layer: string) => {
    log.push(`layer|${layer}`);
    return texture();
  } } as unknown as WowFrame;
}

const body = (style: "night" | "layers", alpha: number) => [...SKINS[style].body.slice(0, 3), alpha].join("|");

beforeEach(() => {
  setPanelStyle("night");
  setPanelOpacity(0.75);
  log = [];
});

it("draws a rounded body at the chosen opacity with a shadow and an edge", () => {
  panel(frame(true));
  for (const path of [UI_MEDIA.panel, UI_MEDIA.panelEdge, UI_MEDIA.panelShadow]) expect(log).toContain(`SetTexture|${path}`);
  expect(log).toContain(`SetVertexColor|${body("night", 0.75)}`);
  expect(log).toContain(`SetVertexColor|${SKINS.night.edge.join("|")}`);
});

it("keeps a solid popup opaque whatever the opacity", () => {
  panel(frame(true), { solid: true });
  log = [];
  setPanelOpacity(0.45);
  expect(log).toContain(`SetVertexColor|${body("night", 1)}`);
});

it("repaints every surface when the style changes", () => {
  const owner = frame(true);
  panel(owner);
  surface(owner, "card");
  log = [];
  setPanelStyle("layers");
  expect(log).toContain(`SetVertexColor|${body("layers", 0.75)}`);
  expect(log).toContain(`SetVertexColor|${SKINS.layers.card.join("|")}`);
  expect(log).toContain(`SetVertexColor|${SKINS.layers.edge.join("|")}`);
});

it("falls back to square fills and a four-line edge without nine-slice textures", () => {
  panel(frame(false));
  expect(log).toContain(`SetColorTexture|${body("night", 0.75)}`);
  expect(log.filter((c) => c === `SetColorTexture|${SKINS.night.edge.join("|")}`).length).toBeGreaterThanOrEqual(4);
  expect(log.some((c) => c.startsWith("SetTexture|"))).toBe(false);
});

it("gives a low panel no shadow", () => {
  panel(frame(true), { shape: "card" });
  expect(log).not.toContain(`SetTexture|${UI_MEDIA.panelShadow}`);
});
