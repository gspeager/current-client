import type { WorktreeCopyInfo } from '@current-client-bindings/app'

const LEFT_OUT: Record<string, string> = {
  kept: 'Already there, kept',
  notIgnored: 'Not ignored on this branch, not copied',
  outside: 'Links out of the repository, not copied',
  special: 'Sockets and linked Git folders, not copied',
  failed: 'Not copied',
}

const andMore = (path: string, count: number) => (count > 1 ? `${path} and ${count - 1} more` : path)

function CopyNotes({ copy }: { copy: WorktreeCopyInfo }) {
  const [secret] = copy.secrets
  return (
    <>
      {secret && (
        <p className="worktrees-panel-note">
          Now in both worktrees: {andMore(secret, copy.secrets.length)}. Removing this worktree deletes its copy.
        </p>
      )}
      {copy.skipped.map((s) => (
        <p key={s.reason} className="worktrees-panel-note">
          {LEFT_OUT[s.reason]}: {andMore(s.path, s.count)}
          {s.detail && ` (${s.detail})`}
        </p>
      ))}
      {copy.problem && <p className="worktrees-panel-error">{copy.problem}</p>}
    </>
  )
}

export default CopyNotes
