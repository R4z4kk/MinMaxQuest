import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

// Shortest Path Forever v1.48.0, same commit as tools/gen-travel's vendor/shortest-path-forever/VERSION (GPL-3.0).
export const NAV_COMMIT = "3f7008ec66f5455295283588ddf6de80ff4991a7";
const REPO = "cjber/shortest-path-forever";
const TREE_URL = `https://api.github.com/repos/${REPO}/git/trees/${NAV_COMMIT}?recursive=1`;
const RAW_URL = `https://raw.githubusercontent.com/${REPO}/${NAV_COMMIT}/`;
const PATH_GRID = "Routing/PathGrid.lua";
const NAV_FILE = /^Nav\/Nav\d+(_\d+)?\.lua$/;

interface TreeEntry {
  path: string;
  size: number;
  sha: string;
}

// CI sets GITHUB_TOKEN: authenticated api.github.com calls are not held to the anonymous rate limit.
export function authHeaders(token: string | null): string[] {
  return token == null || token === "" ? [] : ["--header", `Authorization: Bearer ${token}`];
}

// curl prints its own error; the thrown message leaves out the command line, which holds the headers.
export function download(url: string, target: string, headers: string[] = []): void {
  mkdirSync(dirname(target), { recursive: true });
  const partial = `${target}.part`;
  try {
    execFileSync("curl", ["--fail", "--location", "--silent", "--show-error", ...headers, "--output", partial, url], { stdio: "inherit" });
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, { force: true });
    const status = typeof error === "object" && error != null && "status" in error ? String(error.status) : "unknown";
    throw new Error(`gen-passages: download of ${url} failed (curl exit ${status})`);
  }
}

function blobSha(content: Buffer): string {
  return createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
}

function readTree(file: string): TreeEntry[] {
  const tree: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof tree !== "object" || tree == null || !("tree" in tree) || !Array.isArray(tree.tree)) {
    throw new Error(`gen-passages: ${file} is not a git tree`);
  }
  if ("truncated" in tree && tree.truncated !== false) throw new Error(`gen-passages: ${file} is truncated`);
  const entries: TreeEntry[] = [];
  for (const entry of tree.tree as unknown[]) {
    if (typeof entry !== "object" || entry == null) throw new Error(`gen-passages: bad entry in ${file}`);
    const { path, size, sha, type } = entry as Record<string, unknown>;
    if (type !== "blob") continue;
    if (typeof path !== "string" || typeof size !== "number" || typeof sha !== "string") throw new Error(`gen-passages: bad blob in ${file}`);
    if (NAV_FILE.test(path) || path === PATH_GRID) entries.push({ path, size, sha });
  }
  return entries;
}

function verified(file: string, entry: TreeEntry): string | null {
  const content = readFileSync(file);
  if (content.length !== entry.size) return `size ${content.length}, expected ${entry.size}`;
  const sha = blobSha(content);
  return sha === entry.sha ? null : `blob ${sha}, expected ${entry.sha}`;
}

export function fetchNav(cacheDir: string): string[] {
  const dir = join(cacheDir, NAV_COMMIT);
  const treeFile = join(dir, "tree.json");
  if (!existsSync(treeFile)) download(TREE_URL, treeFile, authHeaders(process.env.GITHUB_TOKEN ?? null));
  const entries = readTree(treeFile);
  const navEntries = entries.filter((entry) => NAV_FILE.test(entry.path));
  if (navEntries.length === 0 || !entries.some((entry) => entry.path === PATH_GRID)) {
    throw new Error(`gen-passages: ${treeFile} lists no Nav files or no ${PATH_GRID}`);
  }
  for (const entry of entries) {
    const file = join(dir, entry.path);
    if (existsSync(file) && verified(file, entry) == null) continue;
    download(RAW_URL + entry.path, file);
    const mismatch = verified(file, entry);
    if (mismatch != null) {
      rmSync(file, { force: true });
      throw new Error(`gen-passages: ${entry.path} at ${NAV_COMMIT} has ${mismatch}`);
    }
  }
  return navEntries.map((entry) => join(dir, entry.path)).sort();
}
