import { CommitService, type FixupTargetInfo } from '@current-client-bindings/app'
import { shortSha } from '../../lib/text'

// Gives what to say was done. Undo takes back one commit, so for several there's
// nothing to say with Undo beside it.
export async function fixUp(repoPath: string, staged: boolean, picks: FixupTargetInfo[]): Promise<string | undefined> {
  await CommitService.FixupHunks(
    repoPath,
    staged,
    picks.map(({ path, id, sha }) => ({ path, id, sha })),
  )
  return new Set(picks.map(({ sha }) => sha)).size === 1 ? `Fixup of ${shortSha(picks[0].sha)} committed` : undefined
}
