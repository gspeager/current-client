// Uncommitted work, drawn as a row on the commit it's on.
export interface WorkingTree {
  // Stands in for a hash in the graph.
  id: string
  parent: string
  // Absent for the worktree that's open.
  path?: string
  // "" while HEAD is detached.
  branch?: string
}

// The open worktree's row tops the list, where the next commit will go. Another's
// is right above its commit, several in the order given.
export function withWorkingTrees<T>(
  commits: T[],
  shaOf: (commit: T) => string,
  trees: WorkingTree[],
): (T | WorkingTree)[] {
  if (trees.length === 0) return commits
  const on = new Map<string, WorkingTree[]>()
  for (const tree of trees) {
    if (tree.path) on.set(tree.parent, [...(on.get(tree.parent) ?? []), tree])
  }
  return [
    ...trees.filter((tree) => !tree.path),
    ...commits.flatMap((commit) => [...(on.get(shaOf(commit)) ?? []), commit]),
  ]
}
