export interface PreciseData {
  source: {
    name: "Shortest Path Forever navmesh";
    commit: string;
    passagesStamp: string;
    cellYards: number;
    verifiedOn: string;
    expiresOn: string;
  };
  // Per continent, aligned on PASSAGES' map (cellYards = map.cellYards / 2, rows/cols doubled); rows by passageRows:
  // -1 closed, else step bits (STEP_ROW / STEP_COL) plus WATER_BIT.
  grids: { continent: number; minX: number; minY: number; cellYards: number; swim: number; cols: number; rows: string[] }[];
}
