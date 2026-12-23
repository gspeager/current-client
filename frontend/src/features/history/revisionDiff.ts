import { DiffService } from '@current-client-bindings/app'

interface DiffFile {
  path: string
  // "" unless it was renamed.
  origPath: string
}

export const revisionDiff = (
  repoPath: string,
  { path, origPath }: DiffFile,
  from: string,
  to: string,
  force: boolean,
  ignoreWhitespace: boolean,
) =>
  origPath
    ? DiffService.GetRenameDiff(repoPath, origPath, path, from, to, force, ignoreWhitespace)
    : DiffService.GetRefDiff(repoPath, path, from, to, force, ignoreWhitespace)
