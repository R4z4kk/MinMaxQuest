import { csvNumber } from "../route-builder/ingest/csv";
import { INSTANCE_PARTY } from "../route-builder/ingest/instances";

// wago.tools GroupFinderCategory build 1.60.1.71139: 2 Dungeons, 116 Quests & Zones.
export const DUNGEON_CATEGORY = 2;
export const ZONE_CATEGORY = 116;
const WORLD = 0;

type CsvRow = Record<string, string>;

export interface GroupFinderInputs {
  areas: CsvRow[];
  maps: CsvRow[];
  activities: CsvRow[];
}

export interface GroupFinderTables {
  dungeons: Record<number, number[]>;
  zones: Record<number, number>;
  instances: Record<number, number[]>;
}

export interface GroupFinderNotes {
  activityNames: Record<number, string>;
  areaNames: Record<number, string>;
  unmatchedZones: string[];
  dungeonMapsWithoutArea: number[];
}

interface Area {
  id: number;
  name: string;
  continent: number;
  parent: number;
}

export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/^the /, "").replace(/[^a-z0-9]/g, "");
}

export function buildGroupFinder(input: GroupFinderInputs): { tables: GroupFinderTables; notes: GroupFinderNotes } {
  const areas: Area[] = input.areas.map((row, i) => ({
    id: csvNumber(row, "ID", "AreaTable", i + 2),
    name: row.AreaName_lang ?? "",
    continent: csvNumber(row, "ContinentID", "AreaTable", i + 2),
    parent: csvNumber(row, "ParentAreaID", "AreaTable", i + 2),
  }));
  const instanceType = new Map<number, number>();
  const mapArea = new Map<number, number>();
  input.maps.forEach((row, i) => {
    const id = csvNumber(row, "ID", "Map", i + 2);
    instanceType.set(id, csvNumber(row, "InstanceType", "Map", i + 2));
    const area = csvNumber(row, "AreaTableID", "Map", i + 2);
    if (area !== 0) mapArea.set(id, area);
  });

  const activityNames: Record<number, string> = {};
  const byMap = new Map<number, number[]>();
  const zoneActivities: { id: number; name: string; mapId: number }[] = [];
  input.activities.forEach((row, i) => {
    const id = csvNumber(row, "ID", "GroupFinderActivity", i + 2);
    const category = csvNumber(row, "GroupFinderCategoryID", "GroupFinderActivity", i + 2);
    const mapId = csvNumber(row, "MapID", "GroupFinderActivity", i + 2);
    const name = row.FullName_lang ?? "";
    activityNames[id] = name;
    if (category === DUNGEON_CATEGORY) byMap.set(mapId, [...(byMap.get(mapId) ?? []), id].sort((a, b) => a - b));
    else if (category === ZONE_CATEGORY) zoneActivities.push({ id, name, mapId });
  });

  const dungeons: Record<number, number[]> = {};
  const areaNames: Record<number, string> = {};
  const nameOf = new Map(areas.map((a) => [a.id, a.name]));
  const reached = new Set<number>();
  const instances: Record<number, number[]> = {};
  const add = (areaId: number, mapId: number): void => {
    const ids = byMap.get(mapId);
    if (ids == null || instanceType.get(mapId) !== INSTANCE_PARTY) return;
    dungeons[areaId] = ids;
    areaNames[areaId] = nameOf.get(areaId) ?? "?";
    instances[mapId] = [...(instances[mapId] ?? []), areaId].sort((a, b) => a - b);
    reached.add(mapId);
  };
  for (const area of areas) if (area.parent === 0) add(area.id, area.continent);
  // Some instances (Sunken Temple, Blackrock Spire) keep their AreaTable row on the outdoor continent; Map.AreaTableID names them.
  for (const [mapId, areaId] of mapArea) if (dungeons[areaId] == null) add(areaId, mapId);

  const zones: Record<number, number> = {};
  const unmatchedZones: string[] = [];
  for (const activity of zoneActivities) {
    const wanted = normalizeName(activity.name);
    const matches = areas.filter(
      (a) => a.parent === 0 && a.continent === activity.mapId && instanceType.get(a.continent) === WORLD && normalizeName(a.name) === wanted,
    );
    if (matches.length === 0) unmatchedZones.push(`${activity.id} ${activity.name}`);
    for (const area of matches) {
      zones[area.id] = activity.id;
      areaNames[area.id] = area.name;
    }
  }

  const dungeonMapsWithoutArea = [...byMap.keys()].filter((mapId) => !reached.has(mapId)).sort((a, b) => a - b);
  return { tables: { dungeons, zones, instances }, notes: { activityNames, areaNames, unmatchedZones, dungeonMapsWithoutArea } };
}
