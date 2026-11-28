import { t } from "../core/l10n";
import type { GroupFinderData } from "../data/generated/groupFinder";
import type { QuestInfo } from "../data/questRepository";

// Chat messages are cut by the client above 255 bytes.
const MESSAGE_MAX = 255;
const UTF8_CONTINUATION_MIN = 0x80;
const UTF8_CONTINUATION_MAX = 0xbf;

export type GroupSection = "dungeons" | "elites";

// No activities: the group finder has no filter for it, only the chat message is offered.
export interface GroupSearch {
  category: number;
  activities: number[];
  message: string;
}

export interface GroupQuest {
  questId: number;
  name: string;
  complete: boolean;
}

export type GroupLine =
  | { kind: "section"; section: GroupSection; label: string; count: number; open: boolean }
  | { kind: "dungeon"; name: string; search: GroupSearch }
  | { kind: "quest"; quest: GroupQuest; search: GroupSearch | null };

export interface GroupInputs {
  inLog: Set<number>;
  complete(questId: number): boolean;
  getQuest(questId: number): QuestInfo | null;
  // Client tag of a group quest (C_QuestLog.GetQuestTagInfo), beside QuestieDB's elite objectives.
  tagged(questId: number): boolean;
  questTitle(questId: number): string | null;
  zoneName(areaId: number): string | null;
  open: Set<GroupSection>;
}

function message(template: string, name: string, extra: string, field: "{quests}" | "{zone}"): string {
  const text = template.replace("{name}", name).replace(field, extra);
  if (text.length <= MESSAGE_MAX) return text;
  // Byte lengths in Lua: do not cut inside a UTF-8 character.
  let end = MESSAGE_MAX;
  while (end > 0) {
    const code = text.charCodeAt(end);
    if (code < UTF8_CONTINUATION_MIN || code > UTF8_CONTINUATION_MAX) break;
    end--;
  }
  return text.slice(0, end);
}

export function groupLines(data: GroupFinderData, input: GroupInputs): GroupLine[] {
  const dungeons = new Map<number, GroupQuest[]>();
  const elites: { quest: GroupQuest; zoneAreaId: number | null }[] = [];
  const ids = [...input.inLog].sort((a, b) => a - b);
  for (const id of ids) {
    const info = input.getQuest(id);
    if (info == null) continue;
    const quest: GroupQuest = { questId: id, name: input.questTitle(id) ?? info.name, complete: input.complete(id) };
    const zone = info.zoneAreaId;
    if (zone != null && data.dungeons[zone] != null) dungeons.set(zone, [...(dungeons.get(zone) ?? []), quest]);
    else if (info.isElite || input.tagged(id)) elites.push({ quest, zoneAreaId: zone });
  }

  const lines: GroupLine[] = [];
  const named = [...dungeons.keys()].map((areaId) => ({ areaId, name: input.zoneName(areaId) ?? `#${areaId}` }));
  named.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const dungeonsOpen = input.open.has("dungeons");
  lines.push({ kind: "section", section: "dungeons", label: t("dungeons"), count: named.length, open: dungeonsOpen });
  if (dungeonsOpen) {
    for (const { areaId, name } of named) {
      const quests = dungeons.get(areaId) ?? [];
      const text = message(t("groupMessageDungeon"), name, quests.map((q) => q.name).join(", "), "{quests}");
      lines.push({ kind: "dungeon", name, search: { category: data.dungeonCategory, activities: data.dungeons[areaId] ?? [], message: text } });
      for (const quest of quests) lines.push({ kind: "quest", quest, search: null });
    }
  }
  const elitesOpen = input.open.has("elites");
  lines.push({ kind: "section", section: "elites", label: t("groupElites"), count: elites.length, open: elitesOpen });
  if (elitesOpen) {
    for (const { quest, zoneAreaId } of elites) {
      const activity = zoneAreaId == null ? null : (data.zones[zoneAreaId] ?? null);
      const zone = zoneAreaId == null ? null : input.zoneName(zoneAreaId);
      const template = zone == null ? t("groupMessageElite").replace(" ({zone})", "") : t("groupMessageElite");
      const text = message(template, quest.name, zone ?? "", "{zone}");
      lines.push({ kind: "quest", quest, search: { category: data.zoneCategory, activities: activity == null ? [] : [activity], message: text } });
    }
  }
  return lines;
}
