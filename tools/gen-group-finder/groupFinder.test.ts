import { describe, expect, it } from "vitest";
import { buildGroupFinder, normalizeName } from "./groupFinder";

const csv = (rows: Record<string, string | number>[]): Record<string, string>[] =>
  rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)])));

const area = (id: number, name: string, continent: number, parent = 0) => ({ ID: id, AreaName_lang: name, ContinentID: continent, ParentAreaID: parent });
const map = (id: number, instanceType: number, areaId = 0) => ({ ID: id, InstanceType: instanceType, AreaTableID: areaId });
const activity = (id: number, name: string, category: number, mapId: number) => ({ ID: id, FullName_lang: name, GroupFinderCategoryID: category, MapID: mapId });

function build() {
  return buildGroupFinder({
    areas: csv([
      area(1581, "The Deadmines", 36),
      area(20, "Deadmines Hall", 36, 1581),
      area(1583, "Blackrock Spire", 0),
      area(47, "The Hinterlands", 0),
      area(16029, "The Hinterlands", 2832),
      area(40, "Westfall", 0),
    ]),
    maps: csv([map(0, 0), map(36, 1, 1581), map(229, 1, 1583), map(2832, 2), map(409, 2)]),
    activities: csv([
      activity(799, "Deadmines", 2, 36),
      activity(837, "Upper Blackrock Spire", 2, 229),
      activity(812, "Lower Blackrock Spire", 2, 229),
      activity(868, "Hinterlands", 116, 0),
      activity(999, "Nowhere Zone", 116, 0),
      activity(839, "Molten Core", 114, 409),
    ]),
  });
}

describe("buildGroupFinder", () => {
  it("maps dungeon areas to their Dungeons activities, through Map.AreaTableID when the area sits outdoors", () => {
    expect(build().tables.dungeons).toEqual({ 1581: [799], 1583: [812, 837] });
  });

  it("maps each dungeon instance map to its areas", () => {
    expect(build().tables.instances).toEqual({ 36: [1581], 229: [1583] });
  });

  it("maps outdoor zones by name, the article dropped, and lists the zone activities it cannot place", () => {
    const { tables, notes } = build();
    expect(tables.zones).toEqual({ 47: 868 });
    expect(notes.unmatchedZones).toEqual(["999 Nowhere Zone"]);
    expect(notes.dungeonMapsWithoutArea).toEqual([]);
  });

  it("normalizes names", () => {
    expect(normalizeName("The Temple of Atal'Hakkar")).toBe("templeofatalhakkar");
  });
});
