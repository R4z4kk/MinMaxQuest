const CHOKE_STRIDE = 5;
const EDGE_STRIDE = 3;

function find(parent: number[], start: number): number {
  let root = start;
  while (parent[root] !== root) root = parent[root];
  let at = start;
  while (parent[at] !== root) {
    const next = parent[at];
    parent[at] = root;
    at = next;
  }
  return root;
}

// Finishing order of an iterative depth-first search over out.
function finishOrder(out: number[][]): number[] {
  const count = out.length;
  const seen: boolean[] = [];
  for (let i = 0; i < count; i++) seen.push(false);
  const order: number[] = [];
  const stack: number[] = [];
  const next: number[] = [];
  for (let root = 0; root < count; root++) {
    if (seen[root]) continue;
    seen[root] = true;
    stack.push(root);
    next.push(0);
    while (stack.length > 0) {
      const top = stack.length - 1;
      const node = stack[top];
      if (next[top] < out[node].length) {
        const to = out[node][next[top]];
        next[top] += 1;
        if (!seen[to]) {
          seen[to] = true;
          stack.push(to);
          next.push(0);
        }
      } else {
        order.push(node);
        stack.pop();
        next.pop();
      }
    }
  }
  return order;
}

// Regions bordering the main strongly connected component of their landmass, the chokes joined by edges or by a
// shared region. Main: most chokes, ties to the one holding the lowest choke. Other regions are one-way navmesh pockets.
export function coreRegions(chokes: number[], chokeEdges: number[]): Set<number> {
  if (chokes.length % CHOKE_STRIDE !== 0) throw new Error("coreRegions: chokes length " + chokes.length + " is not a multiple of " + CHOKE_STRIDE);
  if (chokeEdges.length % EDGE_STRIDE !== 0) throw new Error("coreRegions: chokeEdges length " + chokeEdges.length + " is not a multiple of " + EDGE_STRIDE);
  const count = chokes.length / CHOKE_STRIDE;
  const out: number[][] = [];
  const into: number[][] = [];
  const parent: number[] = [];
  for (let i = 0; i < count; i++) {
    out.push([]);
    into.push([]);
    parent.push(i);
  }
  const join = (a: number, b: number): void => {
    const ra = find(parent, a);
    const rb = find(parent, b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let at = 0; at < chokeEdges.length; at += EDGE_STRIDE) {
    const from = chokeEdges[at];
    const to = chokeEdges[at + 1];
    if (!(from >= 0 && from < count && to >= 0 && to < count)) throw new Error("coreRegions: bad choke edge " + from + " -> " + to);
    out[from].push(to);
    into[to].push(from);
    join(from, to);
  }
  const firstChoke = new Map<number, number>();
  for (let choke = 0; choke < count; choke++) {
    for (let side = 3; side <= 4; side++) {
      const region = chokes[choke * CHOKE_STRIDE + side];
      const other = firstChoke.get(region);
      if (other == null) firstChoke.set(region, choke);
      else join(choke, other);
    }
  }

  const component: number[] = [];
  for (let i = 0; i < count; i++) component.push(-1);
  const sizes: number[] = [];
  const order = finishOrder(out);
  for (let k = order.length - 1; k >= 0; k--) {
    const root = order[k];
    if (component[root] >= 0) continue;
    const id = sizes.length;
    let size = 0;
    const stack = [root];
    component[root] = id;
    while (stack.length > 0) {
      const node = stack[stack.length - 1];
      stack.pop();
      size += 1;
      for (const from of into[node]) {
        if (component[from] < 0) {
          component[from] = id;
          stack.push(from);
        }
      }
    }
    sizes.push(size);
  }

  const main = new Map<number, number>();
  for (let choke = 0; choke < count; choke++) {
    const land = find(parent, choke);
    const best = main.get(land);
    if (best == null || sizes[component[choke]] > sizes[best]) main.set(land, component[choke]);
  }
  const core = new Set<number>();
  for (let choke = 0; choke < count; choke++) {
    if (main.get(find(parent, choke)) !== component[choke]) continue;
    core.add(chokes[choke * CHOKE_STRIDE + 3]);
    core.add(chokes[choke * CHOKE_STRIDE + 4]);
  }
  return core;
}
