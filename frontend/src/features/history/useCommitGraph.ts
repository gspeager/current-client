import { useMemo } from 'react'
import { HistoryService, type CommitInfo, type GraphNode } from '@current-client-bindings/app'
import { useAsyncData } from '../../lib/useAsyncData'
import { withWorkingTrees, type WorkingTree } from './workingTrees'

const NONE: GraphNode[] = []

// With firstParent the layout sees only each commit's first parent, so the
// main line is one lane and no lane waits for a parent the log left out.
// Working trees are laid out among the commits, which joins each to its commit
// and carries the lanes through the rows between.
export function useCommitGraph(commits: CommitInfo[], firstParent: boolean, trees: WorkingTree[]) {
  const { data } = useAsyncData(
    () => {
      if (commits.length === 0) return null
      const rows = withWorkingTrees(commits, (commit) => commit.sha, trees)
      return HistoryService.ComputeGraphLayout(
        rows.map((row) =>
          'sha' in row
            ? { sha: row.sha, parentShas: firstParent ? row.parentShas.slice(0, 1) : row.parentShas }
            : { sha: row.id, parentShas: [row.parent], uncommitted: true },
        ),
      )
    },
    [commits, firstParent, trees],
    { keepData: true },
  )
  const nodes: GraphNode[] = data ?? NONE
  const nodeOf = useMemo(() => new Map(nodes.map((node) => [node.sha, node])), [nodes])
  return { nodes, nodeOf }
}
