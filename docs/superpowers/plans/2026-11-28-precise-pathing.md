# Precise pathing (turn by turn) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Pathing: Light / Precise" setting. Precise makes the arrow follow every turn of the real walk and makes in-region walking times real, from anywhere. Light stays exactly as today. The hearthstone walk from the inn follows the passages in both modes.

**Architecture:**
- `tools/gen-passages` bakes, in the same run as the passages:
  - a 16 yd walk grid;
  - per-choke and per-place "excess over straight line" distance fields for each region;
  - simplified turn traces for every choke edge.
- They ship in a LoadOnDemand addon `MinMaxQuest_Precise`.
- In game, `createPassages` takes an optional `RegionWalk` that replaces the straight × 1.25 in-region legs with grid and field lookups. One grid Dijkstra runs per refresh, in the player's region.
- `graph.ts`, the engine and the route builder keep their `Passages` interface. The engine only gets mode-specific `pull` and `skipAhead` functions.

**Tech Stack:** TypeScript → Lua 5.1 (TypeScriptToLua), vitest, wasmoon, tsx, BigWigs packager.

**Spec:** `docs/superpowers/specs/2026-11-28-precise-pathing-design.md` (in French; read it with this plan). Background: `docs/superpowers/specs/2026-11-28-passages-design.md`.

## Global Constraints

**Code rules**
- All code, names, comments and commits in English. Minimal comments. No `any`, and no `undefined` in types (use `null`). No `Co-Authored-By` in commits.

**Light mode**
- Light mode is unchanged: same code paths, same test results. The main bundle `build/MinMaxQuest.lua` must not contain the precise data.
  - The generated data lives outside `addon/src`: `addon/precise/data.ts`.
  - The `PreciseData` interface is hand-written in `addon/src/travel/preciseData.ts`.
  - The two exceptions to "unchanged": the hearthstone fix (Task 1), and routes rebuilt with precise walks (Task 11).

**Data**
- Source: SPF navmesh at `3f7008ec66f5455295283588ddf6de80ff4991a7`, the same run of `npm run gen:passages` as `PASSAGES`.
- Precise data carries `passagesStamp`, which must equal `passagesStamp(PASSAGES)`; otherwise it is refused loudly.
- `expiresOn` uses the same `VALID_DAYS` as passages. Expiry only shows in the banner (`expiredRecords`), never blocks.
- Grid cell: 16 yd, exactly half the 32 yd passages map cell, with the same `minX`/`minY`.
- Each cell holds an 8-step mask, or `-1` when closed. The bit order is `STEP_ROW`/`STEP_COL` from `preciseCodec.ts`.
- Grid rows and fields are encoded with `encodeRow`/`decodeRow` from `addon/src/travel/passageRows.ts`, and decoded lazily.
- Field yards and trace yards are × `walkScale`, like `chokeEdges`.

**Budgets** (precise, measured and written in `data/passages/report.md`)

| What | Budget |
|---|---|
| `precise/MinMaxQuest_Precise.lua` | ≤ 4 MB |
| Lua memory after load and validation | ≤ 15 MB |
| Load | ≤ 1 s |
| Refresh overhead vs light | ≤ 5 ms median, ≤ 16 ms worst |
| Light mode | 0 bytes, 0 ms |

- **Gate:** after Task 4, if any budget fails, stop and report the numbers to the user before Task 5.

**Runtime behaviour**
- Precise runtime errors are reported once per session through `reportOnce("precise", …)`. The call then falls back to the light value. A precise error never reaches `guard("passages")` or `guard("engine")`.
- No precise result is computed late or changes after the refresh: everything happens within the refresh.
- Arrow:
  - a turn is passed at `CHOKE_ADVANCE_YARDS` (15), or when the next one is in grid sight (checked once per tick, next one only);
  - the sight jump is bounded to the turns in the player's region plus the first choke, or the goal when it is in the same region.

**Repo rules**
- README: the Features and Requirements sections are updated in this branch, and **Latest update** is left untouched. The branch targets `feat/passages`, or `main` once that is merged.

## Review Focus

1. **Player on a closed 16 yd cell** (bridge deck over water, upper floor, cliff edge): precise must fall back to light for that refresh. It must never give Infinity or an arrow pointing into a wall. Pinned in Task 5, "a closed origin cell gives null".
2. **Target exactly on a region border or in a cell whose 32 yd parent names another region:** a field lookup can then miss. It must fall back to straight × 1.25, never to `-1` read as yards. Pinned in Task 5, "an unreachable field cell gives null".
3. **Switching Light → Precise → Light in one session:** the graph must be rebuilt each time, and light results after the switch back must equal fresh light results. Pinned in Task 9, "switching back to light gives light times".
4. **Hearth bound in a region with a one-way pocket, or with no region** (inn on an upper floor): the walk from the inn must fall back to `freeToPlaceYards`, never to a bare straight line or Infinity. Pinned in Task 1, "a hearth with no region uses landmarks".
5. **Huge open region** (Barrens, Desolace): the origin search must stay under the visited-cell cap, or report and fall back, not freeze. Pinned in Task 10's panel, which includes the largest region on each continent.

---

### Task 1: Hearthstone walks follow the passages (both modes)

**Files:**
- Modify: `addon/src/travel/graph.ts` (`TravelGraph`, `buildGraph`, `solveFrom` relax loop near line 378, `bestApproach` slot loop near line 484)
- Test: `addon/test/graph.test.ts`, `addon/test/passagesGraph.test.ts`

**Interfaces:**
- Produces: `TravelGraph.hearthField: PassageField | null` and `TravelGraph.hearthMarks: Landmarks`, both filled in `buildGraph` from `ctx.hearth.pos` (`passages.fromPoint` and `findMarks`).

- [ ] **Step 1: Write the failing tests**
  - In `graph.test.ts`, "a hearth with no region uses landmarks": a hearth slot with no passages must reach a walk place at `freeToPlaceYards` yards, not at straight × 1.25. Build the case so the two differ: the place is reachable only through a baked walk longer than the straight line.
  - In `passagesGraph.test.ts`, with real data:
    - "does not hearth to Ironforge from Azshara for Thalanaar": the hearth is ready at the Ironforge inn, the player is at the Talrendis Point flight master and the target is the Thalanaar flight master position. Expect `firstHop(...).kind` not to be `"hearth"`.
    - "hearths to Ironforge from Azshara for a Dun Morogh target": same setup, with the target near Kharanos. Expect `"hearth"`.
    - "walks from the inn through chokes": pick a hearth and a walk place in different regions where `fromPoint(hearth).yardsToPlace(place)` is greater than straight × 1.25. Expect the hearth time to the place to include those yards.
  - Inn coordinates come from TRAVEL or Questie data. Name each source in a comment.
- [ ] **Step 2: Run them and check they fail.** Run `npx vitest run addon/test/graph.test.ts addon/test/passagesGraph.test.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement**
  - In `solveFrom`, when `current === graph.hearthSlot`, use `hearthField.yardsToPlace(to)`. If that is null and the place is ≥ 0, use `freeToPlaceYards(walks, hearthMarks, to, straight, true)`. Otherwise use straight.
  - In `bestApproach`, for the hearth slot, use `hearthField.yardsTo(target)`. If that is null, use `freeToFreeYards(walks, hearthMarks, marks, straight)`.
  - Penalties are unchanged.
- [ ] **Step 4: Run `npm test` and check it passes.** All tests pass, with no other expectation changed.
- [ ] **Step 5: Commit** with `fix: walk from the hearthstone inn through passages`.

### Task 2: Precise data type and codec

**Files:**
- Create: `addon/src/travel/preciseData.ts`, `addon/src/travel/preciseCodec.ts`
- Test: `addon/test/preciseCodec.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // preciseData.ts
  export interface PreciseData {
    source: { name: "Shortest Path Forever navmesh"; commit: string; passagesStamp: string; cellYards: number; excessStepYards: number; verifiedOn: string; expiresOn: string };
    // Per continent, aligned on PASSAGES' map (cellYards = map.cellYards / 2, rows/cols doubled); rows by passageRows, a step mask or -1.
    grids: { continent: number; minX: number; minY: number; cellYards: number; cols: number; rows: string[] }[];
    // [region, row0, col0, rows, cols] per region on its continent's grid.
    regionBoxes: number[];
    // choke * 2 + side (0 = regionA, 1 = regionB): excess quanta over the straight line from the choke to each box cell,
    // row-major in one passageRows row, -1 unreachable; "" none.
    chokeFields: string[];
    // Same from each TRAVEL.walkPlaces entry over its region's box; "" none.
    placeFields: string[];
    // Per chokeEdges entry (index = offset / 3): inner turns, by encodeTrace; "" straight.
    traces: string[];
  }
  // preciseCodec.ts
  export const STEP_ROW: number[]; // [1, -1, 0, 0, 1, 1, -1, -1], bit d of a mask
  export const STEP_COL: number[]; // [0, 0, 1, -1, 1, -1, 1, -1]
  export function encodeTrace(points: { x: number; y: number }[]): string; // yard-rounded deltas from the previous point (first from 0,0), signed base 36, ","-joined
  export function decodeTrace(text: string): { x: number; y: number }[];   // throws "decodeTrace: …" on a bad digit or an odd count
  export function passagesStamp(data: PassagesData): string; // [commit, verifiedOn, walkScale, mergeRatio, minRegionNodes, chokes.length, chokeEdges.length, placeChokes.length].join("|")
  ```

- [ ] **Step 1: Write the failing tests**
  - `encodeTrace` and `decodeTrace` round-trip `[{x:-10400,y:-1333}, {x:-10439,y:-1898}]`.
  - `decodeTrace("")` gives `[]`.
  - `decodeTrace("1,")` throws.
  - `passagesStamp(PASSAGES)` contains `PASSAGES.source.commit`.
- [ ] **Step 2: Run `npx vitest run addon/test/preciseCodec.test.ts` and check it fails.**
- [ ] **Step 3: Implement both files.**
- [ ] **Step 4: Run it again and check it passes.**
- [ ] **Step 5: Commit** with `feat: add precise pathing data type and codec`.

### Task 3: Bake grid, fields and traces (synthetic)

**Files:**
- Create: `tools/gen-passages/precise.ts`
- Modify: `tools/gen-passages/bake.ts`
  - export `FineGraph`, `fineGraph`, `Search` and `Spot`;
  - `BakeInput.precise: boolean`;
  - `Baked.precise: PreciseBaked | null`.
- Test: `tools/gen-passages/precise.test.ts` (with `gridNav`)

**Interfaces:**
- Consumes: `encodeRow` from `passageRows.ts`, and `encodeTrace`, `STEP_ROW` and `STEP_COL` from Task 2.
- Produces:
  ```ts
  export interface PreciseBaked { grids: PreciseData["grids"]; regionBoxes: number[]; chokeFields: string[]; placeFields: string[]; traces: string[]; stats: PreciseStats[] }
  export interface PreciseStats { continent: number; cells: number; openCells: number; fields: number; traceTurns: number; gridBytes: number; fieldBytes: number; traceBytes: number; falseShortcuts: number }
  ```
  - `PreciseMapBaked` is the same shape as `PreciseBaked` for one map. Its `chokeFields` and `traces` are indexed by the map's local choke and edge order, and `bakePassages` appends them in the global order.
  - `bakePassages` fills `Baked.precise` when `input.precise`, with every value in the global region and choke numbering.

**Rules the tests pin**
- **Cell layer:** the same rule as `cellVotes`: the ground node of each fine column, or a groundless column's first node.
- **Open cell:** a cell is open if one of its layer nodes is walkable. A step is allowed if a fine step links a layer node of one cell to a layer node of the other.
- **Choke cells:** a choke cell is forced open with its steps to neighbours that have layer nodes.
- **Fields:** `Search.run(spots[c], region, cellLayerNodes)`, restricted to the region; targets outside it are reachable but not crossed.
  - Value = (walk × walkScale − straight from the choke to the cell centre) / `excessStepYards`, rounded up and clamped ≥ 0, or −1 when unreachable.
  - Place fields use the same rule from the place node.
- **Traces:** keep the predecessor tree of the edge searches. A vertex is kept when the fine line of sight to the next kept vertex fails; that line of sight follows the step masks along the fine cells it crosses.
- **False shortcuts:** count the choke edges whose grid octile Dijkstra yards are below the fine yards × 0.9.

- [ ] **Step 1: Write the failing tests** (each builds a `gridNav` map and splits regions with small options):
  - "keeps the turn around a rock": a trace from a choke to the other side of a `#` block has ≥ 1 inner turn.
  - "a free straight edge has no inner turn".
  - "a one-fine-cell pass stays open at 16 yd": a 1-cell gap in a wall keeps a step through the coarse grid.
  - "excess is 0 on open ground and > 0 behind a wall".
  - "an unreachable cell is -1".
- [ ] **Step 2: Run `npx vitest run tools/gen-passages/precise.test.ts` and check it fails.**
- [ ] **Step 3: Implement** `bakePrecise(input: { nav: NavMap; graph: FineGraph; search: Search; regions: Regions; spots: Spot[]; chokesOf: number[][]; placesOf: number[][]; placeNode: Map<number, number>; regionOffset: number; chokeOffset: number; walkScale: number; minX: number; minY: number; cellYards: number; excessStepYards: number }): PreciseMapBaked` in `precise.ts`, and call it from the `bakePassages` map loop.
  - `walkScale` is only known after all maps, so keep raw yards and scale in a final pass, as `scaled` does today.
- [ ] **Step 4: Run it again, then `npm test`, and check both pass.**
- [ ] **Step 5: Commit** with `feat: bake the precise walk grid, distance fields and traces`.

### Task 4: Generate real precise data, bundle it, measure — GATE

**Files:**
- Modify:
  - `tools/gen-passages/main.ts`: `precise: true`, `EXCESS_STEP_YARDS = 8`, `PRECISE_FILE = "addon/precise/data.ts"`, `MAX_PRECISE_BYTES = 4 * 1024 * 1024`;
  - `tools/gen-passages/emit.ts`: `renderPrecise(data: PreciseData): string`, plus a "Precise" section in `renderReport` with the `PreciseStats` table, bytes, the measurements and the false shortcuts;
  - `package.json`: `"build:precise": "tstl -p tsconfig.precise.json"`, which `pretest` and `build` both run.
- Create:
  - `addon/precise/data.ts` (generated, committed);
  - `addon/precise/entry.ts`: `_G.MinMaxQuestPreciseData = PRECISE`;
  - `tsconfig.precise.json`: extends `tsconfig.json`; `include: ["addon/precise", "addon/src/travel/preciseData.ts", "addon/types"]`; `luaBundle: "precise/MinMaxQuest_Precise.lua"`; `luaBundleEntry: "addon/precise/entry.ts"`.
- Test: `addon/test/preciseData.test.ts`

- [ ] **Step 1: Write the failing tests**
  - "the main bundle has no precise data": `build/MinMaxQuest.lua` does not contain `MinMaxQuestPreciseData =` and stays under its current size + 100 KB.
  - "precise bundle size": `precise/MinMaxQuest_Precise.lua` ≤ 4 MB.
  - "precise bundle Lua limits": `luaFunctionLimits` returns no function over the limits.
  - "precise bundle loads within budget": under wasmoon, measure `collectgarbage("count")` before and after `dofile`, and `os.clock` around it. Expect ≤ 15 MB and ≤ 1 s, and log both.
  - "precise data matches passages": `PRECISE.source.passagesStamp === passagesStamp(PASSAGES)`.
- [ ] **Step 2: Run the generator.** Run `npm run gen:passages` in the background; it fetches about 29 MB into `tools/gen-passages/.cache` on the first run. Expected: it writes `addon/src/data/generated/passages.ts`, `addon/precise/data.ts` and the report.
- [ ] **Step 3: Measure.** Run `npm test -- addon/test/preciseData.test.ts`. Write the size, memory and load numbers into the report through `main.ts`; the wasmoon numbers are logged by the test, so copy them into the report section.
- [ ] **Step 4: GATE.** If any budget fails, try `EXCESS_STEP_YARDS` 16 once. If a budget still fails, stop. Report the per-continent bytes (grid, fields, traces), memory and load to the user, and wait.
- [ ] **Step 5: Commit** with `feat: generate precise pathing data and its on-demand bundle`.

### Task 5: In-region walks on grid and fields (`RegionWalk`)

**Files:**
- Create: `addon/src/travel/regionWalk.ts`
- Test: `addon/test/regionWalk.test.ts` (synthetic `PassagesData` + `PreciseData`, in the style of `addon/test/passages.test.ts`)

**Interfaces:**
- Produces (the interfaces go in `passages.ts`, the implementation in `regionWalk.ts`):
  ```ts
  export interface RegionField {
    yardsTo(pos: WorldPos): number | null;      // same region as the source; null on a closed or unreached cell
    yardsToChoke(choke: number): number | null;
    pathTo(pos: WorldPos): WorldPos[] | null;   // inner turns from the source to pos, simplified by grid sight
  }
  export interface RegionWalk {
    from(pos: WorldPos, region: number): RegionField | null; // grid Dijkstra over the region's cells; null on a closed cell
    chokeTo(choke: number, region: number, pos: WorldPos): number | null; // straight + excess * step; null when -1
    placeTo(place: number, pos: WorldPos): number | null;
    chokePath(choke: number, region: number, pos: WorldPos): WorldPos[] | null; // inner turns choke -> pos, by descending the field
    trace(edge: number): WorldPos[];             // inner turns of chokeEdges entry edge
    sees(a: WorldPos, b: WorldPos): boolean;     // grid sight following step masks
  }
  export function checkPrecise(raw: unknown, passages: PassagesData): PreciseData; // throws "precise: <reason>" (shape, stamp)
  export function createRegionWalk(passages: PassagesData, precise: PreciseData): RegionWalk;
  export function preciseFallbacks(): number;   // times a method answered null or caught an error
  export const MAX_SEARCH_CELLS: number;        // measured in Task 10, start at 20000
  ```
  Every method catches its own errors, calls `reportOnce("precise", message)` and answers null (`trace` answers `[]`; `sees` answers false).
- Grid step cost: 16 yd orthogonal, 16√2 yd diagonal, × `walkScale`.
- The region of a grid cell comes from its 32 yd parent in the `PASSAGES` map.
- Field cache: at most `FIELD_CACHE = 64` decoded fields. When it is full, clear it.

- [ ] **Step 1: Write the failing tests**
  - "walks around a wall in one region": `from(a).yardsTo(b)` > straight, and `pathTo(b)` has 1 turn at the wall end.
  - "open ground equals the straight line within one cell".
  - "a closed origin cell gives null".
  - "an unreachable field cell gives null".
  - "chokeTo reads straight + excess × step".
  - "chokePath descends to the choke".
  - "sees is false through a wall and true on open ground".
  - "checkPrecise rejects a stamp mismatch" (message contains "stamp").
  - "checkPrecise rejects a short chokeFields" (message contains "chokeFields").
  - "stops past MAX_SEARCH_CELLS, reports once, answers null".
- [ ] **Step 2: Run `npx vitest run addon/test/regionWalk.test.ts` and check it fails.**
- [ ] **Step 3: Implement** with lazily decoded grid rows (as `cellRegion` does today) and a binary heap reused across calls.
- [ ] **Step 4: Run it again and check it passes.**
- [ ] **Step 5: Commit** with `feat: walk inside a region on the precise grid and fields`.

### Task 6: `createPassages` uses a `RegionWalk`

**Files:**
- Modify: `addon/src/travel/passages.ts`
- Test: `addon/test/passages.test.ts` (existing tests unchanged), and `addon/test/passagesPrecise.test.ts` (new)

**Interfaces:**
- Produces: `createPassages(data: PassagesData, walkPlaces: WorldPos[], walk: RegionWalk | null = null): Passages`.
- With `walk`:
  - **seeds:** `field.yardsToChoke` ?? `walkYards`;
  - **same-region `yardsTo` and `yardsToPlace`:** `field.yardsTo` ?? `walkYards`;
  - **arrival:** `dist + (walk.chokeTo(...) ?? walkYards)`;
  - **`fromPlace` same-region target:** `walk.placeTo` ?? `walkYards`;
  - **`via`:** returns every turn. The first leg is `field.pathTo(firstChoke)`, then each choke, the `trace` between consecutive chokes, and `chokePath(lastChoke, …)` reversed. In the same region it is `field.pathTo(goal)`. The `rest` of a choke stays `end.yards - dist[choke]`; the `rest` of a turn is the next anchor's `rest` plus the polyline yards up to it.
- `Network` keeps the chokeEdges index of each edge, parallel to `edgeTo`.

- [ ] **Step 1: Write the failing tests** in `passagesPrecise.test.ts`:
  - "a wall in the start region raises yardsTo above light";
  - "via lists the grid turns, the chokes, the traces and the end turns with decreasing rest";
  - "same region via is the grid path".
  - `passages.test.ts` must pass unchanged.
- [ ] **Step 2: Run `npx vitest run addon/test/passages.test.ts addon/test/passagesPrecise.test.ts` and check the new tests fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and check it passes.** Everything passes, light expectations included.
- [ ] **Step 5: Commit** with `feat: let passages walk regions precisely`.

### Task 7: Engine aim functions per mode

**Files:**
- Modify: `addon/src/game/engine.ts` (`EngineDeps`, `showArrow`, `advance`), `addon/test/helpers/fakeGame.ts` if it builds deps
- Test: `addon/test/engine.test.ts`

**Interfaces:**
- Produces in `EngineDeps`:
  ```ts
  // Index aimed at after a refresh fetched via (light: pullIndex).
  pull(pos: WorldPos, via: { pos: WorldPos; rest: number }[], goal: WorldPos): number;
  // On a tick, the index once the next aim is in sight (light: index).
  skipAhead(pos: WorldPos, via: { pos: WorldPos; rest: number }[], goal: WorldPos, index: number): number;
  ```
- `showArrow` uses `passedChokes(pos, deps.pull(pos, via, to))`. `advance` uses `passedChokes(pos, deps.skipAhead(pos, via, goal, viaIndex))`.

- [ ] **Step 1: Write the failing tests**
  - "skipAhead moves to the next turn in sight, one per tick, never back";
  - "light deps keep today's aims": the existing engine tests run with `pull: pullIndex` and `skipAhead: (_p, _v, _g, i) => i`.
- [ ] **Step 2: Run `npx vitest run addon/test/engine.test.ts` and check it fails.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and check it passes.**
- [ ] **Step 5: Commit** with `feat: let the engine aim through mode-specific pull functions`.

### Task 8: Package `MinMaxQuest_Precise`

**Files:**
- Create: `precise/MinMaxQuest_Precise_Camelot.toc`, with:
  - `## Interface: 16001`;
  - `## Title: MinMaxQuest Precise`;
  - `## LoadOnDemand: 1`;
  - `## Dependencies: MinMaxQuest`;
  - `## X-License: GPL-3.0`;
  - the file `MinMaxQuest_Precise.lua`.
- Modify:
  - `.pkgmeta`: `move-folders: MinMaxQuest/precise: MinMaxQuest_Precise`;
  - `.gitignore`: `precise/MinMaxQuest_Precise.lua`;
  - `.github/workflows/release.yml`: `git add -f precise/MinMaxQuest_Precise.lua`;
  - `README.md`: a developer note giving the junction command, `mklink /J ...\AddOns\MinMaxQuest_Precise ...\AddOns\MinMaxQuest\precise`.
- Test: `addon/test/preciseData.test.ts`

- [ ] **Step 1: Write the failing tests**
  - "the main TOC never loads precise files": `MinMaxQuest_Camelot.toc` has no line containing `precise`.
  - "the precise TOC is LoadOnDemand and lists its bundle".
  - ".pkgmeta moves precise to MinMaxQuest_Precise".
- [ ] **Step 2: Run them and check they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them again and check they pass.**
- [ ] **Step 5: Commit** with `chore: package the precise data as a load-on-demand addon`.

### Task 9: Setting, loader and routing wiring

**Files:**
- Create: `addon/src/game/precise.ts`
- Modify:
  - `addon/types/wow.d.ts`: `C_AddOns` with `LoadAddOn(name): LuaMultiReturn<[boolean, string | null]>`, nullable, and a global `LoadAddOn` fallback;
  - `addon/src/core/storage.ts`: `CharDb.pathing: "light" | "precise"`, default `"light"`;
  - `addon/src/ui/settings.ts`: `SettingsContext.setPathing(mode: "light" | "precise"): void`, plus the entry `{ id: "Pathing", section: "navigation", label: "pathing", kind: "choice", choices: light/precise }`;
  - `addon/src/core/l10n.ts` (enUS and frFR): `pathing`, `pathingLight`, `pathingPrecise`, `preciseLoadFailed` ("{reason}"), `preciseLightNote` (memory stays until reload), `profilePrecise`;
  - `addon/src/game/routing.ts`: see Interfaces;
  - `addon/src/main.ts`: loads at login when `db.pathing === "precise"`, implements `setPathing`, and passes `routing.pull` and `routing.skipAhead` to the engine;
  - `addon/src/game/commands.ts`: `profileCommand` adds `profilePrecise` (load ms, kB, `preciseFallbacks()`) once precise is loaded.
- Test: `addon/test/routing.test.ts`, `addon/test/gameLua.test.ts`, `addon/test/storage.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // precise.ts
  export interface AddonLoader { load(name: string): { loaded: boolean; reason: string | null }; global(name: string): unknown; clockMs(): number; memoryKb(): number }
  export type PreciseLoad = { ok: true; data: PreciseData; ms: number; kb: number } | { ok: false; reason: string };
  export function loadPrecise(loader: AddonLoader, passages: PassagesData): PreciseLoad; // load "MinMaxQuest_Precise", then checkPrecise
  // routing.ts
  export function passagesFor(data: TravelData, precise: PreciseData | null = null): Passages | null; // one cached Passages per precise identity
  export function graphKey(ctx: TravelContext, knownTaxiNodes: number[], precise: boolean): string;
  // createRouting(..., planFor, precise: () => PreciseData | null = () => null)
  // Routing gains pull(...) and skipAhead(...) with the EngineDeps signatures: pullIndex and identity in light,
  // RegionWalk.sees bounded to the player's region turns + first choke (or the goal in the same region) in precise.
  ```
- **Failure on switch:** chat `preciseLoadFailed` and `db.pathing = "light"`.
- **Failure at login:** chat, light for the session, and `db.pathing` stays `"precise"`.
- **Switching** forces a refresh, and the new `graphKey` rebuilds the graph.
- **Banner:** once precise is loaded, the banner's expiry list also includes `PRECISE.source`, through `expiredRecords` in `ui/banner.ts`. It is informational and never blocks. Test it in gameLua: "an expired precise source shows in the banner and precise keeps running".

- [ ] **Step 1: Write the failing tests**
  - routing: "precise passages change in-region times" and "switching back to light gives light times" (synthetic precise data through the new parameter).
  - gameLua, with `LoadAddOn` stubbed to fail: "switching to precise with the addon missing prints the reason and falls back to light".
  - gameLua, with the stub succeeding and setting `_G.MinMaxQuestPreciseData`: "a stored precise setting loads at login".
  - gameLua: "a precise error is reported once and the arrow keeps the light aim" (stub data with a corrupt field).
  - storage: an old saved DB gets `pathing: "light"`.
- [ ] **Step 2: Run `npm test` and check the new tests fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` and check it passes.**
- [ ] **Step 5: Commit** with `feat: add the Light / Precise pathing setting`.

### Task 10: Real-data precise checks and refresh budget

**Files:**
- Test: `addon/test/precisePaths.test.ts` (real `PASSAGES` + `PRECISE` in Node) and `addon/test/preciseLua.test.ts` (wasmoon, real bundles)
- Modify: `addon/src/travel/regionWalk.ts` (`MAX_SEARCH_CELLS` set to the measured largest region × 1.5), `tools/gen-passages/emit.ts` (report lines)

- [ ] **Step 1: Write the tests**
  - Real data, in Node:
    - "Darkshire to (-11161, -2709) lists turns, and every turn of the first leg is in sight of the next";
    - "precise changes a fly-or-walk choice because of in-region relief": find one case with a script over the TRAVEL places and write its coordinates in the test;
    - "Ironforge inside still finds a region and a path out".
  - wasmoon, real bundles: a panel of 30 positions. It includes the town flight masters of each continent and the largest region of each continent, read from the report.
    - Each position runs one light and one precise refresh-equivalent (`timeTo` over the fakeGame targets plus `walkVia`).
    - Expect precise − light ≤ 5 ms in median and ≤ 16 ms at worst.
    - The test also logs the Lua memory after the panel, which must stay ≤ 15 MB.
- [ ] **Step 2: Run them.** Run `npx vitest run addon/test/precisePaths.test.ts addon/test/preciseLua.test.ts`. Expected: they pass, or they show which budget fails. If a budget fails, stop and report to the user.
- [ ] **Step 3: Write the numbers.** Copy the measured median, worst and memory into the report's Precise section.
- [ ] **Step 4: Commit** with `test: check precise pathing on real data and its refresh budget`.

### Task 11: Routes built with precise walks

**Files:**
- Modify: `tools/route-builder/model/world.ts:541` and `tools/route-builder/sim/simulate.ts:131`, which call `passagesFor(travel, PRECISE)`, with `PRECISE` imported from `addon/precise/data.ts`
- Regenerate: `data/routes/*.lua`, `data/routes/report.md`

- [ ] **Step 1: Check the routes still pass.** Run `npm test -- addon/test/routeData.test.ts` (and any route-builder unit tests). Expected: PASS.
- [ ] **Step 2: Regenerate the routes.** Run `npm run gen:routes` in the background, about 1 h. Expected: new routes and report. Compare the total time with the previous report, and note the difference in the commit body.
- [ ] **Step 3: Run `npm test` and check it passes.**
- [ ] **Step 4: Commit** with `chore: regenerate routes with precise walks and the hearthstone fix`.

### Task 12: README and in-game measurement

**Files:**
- Modify: `README.md` (Features, Requirements, in-game checklist), `data/passages/report.md` (in-game numbers)

- [ ] **Step 1: Update the README.**
  - Features gets a Pathing setting entry: what Precise does (the arrow follows every turn, real in-region walk times), and its measured costs from the report.
  - Features also gets the hearthstone line: the walk from the inn follows the passages.
  - Requirements: the `MinMaxQuest_Precise` folder ships with the addon, still without SPF in game.
  - In-game checklist: one line for precise, one for the hearthstone.
- [ ] **Step 2: In-game measurement, by the user.** Ask the user to switch to Precise in game, walk a few zones, run `/mmq profile`, and paste the output. Write the load ms, kB and refresh ms into the report and the README. If an in-game number is over budget, stop and report.
- [ ] **Step 3: Run `npm test`, then commit** with `docs: document precise pathing and its measured costs`.

## Revision 2026-11-29: grid only (user decision after the Task 4 gate)

Fields measured 147 MB against a 4 MB budget; the grid alone is 1.6 MB. Spec §12 is binding and overrides the field and trace parts of every task.
- **Task 3b (new):** remove field baking (`chokeFields`, `placeFields`, `regionBoxes`) from `tools/gen-passages/precise.ts`, `bake.ts` and `PreciseData`; keep the grid, `falseShortcuts` and `unreachableChokes`. Explain the 52,788 false shortcuts (level merging or a cell-snapping artifact of the metric) and fix the cause; bring unreachable chokes to 0 or list each remaining one with its reason in the report.
- **Task 4:** grid only. The WIP from the failed gate is saved in the SDD workspace (`task-4-wip.patch`, `task-4-wip-untracked.tar`). Regenerating `passages.ts` in the same run is expected; only its `verifiedOn`/`expiresOn` may change.
- **Task 5:** `RegionWalk` keeps `from(pos, region)` (`RegionField`: `yardsTo`, `yardsToChoke`, `pathTo`) and `sees`; drop `chokeTo`, `placeTo`, `chokePath`, `trace`, `FIELD_CACHE` and the field tests.
- **Task 6:** seeds and same-region yards from the field; other-region arrival and `fromPlace` stay light; `via` = `field.pathTo(firstChoke)`, the chokes, then the goal (same region: `field.pathTo(goal)`). No `Network` edge index.
- **Task 7:** in precise mode, entering a new region re-fetches `via` within the same tick budget.
