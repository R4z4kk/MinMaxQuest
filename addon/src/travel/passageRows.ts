// One row of the passages region map: runs joined by ",". A run is the region id in base 36, or "-" for none (-1),
// then "*" and the run length in base 36 when longer than 1. Example: [-1, -1, -1, 40, 7, 7] is "-*3,14,7*2".

const NONE = "-";
const RUN = "*";
const SEPARATOR = ",";
const BASE = 36;
const ZERO = 48;
const NINE = 57;
const LOWER_A = 97;
const LOWER_Z = 122;

function base36(text: string, row: string): number {
  if (text === "") throw new Error("decodeRow: empty number in row '" + row + "'");
  let value = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    let digit: number;
    if (code >= ZERO && code <= NINE) digit = code - ZERO;
    else if (code >= LOWER_A && code <= LOWER_Z) digit = code - LOWER_A + 10;
    else throw new Error("decodeRow: bad digit '" + text + "' in row '" + row + "'");
    value = value * BASE + digit;
  }
  return value;
}

export function decodeRow(row: string): number[] {
  const ids: number[] = [];
  if (row === "") return ids;
  for (const run of row.split(SEPARATOR)) {
    const star = run.indexOf(RUN);
    const head = star < 0 ? run : run.substring(0, star);
    const id = head === NONE ? -1 : base36(head, row);
    const count = star < 0 ? 1 : base36(run.substring(star + 1), row);
    if (count < 1) throw new Error("decodeRow: empty run '" + run + "' in row '" + row + "'");
    for (let i = 0; i < count; i++) ids.push(id);
  }
  return ids;
}

export function encodeRow(ids: number[]): string {
  const runs: string[] = [];
  let i = 0;
  while (i < ids.length) {
    const id = ids[i];
    if (!Number.isInteger(id) || id < -1) throw new Error("encodeRow: " + id + " is not a region id or -1");
    let end = i + 1;
    while (end < ids.length && ids[end] === id) end++;
    const head = id === -1 ? NONE : id.toString(BASE);
    runs.push(end - i > 1 ? head + RUN + (end - i).toString(BASE) : head);
    i = end;
  }
  return runs.join(SEPARATOR);
}
