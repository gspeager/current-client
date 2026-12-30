const NOUN: Record<string, string> = {
  merge: 'merge',
  'cherry-pick': 'cherry-pick',
  revert: 'revert',
  rebase: 'rebase',
  am: 'patch',
}

const BADGE: Record<string, string> = {
  merge: 'merging',
  'cherry-pick': 'cherry-picking',
  revert: 'reverting',
  rebase: 'rebasing',
  am: 'applying',
}

export function operationNoun(operation: string): string {
  return NOUN[operation] ?? operation
}

// The word for the checked-out branch's chip: "merging", "rebasing", ...
export function operationBadge(operation: string): string {
  return BADGE[operation] ?? operation
}
