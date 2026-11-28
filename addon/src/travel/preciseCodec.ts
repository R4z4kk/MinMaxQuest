import type { PassagesData } from "../data/generated/passages";

export const STEP_ROW: number[] = [1, -1, 0, 0, 1, 1, -1, -1];
export const STEP_COL: number[] = [0, 0, 1, -1, 1, -1, 1, -1];

const SEPARATOR = ",";
const NEGATIVE = 45;
const BASE = 36;
const ZERO = 48;
const NINE = 57;
const LOWER_A = 97;
const LOWER_Z = 122;

function signedBase36(text: string, trace: string): number {
  const negative = text.length > 0 && text.charCodeAt(0) === NEGATIVE;
  const digits = negative ? text.substring(1) : text;
  if (digits === "") throw new Error("decodeTrace: empty number in trace '" + trace + "'");
  let value = 0;
  for (let i = 0; i < digits.length; i++) {
    const code = digits.charCodeAt(i);
    let digit: number;
    if (code >= ZERO && code <= NINE) digit = code - ZERO;
    else if (code >= LOWER_A && code <= LOWER_Z) digit = code - LOWER_A + 10;
    else throw new Error("decodeTrace: bad digit '" + text + "' in trace '" + trace + "'");
    value = value * BASE + digit;
  }
  return negative ? -value : value;
}

export function encodeTrace(points: { x: number; y: number }[]): string {
  const parts: string[] = [];
  let lastX = 0;
  let lastY = 0;
  for (const point of points) {
    const x = Math.round(point.x);
    const y = Math.round(point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("encodeTrace: non-finite point");
    parts.push((x - lastX).toString(BASE), (y - lastY).toString(BASE));
    lastX = x;
    lastY = y;
  }
  return parts.join(SEPARATOR);
}

export function decodeTrace(text: string): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  if (text === "") return points;
  const numbers = text.split(SEPARATOR);
  if (numbers.length % 2 !== 0) throw new Error("decodeTrace: odd number count in trace '" + text + "'");
  let x = 0;
  let y = 0;
  for (let i = 0; i < numbers.length; i += 2) {
    x += signedBase36(numbers[i], text);
    y += signedBase36(numbers[i + 1], text);
    points.push({ x, y });
  }
  return points;
}

export function passagesStamp(data: PassagesData): string {
  return [
    data.source.commit,
    data.source.verifiedOn,
    data.source.walkScale,
    data.source.mergeRatio,
    data.source.minRegionNodes,
    data.chokes.length,
    data.chokeEdges.length,
    data.placeChokes.length,
  ].join("|");
}
