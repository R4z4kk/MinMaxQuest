# MinMaxQuest

**One clean, fast quest guide for WoW: Forever.** An arrow that takes you exactly where you need to go, a to-do list sorted by real travel time, and dungeon / raid access tracking, in a single window.

> **Beta.** Precomputed level 1-60 routes, Completion and Access tabs all work today. Feedback from play is welcome.

## Latest update

**0.2.0-beta.2**: first working beta, with everything from 0.2.0-beta.1 (which did not load in game) plus:
- **Base (from beta.1):** a full level 1-60 route in the Quest tab with dungeon return trips and Re-sync; the BetterBags-style window; the Access tab (attunements, keys, Track in route); Completion sub-tabs Proximity, Zone and Log; an arrow that loops through spawn points and leads you to your corpse; the quest item button, the eye button, English or French.
- **Fixes:** the addon loads (a WoW Lua limit), the Access tab no longer blocks the tabs, the quest item button uses its item through a macro (Nagmara's Vial included) with ActionButtonUseKeyDown on, the arrow texture ships in the package.
- **Access:** only real unlocks are listed (Seal of Ascension moved to the keys); click an entry or a line to focus its quest.
- **Travel:** auto-fly to the furthest flight master you know on the way, quests inserted at the spawn nearest to you, teleporters, and walks that follow real paths (Shortest Path Forever's walking times), with an optional trip check through Shortest Path Forever when it is installed.
- **Professions:** herbs, ores, skins, fish, cloth and crafted goods are gathered, crafted or bought at the Auction House instead of farmed from mobs.
- **Map:** numbered quest pins with ! and ? badges, and farm areas for kill and collect objectives.
- **Window:** the Quest tab hides at the maximum level, and a lighter background.

## Why MinMaxQuest

- **No more map clutter.** Only your current step and the next one are shown on the map, not every possible drop location.
- **Real travel time, not straight lines.** Targets are sorted by how long it actually takes to get there, counting flight paths, boats and your hearthstone.
- **One addon instead of three.** You get guidance, a completion list and access tracking in one window.

## Features

### Window
- A single window with four tabs: **Quest**, **Completion**, **Access** and **Group**.
- 320 × 480 on every tab at 100 %. Drag the grip at the bottom-right corner (of the window or of the Settings panel), or pick a **Size** in Settings › Display (90, 100, 115, 130 or 150 %), to zoom the whole window, text included, from 80 to 150 %. The size is saved account-wide and the window's top-left corner stays in place.
- **Text size** in Settings › Display (90, 100, 110 or 120 %, 100 % by default, saved account-wide) resizes the text of the window, the Settings panel and the dialogs live, on top of the size, without changing the window's dimensions.
- At the maximum level the Quest tab is hidden and the window opens on Completion, also when you ding with the Quest tab open.
- The window and the last opened tab are remembered across sessions.
- **Gear button** (top right): opens the **Settings** panel beside the window, sections on the left and their settings on the right. Click the gear again, the ×, or press Escape to close it.
  - **Route:** include elites, include dungeons, show grey quests, max quest level (off, -1, -2, -3).
  - **Navigation:** auto-fly at flight masters, Blizzard map waypoint, lock arrow.
  - **Display:** language, size, text size, background opacity (60, 75, 85, 94 or 100 %, 94 % by default, saved account-wide), and a **Reload** button when the language change needs it.
  - The footer reminds you of `/mmq help`.
- **Eye button** left of the gear (a silver eye matching the gear): hides the window, the arrow, the quest item button and the map and minimap pins together, and pauses automatic flying. `/mmq` brings them back. The hidden state is saved per character.
- Dark indigo panel with a soft lavender glow at the top, a thin lavender edge and a muted gold accent, matching BetterBags Next. The window and the Settings panel fade in when they open and fade out when they close. The title and section headers use the game's Friz Quadrata font; the rest uses a narrow font.
- Sections have a header with a count and a thin line to the edge. Rows start with a small gold-bordered type icon: pick up (!), turn in (?), kill, collect, fly, hearthstone, done (check) or in progress (»).
- The zone picker, the skip dialog and the build banner use the same palette.
- **Right-click a quest row** (a Completion row, a Next row, the current step or a Group tab quest) to open that quest in the world map's quest log: the map opens on the quest's zone and shows the quest's details, through Blizzard's own quest title so the map stays usable in combat. If the map's quest log panel is collapsed, the quest's header in Blizzard's objective tracker is used instead. A chat line explains when it can't: the quest is not in your log, you are in combat, or the controller UI is on (open the log with your controller then).
- Available in English and French. The **Language** row in Settings › Display (Auto, English, Français) is saved account-wide; Auto follows the game client. A **Reload** button appears when a change needs a UI reload. Quest, NPC and zone names always follow the game client language.

### Guide arrow
- **What it points to:** quest givers, quest items, objects and mob areas, with the distance and the quest name as white text under the arrow (plus the step for pick up, turn in, buy, craft or fish).
- **Kill and collect objectives:** it walks a loop through the spawn points around the chosen area (up to 25 within 250 yards), nearest first, and moves on to the next waypoint within 25 yards. The loop repeats until the objective is done, in the Quest and Completion tabs. The map and minimap pins follow the current waypoint. It doesn't send you to a single spot.
- **One-time spots:** when an objective has no more spots than its count needs (for example 8 buildings to blow up for 8 credits), a spot where the count went up within 60 yards of you is skipped until the quest leaves your log, also after a reload. If every spot is skipped while the objective is still open, they all come back.
- **Many spawn locations:** it targets the closest group (in the Quest tab, the route's own group) and shows "+N other spots" for the rest, unless another group is on the way (see Targeting).
- **Objectives:** it follows them in quest log order, honouring QuestieDB ordering hints.
- **Moving it:** drag it with the left mouse button while it is unlocked (the default on a new character). The position is saved. Tick **Lock arrow** in Settings › Navigation (or `/mmq arrow lock`) to freeze it; a locked arrow lets clicks through. `/mmq arrow move` unlocks it. No frame is ever drawn around it. An unlocked arrow with no target stays hidden until you untick **Lock arrow** or use `/mmq arrow move`, which also shows everything again.
- **Quest item button:** when the arrow's quest has a usable item in your bags (the item the quest giver hands you, then the items the quest requires), a square button with its icon, count, cooldown and tooltip appears to the right of the arrow. It goes away once the quest only needs turning in. Click it to use the item (on release). Works in the Quest and Completion tabs. It is movable on its own: click and drag the icon while the arrow is unlocked, out of combat; its position is saved per character. **Lock arrow** locks it too. A change asked for in combat (new item, lock) is applied when combat ends.
- **Corpse run:** while dead at your body the arrow hides, silently. Once you release as a ghost it points to your corpse, overriding every other target. If the corpse position is unknown it hides and says so once.
- **Inside a dungeon:** the game gives addons no position there, so the arrow shows no direction. It shows the dungeon name and how many of its quests are complete ("The Deadmines: 1/3 quests, see the Group tab"). Once you are outside again, the guide picks up where it left off.
- **When it hides:** in raids and battlegrounds, during flights, and when there is no target.
- **Performance:** at most 30 updates per second. Route refreshes are batched: at most one every 2 seconds, skipped while standing still or flying, and immediate when an objective changes.

### Targeting
- **Automatic by default:** the nearest useful step is chosen for you. That can be picking up a quest, an objective or a turn-in.
- **Mobs on the way:** when a kill or collect objective has several spawn groups and the usual one is not on the way to any of the next 3 targets (Completion) or the next route steps shown (Quest), a group that is (at most 10 seconds out of the way, for example the same mobs at a cave with a quest item inside) is farmed instead, if it is at most 1 minute farther. Steps are not merged or reordered.
- **Pick up first (Completion):** when the arrow heads to an objective or turn-in area and a quest you can take has objectives in that same area, the arrow goes to its giver first if that costs at most 1 minute, so you only go there once. Not with a full quest log.
- **Only quests you can take:** level, race, class, faction, prerequisites and exclusive quests are all taken into account.
- **Travel:** the route goes through flight masters, boats, teleporters (for example Darnassus ⇄ Rut'theran) and your hearthstone when that is faster (the hearthstone only when it saves at least about 5 minutes, or 15 minutes in Completion). The arrow then says "Go to the flight master", "Take the boat", "Take the portal" or "Use Hearthstone". Once aboard a boat or zeppelin under way, it reads "On the boat" with no arrow or distance instead of sending you back to the dock.
- **Profession items are never farmed from mobs:** for herbs, ores, skins, fish, cloth and crafted goods a quest needs, the arrow goes to the herb or mining nodes (or the creatures to skin) when you have the gathering profession, reads "Craft X ×N" or "Fish X ×N" and moves on to the next target when you have the crafting profession or Fishing (a pinned quest keeps it: the arrow then shows only that label), and otherwise reads "Buy X ×N at the Auction House" and points to the nearest auctioneer of your faction. With no auctioneer reachable, the step keeps its quest objective and a chat line says so once. Other trade goods (mob meat, hearts, eyes...) are farmed as before. Professions are read from your known spells; the level is not checked.
- **Items in your bank come first:** when a quest item you still need is in your bank (any item, not only profession goods), the arrow reads "Withdraw X ×N from the bank" and points to the nearest banker of your faction. N is what you still need, capped by what the bank holds. Once the items are in your bags, the usual step (Auction House, gathering, crafting or farming) covers only what is still missing. With no bank reachable, the step keeps its quest objective and a chat line says so once.
- **Travel times:** walking or mount speed is assumed from your level: on foot below 40, mount at 40, epic mount at 60.
- **Walking follows real paths:** walks between flight masters, docks and teleporters use walking distances precomputed on the game terrain by Shortest Path Forever, so mountains and enclosed zones (Mount Hyjal) are no longer crossed in a straight line. A walk from or to any other point is never estimated shorter than the real path between the nearest of those places, and places with no walking path between them are only reached by flight, boat or teleporter.

### Completion tab
- Lists every quest you can still do, at any level, and keeps working past level 60.
- Three sub-tabs under the main tabs choose the mode: **Proximity**, **Zone** and **Log**.
- **Proximity** mode covers the current zone and neighbouring zones (same continent, within about 300 yards of it), sorted by real travel time. Quests without a known zone are left out; with no zone known for your position, the list stays empty.
- **Zone** mode opens on your current zone: clicking the **Zone** sub-tab, logging in and entering a new zone all bring it back there (an unknown zone, such as an instance, keeps the last one). The zone picker (only shown in this mode) lets you look at any other zone: your current zone comes first, marked », then the others by name, each with its completion percentage.
- **Log** mode only targets quests already in your quest log: objectives and turn-ins, sorted by travel time. No new quests; the grey, elite and dungeon filters and the zone are ignored.
- In **Log** mode the header is one compact block: the quest log count over its maximum, centred at the top (the maximum is read from the game; if the game doesn't give it, the count is shown alone and a chat message says so once), the current step with its objective (for example "Kobold Vermin 3/10", or "Go to the flight master" followed by the quest it leads to) and **Skip** next to the step.
- **Dungeon objectives:** a mob or object found only inside a dungeon (Edwin VanCleef in The Deadmines) is shown in every mode, with its objective, and the arrow points to the dungeon entrance, as Questie does. A dungeon with no known entrance is reported once in chat.
- Targets without a place (craft, fish) show "—" as their time and come last.
- Targets are grouped in sections: **To turn in**, **Objectives** and **To pick up** (empty sections are hidden; counts are totals), each sorted by estimated travel time.
- The row the arrow points to is highlighted with » and always stays visible, even in a long list. **Skip** and the **Pinned · ×** unpin button sit in a strip under the header (in Log mode, **Skip** moves next to the current step).
- **Click a row to focus that quest:** the arrow targets it until you turn it in or click the row again (or **Pinned · ×**).
- Progress counters for the zone and in total. They count the quests Completion can suggest you, at any level: quests of your race and class, without repeatable quests, quests that need a reputation, a profession or a spell, and quests blocked on Forever. Once you do one of two mutually exclusive quests, the other leaves the count, so a zone can reach 100%.
- **Filters** in Settings › Route: grey quests show when **Show grey quests** is ticked (the default), elite quests only when **Include elites** is ticked, and quests sorted under a dungeon or raid only when **Include dungeons** is ticked. Quests you can't take yet are never shown.
- Repeatable quests and holiday or event quests (Darkmoon Faire, Winter Veil, Lunar Festival...) are never suggested, in Completion or in the route. At max level, cloth donation quests are hidden too.

### Access tab
- Lists what your faction has to unlock (26 entries in total: 21 for the Alliance, 20 for the Horde) in three collapsible sections (**Raids**, **Keys**, **Misc**), each header showing done / total. Dungeons that need no key are not listed.
- **Door keys:** besides Attune's keys, the Key to Searing Gorge (Alliance), the Workshop Key (Gnomeregan), the Prison Cell Key (Blackrock Depths), the Key to the City (Stratholme), the Viewing Room Key (Scholomance), and the Crescent, Gordok Courtyard and Gordok Inner Door keys (Dire Maul), each with the mob, chest or quests that give it.
- Each entry has an icon (done, in progress, untouched) and shows its level range, or a small gold progress bar once started. Click it to expand its steps: done steps are struck through and greyed, the current one is marked ».
- **Click to focus:** expanding an entry focuses its first unfinished quest, collapsing it or expanding another entry releases the focus; click a quest step to focus or release it. The focused name is shown in gold.
- **Steps:** quests (names from the game client), items, "Reach level N", Kill / Talk to / Use with the NPC or object name, reputation and profession steps.
- **Progress:** quests turned in or in your log, items in your bags with their count, level and reputation earned. A step that can't be checked counts as done once a later step is.
- **Track in route:** tick it to insert the entry's quests into your route at the cheapest spot, without duplicates.
- **Not open yet:** Molten Core is greyed out and can't be selected, focused or tracked, because it is not open on WoW: Forever yet. Its attunement is kept out of the route and the Completion list, and hovering the entry says why. The status is re-checked against Blizzard's notes after the December 9 raid opening.
- The list scrolls with the mouse wheel. Entry names follow MinMaxQuest's language (English, French); quest, NPC, object and item names follow the game client.
- Data comes from the [Attune](https://warcraftratings.com) addon, cross-checked and completed with QuestieDB; door keys are checked against cmangos classic-db and the game's lock data (see Credits).

### Group tab
- **Dungeons:** each dungeon you hold quests for, with those quests under it (✓ once complete). Scarlet Monastery, Dire Maul, Blackrock Spire and Stratholme cover all their wings, and WoW: Forever's own dungeons are included.
- **Elite quests:** the group quests in your log that are not dungeon quests (an elite to kill in QuestieDB, or tagged Group or Elite by the game).
- **LFG button** on each dungeon and elite quest:
  - left-click opens the game's group finder on the Browse tab and searches with that dungeon's filters (all its wings), or with the quest zone's "Quests & Zones" filter for an elite quest. If the finder stays on another tab, the search runs when you open Browse;
  - right-click writes a ready message in the chat box ("LFG The Deadmines: …" or "LFG <quest> (<zone>)"). Nothing is sent: pick the channel and press Enter;
  - with no group finder filter for the zone, or in combat, the button only writes the message.
- The game does not let addons create a group finder listing, so the tab searches but never lists you.
- **Inside a dungeon:** the tab opens by itself. That dungeon comes first, with each quest's objectives and their counts from the quest log ("Defias Pillager slain: 3/10"), shown in green once done. With [OpenMap](https://github.com/openmap-world/openmap) installed, the LFG button is replaced by a **Map** button that opens OpenMap's map of the dungeon (out of combat).
- **OpenMap card (optional):** with OpenMap installed, its dungeon card gets a MinMaxQuest section that lists the quests and objectives of the dungeon you are in.
- Click a quest to focus or release it, right-click to open it in the quest log. Both sections collapse and the list scrolls with the mouse wheel.
- Group finder activities come from the game's GroupFinderActivity data (wago.tools, dated, see Data and safety).

### Quest tab
- Precomputed routes from level 1 to 60, by faction and starting zone. The arrow follows your current route step.
- **Quests first:** a route only grinds when no quest nearby is worth more than killing mobs. A short quest counts with the follow-ups it unlocks (a delivery that opens a big report). Quests 5 or more levels above you (red) are never routed, and a quest whose item drops from an elite counts as an elite quest.
- Sections: **Current step** and **Next** with step icons, then **Dungeons** as a collapsible section.
- **Current step:** what to do now, with the objective progress (for example 6/10) and a **Skip** button.
- **Next:** the following step with its distance, plus the two steps after it.
- **Click a Next row to focus its quest** (the arrow targets it, shown in gold); click it again, or the current step, to go back to the route.
- **Footer:** your level, the step number out of the route total, and the estimated time left.
- **Variants** (Settings › Route): include elite quests, include dungeons, and a max quest level (only quests at least X levels below yours, off by default).
- **Quests started by a looted item** (a book, a letter, a rare mob's trophy) are routed when worth it: the step reads "loot X to start it" and the arrow loops through the mobs or objects that drop it. Drop rates come from QuestieDB, else the cmangos loot tables (an assumed rate when unknown), and kills made on the same mobs for other quests count toward the drop, so the loot step comes after them. Drops that would take more than about 40 kills (below 4 %), and items dropped by rare mobs, are left out. The step is done once the quest is in your log.
- **Done steps are skipped:** quests you already did or turned in never show up.
- **Closer steps first:** when the current step is more than 2 minutes away and one of the next 15 steps is at least 1 minute closer, or when the current step can't be done yet (level too low, quest log full, quest objectives not done for a turn-in), the arrow points to that closer step. When the current step is near, a pick-up, objective or turn-in among the next 15 steps that is closer and on the way (at most 10 seconds out of the way) goes first, so a turn-in next to you or the mobs you stand among are not left for later. Kill and collect objectives count from their spawn nearest to you. The current step stays the same and the route picks up again once it is done.
- **Off-route banner:** if your level is far from what the route expects, a banner says so and a **Re-sync** button puts you back on the right step.
- **Steps your character can't do** (wrong race or class, exclusive quest already taken, missing prerequisite) are removed, with a single chat line saying how many.
- **Skipped travel and grind steps** stay skipped: `/mmq unskip` only brings back quests.
- **Access entries:** tracked Access tab entries have their quests inserted into the route.
- **Dungeons:** a named list with one checkbox per dungeon that has a return trip. Tick one to add its return trip to the route. All are unticked by default.
- **Active mode:** the arrow follows whichever of the Quest or Completion tabs you opened last.
- **Dungeons** is a section you open with a click, closed by default. Variants, auto-fly, the Blizzard map waypoint and the arrow lock are in the Settings panel, also reachable at the maximum level.
- **At the maximum level** the Quest tab is hidden: the window opens on Completion instead.
- If the route files are missing or can't be read, a message says so and offers a button to open the Completion tab.

### Quest log pin
- A small pin button next to each quest in the Blizzard quest log.
- Click it and MinMaxQuest guides you to that quest, even if the filters would hide it. A **Pinned** tag shows in the window.
- Click it again, or the × in the window, to go back to automatic targeting.
- A pinned quest is unpinned automatically once it is turned in.

### Skip
- **Skip** any step from the window or with `/mmq skip`.
- If the quest opens a chain, a dialog lists the follow-ups and the XP you would lose, and you confirm or cancel.
- `/mmq skipped` lists skipped quests and `/mmq unskip <id>|all` brings them back.

### Flight paths
- The flight paths you know are recorded when you talk to a flight master and used for routing.
- **Auto-fly:** open the flight map and you take off to the right destination.
  - Hold **Shift** to stay on the ground.
  - Turn it off in Settings › Navigation.
  - If the destination isn't reachable from there, you get a message and nothing happens.
- **Shortest Path Forever (optional):** if it is installed, MinMaxQuest asks it for the time of the trip to the current target. When the arrow would send you walking and the best other way (flight master, boat or portal) is faster than Shortest Path Forever's walk, or Shortest Path Forever finds no walk to a target more than 100 yards away, the arrow points to that other way instead. Without it, or in combat or during a loading screen, nothing changes.

### Map
- World map pins for the current and next step only: gold teardrop pins in the game's quest yellow, numbered 1 (current) and 2 (next), with a dark outline and a drop shadow.
- The current step's pin is bigger and has a pulsing halo.
- A small "!" (quest to pick up) or "?" (quest to turn in) badge at the pin's top-right; the number stays.
- A minimap pin for the current step, with a tooltip.
- **Farm area** for a kill or collect objective with 3 or more spawn points: on the world map, a dashed gold outline hugging the spawn points, a soft glow on each spawn point and a "Name x/y" label with the objective progress; on the minimap, the soft glows only. Not a circle.
- Optional native Blizzard waypoint (Settings › Navigation). A waypoint you placed yourself is never cleared or replaced.

### Data and safety
- Quest, NPC, object and item data come from **QuestieDB**, which is required.
- **Travel and group finder data:** flight paths, boats, teleporters, flight times, walking distances and group finder activities are versioned and dated. A banner warns you, without blocking anything, when the data was built for another game build or has expired.
- **Errors:**
  - every feature is isolated: an error disables only that feature, with a single chat message;
  - QuestieDB read errors are reported.
- **No taint:** nothing is created during combat, and Blizzard functions are only hooked securely.

## Commands

| Command | Action |
|---|---|
| `/mmq` | Show / hide the window, the arrow and the quest item button together |
| `/mmq help` | List all commands |
| `/mmq targets` | Print the current targets |
| `/mmq q <id>` | Show a quest's info |
| `/mmq chain <id>` | Show a quest chain |
| `/mmq pin <id>` / `/mmq unpin` | Force a quest / back to automatic (`/mmq pin` alone also unpins) |
| `/mmq skip [confirm]` | Skip the current step |
| `/mmq skipped` / `/mmq unskip <id>\|all` | List / re-activate skipped quests |
| `/mmq arrow move` / `lock` / `test` | Unlock, lock or test the arrow |
| `/mmq debug build <n>` | Simulate a build mismatch (shows the banner) |
| `/mmq debug prof` | Show refresh timings |

## Requirements

- WoW: Forever (Interface 16001)
- [QuestieDB](https://github.com/Questie/QuestieDB)
- Optional: [Shortest Path Forever](https://github.com/cjber/shortest-path-forever), for trip checks on walks
- Optional: [OpenMap](https://github.com/openmap-world/openmap), for the dungeon map button and the quest section on its dungeon cards

## Roadmap

- Daily data refresh and automatic releases.
- Class quests are not planned for now.

## Development

- **Source:** TypeScript compiled to a single Lua 5.1 file with TypeScriptToLua.
- **Build and test:** `npm ci` then `npm test`. This compiles `build/MinMaxQuest.lua` and runs the unit tests plus the compiled addon in a Lua VM.
- **Release:** every merge to `main` uploads an alpha to CurseForge and Wago. Push a tag `vX.Y.Z` for a release, or `vX.Y.Z-beta.N` / `vX.Y.Z-alpha.N` for a test version. CI packages the addon and uploads it to CurseForge, Wago and GitHub Releases.

## Credits and license

MinMaxQuest is free software under the **GPL-3.0** license.

- Travel graph, teleporters and precomputed walking distances from [Shortest Path Forever](https://github.com/cjber/shortest-path-forever) (GPL-3.0), including flight timings from InFlight (MIT) and road weights from Polestar by Fitz (used with permission); teleporter destinations from [cmangos classic-db](https://github.com/cmangos/classic-db) (GPL-3.0)
- Optional trip estimate through the public API of [Shortest Path Forever](https://github.com/cjber/shortest-path-forever) when it is installed
- [HereBeDragons](https://github.com/Nevcairiel/HereBeDragons) (BSD) for map pins
- Quest data from [QuestieDB](https://github.com/Questie/QuestieDB); route objective counts and starter item drop rates from [cmangos classic-db](https://github.com/cmangos/classic-db) (GPL-3.0)
- Profession data (gathering nodes, skinning and fishing loot, crafts, cloth, auctioneers, bankers) built from QuestieDB, [cmangos classic-db](https://github.com/cmangos/classic-db) (GPL-3.0) and wago.tools DB2 tables (game data (c) Blizzard Entertainment)
- Access entries imported from [Attune](https://warcraftratings.com) by CixiDelmont (version 16001-46). Attune declares no license; its data is reused with credit. Door keys checked against [cmangos classic-db](https://github.com/cmangos/classic-db) (GPL-3.0) and the wago.tools Lock table

Source code and issues: https://github.com/R4z4kk/MinMaxQuest
