import { useState, type ReactNode } from 'react'
import type { ChangedFile, FileDiff } from '@current-client-bindings/app'
import type { Block } from '@current-client-bindings/core/moved'
import type { OpenMove } from './moves'
import DiffViewer, { type DiffFocus } from './DiffViewer'
import DiffViewMenu from './DiffViewMenu'
import DiffViewModeToggle from './DiffViewModeToggle'
import { useDiffViewMode } from './useDiffViewMode'
import type { ImageSources } from './ImageDiff'
import { useIgnoreWhitespace } from './ignoreWhitespace'
import type { LineNotes } from '../review/ReviewNoteBlock'
import { useAsyncData } from '../../lib/useAsyncData'
import type { ReviewThreadsView } from '../../lib/useReviewThreads'
import './ChangedFileDiff.scss'

interface ChangedFileDiffProps {
  file: ChangedFile
  // force loads a file over the large-file limit.
  loadDiff: (file: ChangedFile, force: boolean, ignoreWhitespace: boolean) => Promise<FileDiff>
  // Changes when the file's diff would.
  version?: unknown
  images?: ImageSources
  // Lets a submodule's change list the commits between its versions.
  repoPath?: string
  reviewThreads?: ReviewThreadsView
  notes?: LineNotes
  // A line to open at; a new object asks again.
  focusLine?: DiffFocus | null
  // The blocks the whole change moves, once they're read.
  moves?: Block[] | null
  onOpenMove?: OpenMove
  // The start of the toolbar's row, before the view's own controls.
  toolbar?: ReactNode
  children?: ReactNode
  // Takes the height of a flex column pane.
  fill?: boolean
}

// The half of a changed-files sheet that shows the selected file.
function ChangedFileDiff({
  file,
  loadDiff,
  version,
  images,
  repoPath,
  reviewThreads,
  notes,
  focusLine,
  moves,
  onOpenMove,
  toolbar,
  children,
  fill,
}: ChangedFileDiffProps) {
  const [viewMode, setViewMode] = useDiffViewMode('split')
  const [ignoreWhitespace, setIgnoreWhitespace] = useIgnoreWhitespace()
  const [forcedPath, setForcedPath] = useState<string | null>(null)
  const force = forcedPath === file.path
  const { data, error } = useAsyncData(
    () => loadDiff(file, force, ignoreWhitespace).then((diff) => ({ diff, version })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadDiff and file are new each render, the path covers what they read, and version is the refresh key
    [file.path, force, ignoreWhitespace],
    { refreshKey: version },
  )
  const diff = data?.diff
  // Split would leave one half of an added or deleted file empty.
  const oneSided = /^[AD]/.test(file.status)
  return (
    <>
      <div className="changed-files-browser-toolbar">
        {toolbar}
        {!oneSided && <DiffViewModeToggle value={viewMode} onChange={setViewMode} />}
        <DiffViewMenu ignoreWhitespace={ignoreWhitespace} onIgnoreWhitespaceChange={setIgnoreWhitespace} />
      </div>
      {children}
      {error ? (
        <p className="changed-files-browser-error">Could not load diff: {error}</p>
      ) : diff ? (
        <DiffViewer
          fill={fill}
          diff={diff}
          path={file.path}
          viewMode={oneSided ? 'unified' : viewMode}
          threads={reviewThreads?.byPath[file.path]}
          outdatedThreads={reviewThreads?.outdatedByPath[file.path]}
          review={
            repoPath && reviewThreads?.number
              ? { repoPath, number: reviewThreads.number, prefix: reviewThreads.prefix }
              : undefined
          }
          images={images}
          repoPath={repoPath}
          notes={notes}
          focusLine={focusLine}
          // Lines of the new version would mark others in the one before it.
          moves={data?.version === version ? moves : null}
          onOpenMove={onOpenMove}
          onForceLoad={() => setForcedPath(file.path)}
        />
      ) : (
        <p className="changed-files-browser-hint">Loading diff…</p>
      )}
    </>
  )
}

export default ChangedFileDiff
