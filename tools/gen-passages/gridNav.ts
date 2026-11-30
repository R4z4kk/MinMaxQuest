import type { NavMap } from "./nav";

// Test helper: "#" blocked, "." ground, "~" water, 8-neighbour steps; row index is y, column index is x.
export function gridNav(rows: string[], cellYards: number, swim = 1): NavMap {
  const width = rows[0].length;
  if (rows.some((row) => row.length !== width)) throw new Error("gridNav: rows of unequal length");
  const index = new Map<number, number>();
  const cells: number[] = [];
  const values: (1 | 2)[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < width; x++) {
      const char = row[x];
      if (char === "#") continue;
      if (char !== "." && char !== "~") throw new Error(`gridNav: bad cell "${char}"`);
      index.set(y * width + x, cells.length);
      cells.push(y * width + x);
      values.push(char === "~" ? 2 : 1);
    }
  });
  const at = (x: number, y: number): number | null => (x < 0 || y < 0 || x >= width || y >= rows.length ? null : (index.get(y * width + x) ?? null));
  const check = (i: number): void => {
    if (i < 0 || i >= cells.length) throw new Error(`gridNav: no node ${i}`);
  };
  return {
    map: 0,
    cx0: 0,
    cy0: 0,
    nx: 1,
    ny: 1,
    cells: width,
    swim,
    nodeCount: cells.length,
    node(i) {
      check(i);
      return { cell: cells[i], layer: 0, value: values[i] };
    },
    nodePos(i) {
      check(i);
      return { continent: 0, x: ((cells[i] % width) + 0.5) * cellYards, y: (Math.floor(cells[i] / width) + 0.5) * cellYards };
    },
    nodeCluster(i) {
      check(i);
      return 0;
    },
    forEachStep(i, visit) {
      check(i);
      const x = cells[i] % width;
      const y = Math.floor(cells[i] / width);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const to = dx === 0 && dy === 0 ? null : at(x + dx, y + dy);
          if (to != null) visit(to, cellYards * Math.hypot(dx, dy) * (values[to] === 2 ? swim : 1));
        }
      }
    },
    nodeAt(pos) {
      return at(Math.floor(pos.x / cellYards), Math.floor(pos.y / cellYards));
    },
  };
}

export function plain(width: number, height: number, cell: (x: number, y: number) => string): string[] {
  const rows = ["#".repeat(width + 2)];
  for (let y = 0; y < height; y++) rows.push(`#${Array.from({ length: width }, (_, x) => cell(x, y)).join("")}#`);
  rows.push("#".repeat(width + 2));
  return rows;
}
