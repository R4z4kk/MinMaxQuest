import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { inflateSync } from "node:zlib";
import { LuaFactory } from "wasmoon";
import { beforeAll, describe, expect, it } from "vitest";
import type { WorldPos } from "../../addon/src/core/geometry";
import { TRAVEL } from "../../addon/src/data/generated/travel";
import { fetchNav } from "./fetch";
import { decodeNavMap, type NavMap } from "./nav";

const CACHE_DIR = join("tools", "gen-passages", ".cache");
const TIMEOUT_MS = 600000;

interface ClusterCounts {
  ground: number;
  water: number;
  floors: number;
  steps: number;
}

const ORACLE = `
local G = ns.PathGrid
local st = G.State(0)
local keys = {}
for k1 in pairs(ShortestPathForeverPathData[0].packed.grid) do keys[#keys + 1] = k1 - 1 end
table.sort(keys)
local picked = { keys[1], keys[math.floor(#keys / 2) + 1], keys[#keys] }
local out = {}
for _, k in ipairs(picked) do
  local val = G.grid(st, k)
  if not val then error("SPF could not decode cluster " .. k) end
  local m, z, at, links = st.moves[k], st.z[k], st.at[k], st.links[k]
  local C = st.C
  local N = C * C
  local last = N
  while val[last + 1] ~= nil do last = last + 1 end
  local ground, water, steps = 0, 0, 0
  for u = 0, last - 1 do
    local v = val[u + 1]
    if v ~= 0 then
      if v == 1 then ground = ground + 1 elseif v == 2 then water = water + 1 else error("value " .. v) end
      local cell = u < N and u or at[u + 1]
      local ux, uy = math.floor(cell / C), cell % C
      if u < N then
        for d = 0, 7 do
          local x, y = ux + G.DX[d], uy + G.DY[d]
          if math.floor(m[u + 1] / 2 ^ d) % 2 == 1 and x >= 0 and y >= 0 and x < C and y < C then steps = steps + 1 end
        end
      end
      local l = links[u + 1]
      for e = 1, l and #l or 0 do
        local entry = l[e]
        local tx, ty = ux + entry % 16 - 8, uy + math.floor(entry / 16) % 16 - 8
        if tx >= 0 and ty >= 0 and tx < C and ty < C then
          if G.surface(st, k, tx * C + ty, math.floor(entry / 256) % 64 - 1, z[u + 1], val, z, at) then steps = steps + 1 end
        end
      end
    end
  end
  out[#out + 1] = { k, ground, water, last - N, steps }
end
return out
`;

async function spfCounts(navFiles: string[]): Promise<Map<number, ClusterCounts>> {
  const pathGrid = join(dirname(dirname(navFiles[0])), "Routing", "PathGrid.lua");
  const lua = await new LuaFactory().createEngine();
  try {
    lua.global.set("jsDecodeBase64", (text: string) => Buffer.from(text, "base64").toString("hex"));
    lua.global.set("jsInflate", (hex: string) => inflateSync(Buffer.from(hex, "hex")).toString("hex"));
    await lua.doString(`
      local function fromHex(h) return (h:gsub("..", function(c) return string.char(tonumber(c, 16)) end)) end
      local function toHex(s) return (s:gsub(".", function(c) return string.format("%02x", c:byte()) end)) end
      Enum = { CompressionMethod = { Zlib = 1 } }
      C_EncodingUtil = {
        DecodeBase64 = function(s) return fromHex(jsDecodeBase64(s)) end,
        DecompressString = function(s, method)
          assert(method == Enum.CompressionMethod.Zlib)
          return fromHex(jsInflate(toHex(s)))
        end,
      }
      ns = {}
    `);
    const map0 = navFiles.filter((file) => /^Nav0(_\d+)?\.lua$/.test(basename(file)));
    map0.sort((a, b) => basename(a).length - basename(b).length || a.localeCompare(b));
    for (const file of [...map0, pathGrid]) {
      lua.global.set("CHUNK_SOURCE", readFileSync(file, "utf8"));
      lua.global.set("CHUNK_NAME", `@${basename(file)}`);
      await lua.doString('assert(load(CHUNK_SOURCE, CHUNK_NAME))("SPF", ns)');
    }
    const rows = (await lua.doString(ORACLE)) as number[][];
    return new Map(rows.map(([k, ground, water, floors, steps]) => [k, { ground, water, floors, steps }]));
  } finally {
    lua.global.close();
  }
}

function ourCounts(nav: NavMap, k: number): ClusterCounts {
  const counts: ClusterCounts = { ground: 0, water: 0, floors: 0, steps: 0 };
  for (let i = 0; i < nav.nodeCount; i++) {
    if (nav.nodeCluster(i) !== k) continue;
    const node = nav.node(i);
    if (node.value === 1) counts.ground++;
    else counts.water++;
    if (node.layer > 0) counts.floors++;
    nav.forEachStep(i, (to) => {
      if (nav.nodeCluster(to) === k) counts.steps++;
    });
  }
  return counts;
}

function reachable(nav: NavMap, from: number): Uint8Array {
  const seen = new Uint8Array(nav.nodeCount);
  const queue = new Int32Array(nav.nodeCount);
  let head = 0;
  let tail = 0;
  queue[tail++] = from;
  seen[from] = 1;
  while (head < tail) {
    nav.forEachStep(queue[head++], (v) => {
      if (seen[v] === 0) {
        seen[v] = 1;
        queue[tail++] = v;
      }
    });
  }
  return seen;
}

function reachesNear(nav: NavMap, seen: Uint8Array, pos: WorldPos, yards: number): boolean {
  for (let i = 0; i < nav.nodeCount; i++) {
    if (seen[i] === 0) continue;
    const at = nav.nodePos(i);
    if (Math.hypot(at.x - pos.x, at.y - pos.y) <= yards) return true;
  }
  return false;
}

function onMesh(nav: NavMap, pos: WorldPos, what: string): number {
  const node = nav.nodeAt(pos);
  if (node == null) throw new Error(`${what} is off the navmesh`);
  return node;
}

function taxiPos(id: number): WorldPos {
  const taxi = TRAVEL.taxiNodes.find((node) => node.id === id);
  if (taxi == null) throw new Error(`no taxi node ${id}`);
  return taxi.pos;
}

// Thunder Bluff is lift-only from Mulgore (SPF Walks.lua: taxi22 taxi77 = false), so its checks stay on the mesas.
// SPF Data/Transports.lua lift tops share x, y with the bottoms and sit in an off-mesh shaft: reaching a cell beside
// the shaft from the flight master is the check.
const TB_LIFT_TOPS: [string, WorldPos][] = [
  ["dock1005 west lift top", { continent: 1, x: -1297.31, y: 187.505 }],
  ["dock1007 north lift top", { continent: 1, x: -1032.655, y: -38.796 }],
];
// Elder Rise, across the rope bridges: Arch Druid Hamuul Runetotem, cmangos classic-db creature guid 24917.
const ELDER_RISE: WorldPos = { continent: 1, x: -1048.74, y: -303.954 };
const BESIDE_SHAFT_YARDS = 16;

describe("decodeNavMap", () => {
  let navFiles: string[] = [];
  let kalimdor: NavMap | null = null;
  let easternKingdoms: NavMap | null = null;

  beforeAll(() => {
    navFiles = fetchNav(CACHE_DIR);
    easternKingdoms = decodeNavMap(navFiles, 0);
    kalimdor = decodeNavMap(navFiles, 1);
  }, TIMEOUT_MS);

  it(
    "decodes like SPF's own reader",
    async () => {
      if (easternKingdoms == null) throw new Error("map 0 not decoded");
      const spf = await spfCounts(navFiles);
      expect(spf.size).toBe(3);
      for (const [k, counts] of spf) {
        expect(counts.ground + counts.water).toBeGreaterThan(0);
        expect({ k, ...ourCounts(easternKingdoms, k) }).toEqual({ k, ...counts });
      }
    },
    TIMEOUT_MS,
  );

  it(
    "keeps the real walking links",
    () => {
      if (easternKingdoms == null || kalimdor == null) throw new Error("maps not decoded");
      const pairs: [NavMap, number, WorldPos, string][] = [
        [easternKingdoms, 7, taxiPos(16), "Thandol Span to taxi 16"],
        [kalimdor, 65, taxiPos(52), "Timbermaw tunnels to taxi 52"],
        [easternKingdoms, 6, taxiPos(8), "Ironforge to taxi 8"],
        [kalimdor, 22, ELDER_RISE, "Thunder Bluff bridges to Elder Rise"],
      ];
      for (const [nav, from, to, name] of pairs) {
        const seen = reachable(nav, onMesh(nav, taxiPos(from), `taxi ${from}`));
        expect({ name, reached: seen[onMesh(nav, to, name)] === 1 }).toEqual({ name, reached: true });
      }
      const thunderBluff = reachable(kalimdor, onMesh(kalimdor, taxiPos(22), "taxi 22"));
      for (const [name, top] of TB_LIFT_TOPS) {
        expect({ name, reached: reachesNear(kalimdor, thunderBluff, top, BESIDE_SHAFT_YARDS) }).toEqual({ name, reached: true });
      }
    },
    TIMEOUT_MS,
  );
});
