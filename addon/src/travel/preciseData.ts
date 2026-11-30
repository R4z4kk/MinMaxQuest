export interface PreciseData {
  source: {
    name: "Shortest Path Forever navmesh";
    commit: string;
    passagesStamp: string;
    cellYards: number;
    verifiedOn: string;
    expiresOn: string;
  };
  // Per continent, aligned on PASSAGES' map (cellYards = map.cellYards / 2, rows/cols doubled); cells by passageRows:
  // -1 closed, else step bits (STEP_ROW / STEP_COL) plus WATER_BIT. rows holds each grid row as ceil(cols / chunkCols)
  // chunks (encodeChunks): chunk c of grid row r at r * chunkCount + c.
  grids: { continent: number; minX: number; minY: number; cellYards: number; swim: number; cols: number; chunkCols: number; rows: string[] }[];
}
