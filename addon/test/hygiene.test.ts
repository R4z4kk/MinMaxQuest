import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ARROW_TEXTURE } from "../src/arrow/arrowFrame";
import { MAP_MEDIA } from "../src/map/media";
import { UI_MEDIA } from "../src/ui/skin";
import { EYE_TEXTURE } from "../src/ui/window";

const ROOTS = ["addon/src", "tools"];
const ANY_TYPE = /(:\s*any\b|<\s*any\b|\bas\s+any\b|\bany\s*(\[\]|[|&>,)=;])|[|&]\s*any\b)/;
const UNDEFINED_TOKEN = /\bundefined\b/;

function collect(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "generated" ? [] : collect(path);
    return path.endsWith(".ts") ? [path] : [];
  });
}

function stripCommentsAndStrings(source: string): string {
  const token = /\/\*[\s\S]*?\*\/|\/\/.*$|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/gm;
  return source.replace(token, (match) => (match.startsWith("/") ? "" : '""'));
}

const files = ROOTS.flatMap(collect);

it("scans source files", () => expect(files.length).toBeGreaterThan(0));

it("source has no any type and no undefined token", () => {
  const offenders: string[] = [];
  for (const file of files) {
    const code = stripCommentsAndStrings(readFileSync(file, "utf8"));
    if (ANY_TYPE.test(code)) offenders.push(`${file}: any`);
    if (UNDEFINED_TOKEN.test(code)) offenders.push(`${file}: undefined`);
  }
  expect(offenders).toEqual([]);
});

it("ships the route files only with quest mode on, and never the route report", () => {
  // Read from the source: the test setup turns the flag on.
  const questMode = /questMode: true/.test(readFileSync("addon/src/core/storage.ts", "utf8"));
  const toc = readFileSync("MinMaxQuest_Camelot.toc", "utf8").split(/\r?\n/);
  for (const file of ["data/routes/Alliance.lua", "data/routes/Horde.lua"]) {
    expect(toc.includes(file.replaceAll("/", "\\"))).toBe(questMode);
    expect(existsSync(file)).toBe(true);
  }
  const ignored = readFileSync(".pkgmeta", "utf8").split(/\r?\n/).map((line) => line.replace(/^\s*-\s*/, "").trim());
  expect(ignored.includes("data")).toBe(!questMode);
  if (questMode) expect(ignored).toContain("data/routes/report.md");
});

it("ships the map, panel, arrow and eye textures outside the ignored folders", () => {
  const ignored = readFileSync(".pkgmeta", "utf8").split(/\r?\n/).map((line) => line.replace(/^\s*-\s*/, "").trim());
  for (const path of [...Object.values(MAP_MEDIA), ...Object.values(UI_MEDIA), ARROW_TEXTURE, EYE_TEXTURE]) {
    const file = path.split("\\").slice(3).join("/");
    expect(existsSync(file)).toBe(true);
    expect(ignored).not.toContain(file.split("/")[0]);
  }
});
