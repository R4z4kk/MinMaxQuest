import { readFileSync } from "node:fs";
import { LuaFactory } from "wasmoon";
import { expect, it } from "vitest";
import { TRAVEL } from "../src/data/generated/travel";
import { walkPlacesHash } from "../src/travel/passages";

it("the compiled walkPlacesHash matches the generator's on the real walk places", async () => {
  const source = readFileSync("build/MinMaxQuest.lua", "utf8");
  const from = source.indexOf("local function hashMod(value)");
  const to = source.indexOf("\nlocal function", from + 1);
  expect(from).toBeGreaterThan(0);
  const constants = [...source.matchAll(/^local (HASH_\w+) = (.+)$/gm)].map((match) => `local ${match[1]} = ${match[2]}`);
  expect(constants).toHaveLength(3);
  const places = TRAVEL.walkPlaces.map((place) => `{continent=${place.continent},x=${place.x},y=${place.y}}`).join(",");
  const lua = await new LuaFactory().createEngine();
  try {
    const hash: unknown = await lua.doString(
      `local ____exports = {}\n${constants.join("\n")}\n${source.slice(from, to)}\nreturn string.format("%.0f", ____exports.walkPlacesHash({${places}}))`,
    );
    expect(hash).toBe(String(walkPlacesHash(TRAVEL.walkPlaces)));
  } finally {
    lua.global.close();
  }
});
