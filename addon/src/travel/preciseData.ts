export interface PreciseData {
  source: {
    name: "Shortest Path Forever navmesh";
    commit: string;
    passagesStamp: string;
    cellYards: number;
    excessStepYards: number;
    verifiedOn: string;
    expiresOn: string;
  };
  // Per continent, aligned on PASSAGES' map (cellYards = map.cellYards / 2, rows/cols doubled); rows by passageRows, a step mask or -1.
  grids: { continent: number; minX: number; minY: number; cellYards: number; cols: number; rows: string[] }[];
  // [region, row0, col0, rows, cols] per region on its continent's grid.
  regionBoxes: number[];
  // choke * 2 + side (0 = regionA, 1 = regionB): excess quanta over the straight line from the choke to each box cell,
  // row-major in one passageRows row, -1 unreachable; "" none.
  chokeFields: string[];
  // Same from each TRAVEL.walkPlaces entry over its region's box; "" none.
  placeFields: string[];
  // Per chokeEdges entry (index = offset / 3): inner turns, by encodeTrace; "" straight.
  traces: string[];
}
