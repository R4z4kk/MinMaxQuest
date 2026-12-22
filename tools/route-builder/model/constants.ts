import { expiredConstants, expiredRecords, type DatedValue } from "../../../addon/src/core/constants";
import { ATTUNE, CMANGOS_CLASSIC_DB, QUESTIE_DB, SPF_ZONES, WAGO_DB2 } from "../sources";

const VERIFIED_ON = "2026-12-22";
const EXPIRES_ON = "2027-01-21";
const SPEC = "unverified estimate, MinMaxQuest spec §7.7";
const KILL_SOURCE =
  "user's own figures and Kami Labs https://kami-labs.fr/en/wow-forever/combien-de-temps-monter-niveau-60-wow-forever/ (unverified scenario)";
const DUNGEON_SOURCE = "unverified estimate, MinMaxQuest spec §7.7 (player-dependent scenario)";
const DROP_SOURCE = "unverified assumption for items without a known drop rate, MinMaxQuest spec §7.7 (no fine modelling of unknown data)";

function dated(value: number, source: string): DatedValue {
  return { value, source, verifiedOn: VERIFIED_ON, expiresOn: EXPIRES_ON };
}

export const BUILDER = {
  npcInteractSec: dated(7, "MinMaxQuest spec §7.2 (5 to 10 s), unverified"),
  objectUseSec: dated(3, SPEC),
  // Escort or explore objective, beyond walking to its end point: no source gives event durations.
  eventSec: dated(120, SPEC),
  lootSec: dated(3, SPEC),
  objectYield: dated(1, `${SPEC} (items per object use)`),
  segmentEndLevel: dated(10, "MinMaxQuest spec §7.7"),
  // 40 kills at the 0.8 quantile keeps drops of 4 % and more (Westfall Deed); 1 % drops would take 161.
  maxStarterKills: dated(40, "unverified estimate, design 2026-11-28-item-started-quests (no farming a rare starter drop)"),
  // QuestieDB has no required level for many Forever quests: a red quest is never routed.
  redQuestLevelDiff: {
    value: 5,
    source:
      "GetRelativeDifficultyColor, levelDiff >= 5 is impossible: https://github.com/Gethe/wow-ui-source/blob/d3c9f5a2632e742b0314bd01ac547abf30d4b8f5/Interface/AddOns/Blizzard_FrameXMLUtil/Mainline/DifficultyUtil.lua (branch forever, 1.60.1.71542)",
    verifiedOn: "2026-12-22",
    expiresOn: "2027-01-21",
  } satisfies DatedValue,
};

export const COLLECT_QUANTILE = 0.8;

export interface Scenario {
  name: "fast" | "medium" | "slow";
  killSec: DatedValue;
  eliteFactor: DatedValue;
  dungeonSec: DatedValue;
  questDropChance: DatedValue;
}

function scenario(name: Scenario["name"], killSec: number, eliteFactor: number, dungeonSec: number, questDropChance: number): Scenario {
  return {
    name,
    killSec: dated(killSec, KILL_SOURCE),
    eliteFactor: dated(eliteFactor, KILL_SOURCE),
    dungeonSec: dated(dungeonSec, DUNGEON_SOURCE),
    questDropChance: dated(questDropChance, DROP_SOURCE),
  };
}

export const SCENARIOS: Scenario[] = [
  scenario("fast", 20, 1.5, 1800, 0.6),
  scenario("medium", 30, 2, 2700, 0.4),
  scenario("slow", 50, 3, 3600, 0.25),
];

export function expiredBuilderValues(today: string): string[] {
  const scenarioRecords: Record<string, DatedValue> = {};
  for (const s of SCENARIOS) {
    scenarioRecords[`${s.name}.killSec`] = s.killSec;
    scenarioRecords[`${s.name}.eliteFactor`] = s.eliteFactor;
    scenarioRecords[`${s.name}.dungeonSec`] = s.dungeonSec;
    scenarioRecords[`${s.name}.questDropChance`] = s.questDropChance;
  }
  return [
    ...expiredRecords({ ...BUILDER, ...scenarioRecords, QUESTIE_DB, SPF_ZONES, WAGO_DB2, CMANGOS_CLASSIC_DB, ATTUNE }, today),
    ...expiredConstants(today),
  ];
}
