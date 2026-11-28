import { describe, expect, it } from "vitest";
import { CONSTANTS } from "../src/core/constants";
import { distance, type WorldPos } from "../src/core/geometry";
import { PASSAGES } from "../src/data/generated/passages";
import { TRAVEL } from "../src/data/generated/travel";
import { pullIndex } from "../src/game/engine";
import { createPassages } from "../src/travel/passages";

const BLASTED_LANDS_NORTHWEST: WorldPos = { continent: 0, x: -11161, y: -2709 };
const DARKSHIRE_TAXI = 12;

describe("arrow string-pulling, real passages", () => {
  it("keeps a chokepoint as the aim from Darkshire to (-11161, -2709) across the mountains", () => {
    const node = TRAVEL.taxiNodes.find((taxi) => taxi.id === DARKSHIRE_TAXI);
    if (node == null) throw new Error(`no taxi node ${DARKSHIRE_TAXI}`);
    const darkshire = node.pos;
    const field = createPassages(PASSAGES, TRAVEL.walkPlaces).fromPoint(darkshire);
    if (field == null) throw new Error("Darkshire has no passage region");
    const via = field.via(BLASTED_LANDS_NORTHWEST);
    if (via == null || via.length === 0) throw new Error("no chokepoints from Darkshire");
    const aim = pullIndex(darkshire, via, BLASTED_LANDS_NORTHWEST);
    const factor = CONSTANTS.detourFactor.value;
    const total = via[0].rest + distance(darkshire, via[0].pos) * factor;
    console.log(
      JSON.stringify({
        total,
        goalStraight: distance(darkshire, BLASTED_LANDS_NORTHWEST) * factor,
        aim,
        chokes: via.map((step) => ({ x: step.pos.x, y: step.pos.y, rest: step.rest, walked: total - step.rest, straight: distance(darkshire, step.pos) * factor })),
      }),
    );
    expect(aim).toBeLessThan(via.length);
  });
});
