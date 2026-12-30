import { ReadThroughRequest, ReadThroughService, type ReadThroughProgress } from '@current-client-bindings/app'
import { plural } from './plural'
import { useAsyncData } from './useAsyncData'
import type { ReadThroughTarget } from './readThrough'

// How much of a branch or worktree's change has been read, with uncommitted work as
// Read through opens it. Null while there's nothing to read or it can't be read.
export function useReadingProgress(
  repoPath: string,
  target: Partial<ReadThroughTarget> | null,
  refreshKey: unknown,
): ReadThroughProgress | null {
  const { ref, path } = target ?? {}
  const { data } = useAsyncData(
    () =>
      ref || path
        ? ReadThroughService.Progress(repoPath, new ReadThroughRequest({ ref, path, uncommitted: true })).catch(
            () => null,
          )
        : null,
    [repoPath, ref, path],
    { refreshKey, keepData: true, cancelSuperseded: true },
  )
  return data && data.files > 0 ? data : null
}

export function readingText({ files, read, again }: ReadThroughProgress): string {
  if (read === 0 && again === 0) return `${plural(files, 'file')} to read`
  return `${read} of ${plural(files, 'file')} read${again > 0 ? ` · ${again} changed again` : ''}`
}
