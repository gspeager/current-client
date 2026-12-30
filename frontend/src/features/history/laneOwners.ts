import type { GraphNode, RefInfo } from '@current-client-bindings/app'
import type { LaneNeighbors } from '../../lib/laneColor'

export interface RowLaneColors {
  before: Map<number, string>
  after: Map<number, string>
  node: string
}

const MAIN_NAMES = new Set(['main', 'master', 'trunk'])

export function withoutRemote(ref: RefInfo): string {
  return ref.kind === 'remote' ? ref.name.slice(ref.name.indexOf('/') + 1) : ref.name
}

// The branch a commit's row is drawn for: HEAD's, then the trunk, then the first listed.
export function ownerBranch(refs: RefInfo[], currentBranch?: string): string | null {
  const names = refs.filter((r) => r.kind === 'branch' || r.kind === 'remote').map(withoutRemote)
  return names.find((n) => n === currentBranch) ?? names.find((n) => MAIN_NAMES.has(n)) ?? names[0] ?? null
}

// A lane carries the color of the nearest branch tip above it, so a branch
// has one color across the sidebar, its pill, its nodes and its line. Lanes
// with no tip in the list, such as a merged branch that was deleted, take a
// color by position. The trunk's line keeps its color to the bottom: a branch
// merged into it or forked from it colors only its own commits.
export function assignLaneColors(
  nodes: GraphNode[],
  refsFor: (sha: string) => RefInfo[] | undefined,
  currentBranch: string | undefined,
  branchColor: (name: string, isCurrent: boolean) => string,
  laneColor: (lane: number) => string,
): RowLaneColors[] {
  const owners = new Map<number, string>()
  const trunkLanes = new Set<number>()
  // By position, past any color already on a lane beside it.
  const unowned = (lane: number) => {
    const beside = [owners.get(lane - 1), owners.get(lane + 1)]
    return [0, 1, 2].map((i) => laneColor(lane + i)).find((color) => !beside.includes(color)) ?? laneColor(lane)
  }
  // A merge's side line has the color of the branch it leads down to, where its tip is next on the lane.
  const nextOwner = (from: number, lane: number) => {
    for (let i = from + 1; i < nodes.length; i++) {
      if (nodes[i].lane !== lane) continue
      const owner = ownerBranch(refsFor(nodes[i].sha) ?? [], currentBranch)
      return owner ? branchColor(owner, owner === currentBranch) : undefined
    }
  }
  return nodes.map((node, index) => {
    const before = new Map(owners)
    const owner = ownerBranch(refsFor(node.sha) ?? [], currentBranch)
    const ownerColor = owner ? branchColor(owner, owner === currentBranch) : undefined
    const isTrunkTip = owner !== null && MAIN_NAMES.has(owner)
    const trunkLane = [node.lane, ...node.convergingLanes].find((lane) => trunkLanes.has(lane))
    const line =
      trunkLane !== undefined && !isTrunkTip
        ? owners.get(trunkLane)!
        : (ownerColor ?? owners.get(node.lane) ?? unowned(node.lane))
    node.convergingLanes.forEach((lane) => {
      owners.delete(lane)
      trunkLanes.delete(lane)
    })
    owners.set(node.lane, line)
    if ((isTrunkTip || trunkLane !== undefined) && node.parentLanes.length > 0) trunkLanes.add(node.lane)
    else trunkLanes.delete(node.lane)
    for (const lane of node.parentLanes) {
      if (!owners.has(lane)) owners.set(lane, nextOwner(index, lane) ?? unowned(lane))
    }
    return { before, after: new Map(owners), node: ownerColor ?? line }
  })
}

// The branches whose lines run side by side anywhere in the graph.
export function laneNeighbors(
  nodes: GraphNode[],
  refsFor: (sha: string) => RefInfo[] | undefined,
  currentBranch: string | undefined,
): LaneNeighbors {
  const pairs = new Map<string, [string, string | null]>()
  const rows = assignLaneColors(
    nodes,
    refsFor,
    currentBranch,
    (name, isCurrent) => (isCurrent ? 'head' : `branch:${name}`),
    () => '',
  )
  for (const { before, after } of rows) {
    for (const lanes of [before, after]) {
      for (const [lane, left] of lanes) {
        const right = lanes.get(lane + 1)
        if (!left || !right || left === right) continue
        const [a, b] = [left, right].sort()
        const nameOf = (owner: string) => owner.slice('branch:'.length)
        pairs.set(`${a} ${b}`, [nameOf(a), b === 'head' ? null : nameOf(b)])
      }
    }
  }
  return [...pairs.keys()].sort().map((key) => pairs.get(key)!)
}
