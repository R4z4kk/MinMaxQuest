# MinMaxQuest

**One clean, fast quest guide for WoW: Forever.** An arrow that takes you exactly where you need to go, a to-do list sorted by real travel time, and dungeon / raid access tracking, in a single window.

> **Beta.** Completion, Access and Group tabs work today; the Quest tab (precomputed level 1-60 routes) is turned off for now. Feedback from play is welcome.

## Latest update

**0.2.0-beta.3**: everything since 0.2.0-beta.2:
- **New Group tab:** dungeon and elite quests with a group finder button, and a dungeon mode that shows quest objectives on OpenMap's dungeon map.
- **Completion:** now the second tab; Zone mode opens on the current zone with each zone's completion percent; compact Log mode header; in-instance objectives point at the dungeon entrance; elite and dungeon quests follow Settings › Route › Include elites / Include dungeons, and grey quests have their own setting.
- **Right-click a quest row:** opens the quest log on that quest and shows its details.
- **Route:** quests first instead of grinding, quests picked up when their objectives share the next area, farming on the way, item-started quests from mob loot, banked quest items withdrawn before buying or farming, nearest auctioneer, smarter aim at nearby steps.
- **Window:** Settings panel behind the gear, live text size and window zoom, BetterBags Next look with fades, quest name only under the arrow, quest item hidden once only the turn-in is left.
- **Access:** door keys Attune lacks are listed; Molten Core stays unselectable while the raid is closed.
- **Data:** updated for client build 1.60.1.71427, which removes the outdated-data warning.

## Why MinMaxQuest

- **No more map clutter.** Only your current step and the next one are shown on the map, not every possible drop location.
- **Real travel time, not straight lines.** Targets are sorted by how long it actually takes to get there, counting flight paths, boats and your hearthstone.
- **One addon instead of three.** You get guidance, a completion list and access tracking in one window.

## Features

### Window
- A single window with three tabs: **Access**, **Completion** and **Group**. It opens on Completion, in Proximity mode.
- **Free width and height:** drag the grip at the bottom-right corner, up or down to change the height only, sideways or diagonally to change the width too, from 260 × 280 to 640 × 800 (320 × 480 by default). The text keeps its size: a shorter window shows fewer quests and the rest scrolls with the mouse wheel; a narrower one cuts long names. The same size is used on every tab and saved account-wide, and the window's top-left corner stays in place.
- **Size** in Settings › Display (80, 90, 100, 115, 130 or 150 %, 100 % by default, saved account-wide) zooms the whole window and the Settings panel, text included.
- **Text size** in Settings › Display (90, 100, 110 or 120 %, 100 % by default, saved account-wide) resizes the text of the window, the Settings panel and the dialogs live, on top of the zoom, without changing the window's dimensions.
- The window and the last opened tab are remembered across sessions.
- **Gear button** (top right): opens the **Settings** panel beside the window, sections on the left and their settings on the right. Click the gear again, the ×, or press Escape to close it.
  - **Route:** include elites, include dungeons, show grey quests, max quest level (off, -1, -2, -3).
  - **Navigation:** auto-fly at flight masters, Blizzard map waypoint, lock arrow.
  - **Display:** language, size, text size, background style (**Night** by default, or **Layers**), background opacity (45, 60, 75, 85 or 100 %, 75 % by default), and a **Reload** button when the language change needs it. Style and opacity apply at once and are saved account-wide.
  - The footer reminds you of `/mmq help`.
- **Eye button** left of the gear (a silver eye matching the gear): hides the window, the arrow, the quest item button and the map and minimap pins together, and pauses automatic flying. `/mmq` brings them back. The hidden state is saved per character.
- Modern see-through panel with rounded corners, a soft shadow and a muted gold accent. **Night** is a plain anthracite; **Layers** is darker and sets each section on its own violet block. Only the background is see-through: text and icons stay solid, with a thin shadow so they read over bright ground. The window and the Settings panel fade in when they open and fade out when they close. The title and section headers use the game's Friz Quadrata font; the rest uses a narrow font.
- Sections have a header with a count. Rows light up under the mouse, the active one stays lit, and each starts with a type icon: pick up (!) and turn in (?) in yellow, kill in red, collect in green, fly, hearthstone, done (check) or in progress (»).
- The zone picker, the skip dialog and the build banner use the same style; the zone picker is always opaque.
- **Right-click a quest row** (a Completion or Group row) to open that quest in the world map's quest log: the map opens on the quest's zone and shows the quest's details, through Blizzard's own quest title so the map stays usable in combat. If the map's quest log panel is collapsed, the quest's header in Blizzard's objective tracker is used instead. A chat line explains when it can't: the quest is not in your log, you are in combat, or the controller UI is on (open the log with your controller then).
- Available in English and French. The **Language** row in Settings › Display (Auto, English, Français) is saved account-wide; Auto follows the game client. A **Reload** button appears when a change needs a UI reload. Quest, NPC and zone names always follow the game client language.

### Guide arrow
- **What it points to:** quest givers, quest items, objects and mob areas, with the distance and the quest name as white text under the arrow (plus the step for pick up, turn in, buy, craft or fish).
- **Kill and collect objectives:** it walks a loop through the spawn points around the chosen area (up to 25 within 250 yards), nearest first, and moves on to the next waypoint within 25 yards. The loop repeats until the objective is done. The map and minimap pins follow the current waypoint. It doesn't send you to a single spot.
- **One-time spots:** when an objective has no more spots than its count needs (for example 8 buildings to blow up for 8 credits), a spot where the count went up within 60 yards of you is skipped until the quest leaves your log, also after a reload. If every spot is skipped while the objective is still open, they all come back.
- **Many spawn locations:** it targets the closest group and shows "+N other spots" for the rest, unless another group is on the way (see Targeting).
- **Objectives:** it follows them in quest log order, honouring QuestieDB ordering hints.
- **Moving it:** drag it with the left mouse button while it is unlocked (the default on a new character). The position is saved. Tick **Lock arrow** in Settings › Navigation (or `/mmq arrow lock`) to freeze it; a locked arrow lets clicks through. `/mmq arrow move` unlocks it. No frame is ever drawn around it. An unlocked arrow with no target stays hidden until you untick **Lock arrow** or use `/mmq arrow move`, which also shows everything again.
- **Quest item button:** when the arrow's quest has a usable item in your bags (the item the quest giver hands you, then the items the quest requires), a square button with its icon, count, cooldown and tooltip appears to the right of the arrow. It goes away once the quest only needs turning in. Click it to use the item (on release). It is movable on its own: click and drag the icon while the arrow is unlocked, out of combat; its position is saved per character. **Lock arrow** locks it too. A change asked for in combat (new item, lock) is applied when combat ends.
- **Corpse run:** while dead at your body the arrow hides, silently. Once you release as a ghost it points to your corpse, overriding every other target. If the corpse position is unknown it hides and says so once.
- **Inside a dungeon:** the game gives addons no position there, so the arrow shows no direction. It shows the dungeon name and how many of its quests are complete ("The Deadmines: 1/3 quests, see the Group tab"). Once you are outside again, the guide picks up where it left off.
- **When it hides:** in raids and battlegrounds, during flights, and when there is no target.
- **Performance:** at most 30 updates per second. Route refreshes are batched: at most one every 2 seconds, skipped while standing still or flying, and immediate when an objective changes.

### Targeting
- **Automatic by default:** the nearest useful step is chosen for you. That can be picking up a quest, an objective or a turn-in.
- **Mobs on the way:** when a kill or collect objective has several spawn groups and the usual one is not on the way to any of the next 3 targets, a group that is (at most 10 seconds out of the way, for example the same mobs at a cave with a quest item inside) is farmed instead, if it is at most 1 minute farther. Steps are not merged or reordered.
- **Pick up first (Completion):** when the arrow heads to an objective or turn-in area and a quest you can take has objectives in that same area, the arrow goes to its giver first if that costs at most 1 minute, so you only go there once. Not with a full quest log.
- **Only quests you can take:** level, race, class, faction, prerequisites and exclusive quests are all taken into account.
- **Travel:** the route goes through flight masters, boats, teleporters (for example Darnassus ⇄ Rut'theran) and your hearthstone when that is faster (the hearthstone only when it saves at least about 15 minutes). The arrow then says "Go to the flight master", "Take the boat", "Take the portal" or "Use Hearthstone". Once aboard a boat or zeppelin under way, it reads "On the boat" with no arrow or distance instead of sending you back to the dock.
- **Profession items are never farmed from mobs:** for herbs, ores, skins, fish, cloth and crafted goods a quest needs, the arrow goes to the herb or mining nodes (or the creatures to skin) when you have the gathering profession, reads "Craft X ×N" or "Fish X ×N" and moves on to the next target when you have the crafting profession or Fishing (a pinned quest keeps it: the arrow then shows only that label), and otherwise reads "Buy X ×N at the Auction House" and points to the nearest auctioneer of your faction. With no auctioneer reachable, the step keeps its quest objective and a chat line says so once. Other trade goods (mob meat, hearts, eyes...) are farmed as before. Professions are read from your known spells; the level is not checked.
- **Items in your bank come first:** when a quest item you still need is in your bank (any item, not only profession goods), the arrow reads "Withdraw X ×N from the bank" and points to the nearest banker of your faction. N is what you still need, capped by what the bank holds. Once the items are in your bags, the usual step (Auction House, gathering, crafting or farming) covers only what is still missing. With no bank reachable, the step keeps its quest objective and a chat line says so once.
- **Travel times:** walking or mount speed is assumed from your level: on foot below 40, mount at 40, epic mount at 60.
- **Walking follows real paths:** walks between flight masters, docks and teleporters use walking distances precomputed on the game terrain by Shortest Path Forever, so mountains and enclosed zones (Mount Hyjal) are no longer crossed in a straight line. A walk from or to any other point is never estimated shorter than the real path between the nearest of those places, and places with no walking path between them are only reached by flight, boat or teleporter.

### Completion tab
- Lists every quest you can still do, at any level, and keeps working past level 60.
- **Current step card** at the top, in every mode: the step's icon, quest, objective (for example "Kobold Vermin 3/10", or "Go to the flight master" followed by the quest it leads to), travel time, a progress bar when the objective has a count, **Skip**, and **Pinned · ×** to unpin.
- A selector under the card chooses the mode: **Proximity**, **Zone** and **Log**.
- **Proximity** mode covers the current zone and neighbouring zones (same continent, within about 300 yards of it), sorted by real travel time. Quests without a known zone are left out; with no zone known for your position, the list stays empty.
- **Zone** mode opens on your current zone: clicking **Zone** in the selector, logging in and entering a new zone all bring it back there (an unknown zone, such as an instance, keeps the last one). The zone button at the bottom (only shown in this mode) opens the zone picker, which lets you look at any other zone: your current zone comes first, marked », then the others by name, each with its completion percentage.
- **Log** mode only targets quests already in your quest log: objectives and turn-ins, sorted by travel time. No new quests; the zone and the grey, elite and dungeon filters are ignored.
- In **Log** mode the bottom strip shows the quest log count over its maximum, with a bar (the maximum is read from the game; if the game doesn't give it, the count is shown alone and a chat message says so once).
- **Dungeon objectives:** a mob or object found only inside a dungeon (Edwin VanCleef in The Deadmines) is shown in every mode, with its objective, and the arrow points to the dungeon entrance, as Questie does. A dungeon with no known entrance is reported once in chat.
- Targets without a place (craft, fish) show "—" as their time and come last.
- Targets are grouped in sections: **To turn in**, **Objectives** and **To pick up** (empty sections are hidden; counts are totals), each sorted by estimated travel time.
- The list holds every target and scrolls with the mouse wheel. The row the arrow points to is lit.
- **Click a row to focus that quest:** the arrow targets it until you turn it in or click the row again (or **Pinned · ×** on the card).
- The bottom strip shows the zone's progress with a bar; hover it for the percentage and the continent and overall totals. They count the quests Completion can suggest you, at any level: quests of your race and class, without repeatable quests, quests that need a reputation, a profession or a spell, and quests blocked on Forever. Once you do one of two mutually exclusive quests, the other leaves the count, so a zone can reach 100%.
- **Filters** in Settings › Route: grey quests show when **Show grey quests** is ticked (the default), elite quests only when **Include elites** is ticked, and quests sorted under a dungeon or raid only when **Include dungeons** is ticked. Quests you can't take yet are never shown. **Grey** and **Elite** in the bottom strip are shortcuts to the first two (hidden in Log mode).
- Repeatable quests and holiday or event quests (Darkmoon Faire, Winter Veil, Lunar Festival...) are never suggested. At max level, cloth donation quests are hidden too.

### Access tab
- Lists what your faction has to unlock (26 entries in total: 21 for the Alliance, 20 for the Horde) in three collapsible sections (**Raids**, **Keys**, **Misc**), each header showing done / total. Dungeons that need no key are not listed.
- **Door keys:** besides Attune's keys, the Key to Searing Gorge (Alliance), the Workshop Key (Gnomeregan), the Prison Cell Key (Blackrock Depths), the Key to the City (Stratholme), the Viewing Room Key (Scholomance), and the Crescent, Gordok Courtyard and Gordok Inner Door keys (Dire Maul), each with the mob, chest or quests that give it.
- Each entry has an icon (done, in progress, untouched) and shows its level range, or a small gold progress bar once started. Click it to expand its steps: done steps are struck through and greyed, the current one is marked ».
- **Click to focus:** expanding an entry focuses its first unfinished quest, collapsing it or expanding another entry releases the focus; click a quest step to focus or release it. The focused name is shown in gold.
- **Steps:** quests (names from the game client), items, "Reach level N", Kill / Talk to / Use with the NPC or object name, reputation and profession steps.
- **Progress:** quests turned in or in your log, items in your bags with their count, level and reputation earned. A step that can't be checked counts as done once a later step is.
- **Not open yet:** Molten Core is greyed out and can't be selected or focused, because it is not open on WoW: Forever yet. Its attunement is kept out of the Completion list, and hovering the entry says why. The status is re-checked against Blizzard's notes after the December 9 raid opening.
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
- **Farm area** for a kill or collect objective with 3 or more spawn points: on the world map, a soft glow on every spawn point of the objective (the 200 nearest to you when there are more), a dashed gold outline around each group of spawns out to its farthest points, and a "Name x/y" label with the objective progress on the group the arrow is in; on the minimap, the soft glows of the spawns near the arrow only. Not a circle.
- When several creatures count for the same objective ("3 Mosshoof Coursers or Thunderhead Skystormers"), the arrow and the farm area use the spawns of all of them.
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

- **Quest tab** (precomputed level 1-60 routes with dungeon return trips): turned off, and its route data left out of the download, while the routes are reworked.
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
- Access entries imported from [Attune](https://warcraftratings.com) by CixiDelmont (version 16001-52). Attune declares no license; its data is reused with credit. Door keys checked against [cmangos classic-db](https://github.com/cmangos/classic-db) (GPL-3.0) and the wago.tools Lock table

Source code and issues: https://github.com/R4z4kk/MinMaxQuest
