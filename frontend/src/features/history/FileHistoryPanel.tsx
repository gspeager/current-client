import { useEffect, useState } from 'react'
import {
  DiffService,
  HistoryService,
  TagService,
  type FileVersionInfo,
  type TagInfo,
} from '@current-client-bindings/app'
import { diffBaseFor } from '../diff/diffMapping'
import { useClockTick } from '../../lib/useClockTick'
import { useAsyncData } from '../../lib/useAsyncData'
import LoadingLine from '../../components/chrome/LoadingLine'
import Modal from '../../components/chrome/Modal'
import DiffViewer from '../diff/DiffViewer'
import DiffViewMenu from '../diff/DiffViewMenu'
import { useIgnoreWhitespace } from '../diff/ignoreWhitespace'
import PathText from '../../components/git/PathText'
import { FILE_TIMELINE_HEIGHT } from './fileTimelineLayout'
import FileTimeline from './FileTimeline'
import FileVersionList from './FileVersionList'
import './FileHistoryPanel.scss'

interface FileHistoryPanelProps {
  repoPath: string
  path: string
  onClose: () => void
}

const FIRST_VERSIONS = 200
const SLOW_MS = 150
const NO_TAGS: TagInfo[] = []

// Counting the lines of a long history takes a while, so the newest versions come
// first without them.
function useFileVersions(repoPath: string, path: string) {
  const first = useAsyncData(
    () => HistoryService.GetFileVersions(repoPath, path, FIRST_VERSIONS, false),
    [repoPath, path],
    { cancelSuperseded: true },
  )
  const all = useAsyncData(() => HistoryService.GetFileVersions(repoPath, path, 0, true), [repoPath, path], {
    cancelSuperseded: true,
  })
  // Counting reads old contents, which the names don't need.
  const uncounted = useAsyncData(
    () => (all.error ? HistoryService.GetFileVersions(repoPath, path, 0, false) : null),
    [repoPath, path, all.error],
    { cancelSuperseded: true },
  )
  const whole = all.data ?? uncounted.data
  return { versions: whole ?? first.data, whole, error: uncounted.error }
}

// Whether it has been loading long enough to say so.
function useSlow(loading: boolean) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    setSlow(false)
    if (!loading) return
    const timeout = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(timeout)
  }, [loading])
  return slow
}

function loadDiff(repoPath: string, version: FileVersionInfo, force: boolean, ignoreWhitespace: boolean) {
  const { sha, parentShas, path, oldPath } = version
  const base = diffBaseFor(parentShas)
  return oldPath
    ? DiffService.GetRenameDiff(repoPath, oldPath, path, base, sha, force, ignoreWhitespace)
    : DiffService.GetRefDiff(repoPath, path, base, sha, force, ignoreWhitespace)
}

function FileHistoryPanel({ repoPath, path, onClose }: FileHistoryPanelProps) {
  useClockTick()
  const { versions, whole, error } = useFileVersions(repoPath, path)
  const { data: tags } = useAsyncData(() => TagService.ListTags(repoPath), [repoPath])
  const [chosen, setChosen] = useState<string | null>(null)
  const selected = Math.max(0, versions?.findIndex((v) => v.sha === chosen) ?? 0)
  const version = versions?.[selected]
  const select = (index: number) => setChosen(versions?.[index]?.sha ?? null)
  const [forcedSha, setForcedSha] = useState<string | null>(null)
  const force = version !== undefined && forcedSha === version.sha
  const [ignoreWhitespace, setIgnoreWhitespace] = useIgnoreWhitespace()
  // The last diff stays until the next is read, so stepping through doesn't flicker.
  const {
    data: shown,
    error: diffError,
    loading,
  } = useAsyncData(
    () => (version ? loadDiff(repoPath, version, force, ignoreWhitespace).then((diff) => ({ version, diff })) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- counting its lines makes a version anew, but the diff is the same
    [repoPath, version?.sha, force, ignoreWhitespace],
    { keepData: true },
  )
  const slow = useSlow(loading)

  return (
    <Modal
      title="File history"
      onClose={onClose}
      className="file-history-panel"
      headerContent={
        <>
          <PathText path={path} className="modal-subtitle" />
          <DiffViewMenu ignoreWhitespace={ignoreWhitespace} onIgnoreWhitespaceChange={setIgnoreWhitespace} />
        </>
      }
    >
      {!versions ? (
        error ? (
          <p className="file-history-hint">Could not load history: {error}</p>
        ) : (
          <LoadingLine className="file-history-hint">Loading history…</LoadingLine>
        )
      ) : versions.length === 0 ? (
        <p className="file-history-hint">No history for this file.</p>
      ) : (
        <>
          <div className="file-history-timeline" style={{ minHeight: FILE_TIMELINE_HEIGHT }}>
            {error ? (
              <p className="file-history-hint">
                Could not read the whole history, so only the newest versions are listed: {error}
              </p>
            ) : whole ? (
              <FileTimeline versions={whole} tags={tags ?? NO_TAGS} selected={selected} onSelect={select} />
            ) : (
              <LoadingLine className="file-history-hint">Counting lines…</LoadingLine>
            )}
          </div>
          <div className="file-history-body">
            <FileVersionList versions={versions} selected={selected} onSelect={select} />
            <div className="file-history-diff">
              {diffError ? (
                <p className="file-history-hint">Could not load diff: {diffError}</p>
              ) : shown && !slow ? (
                <DiffViewer
                  key={shown.version.sha}
                  fill
                  diff={shown.diff}
                  path={shown.version.path}
                  viewMode="unified"
                  repoPath={repoPath}
                  onForceLoad={() => setForcedSha(shown.version.sha)}
                  images={{
                    repoPath,
                    before: { kind: 'commit', rev: diffBaseFor(shown.version.parentShas) },
                    after: { kind: 'commit', rev: shown.version.sha },
                  }}
                />
              ) : (
                <LoadingLine className="file-history-hint">Loading diff…</LoadingLine>
              )}
            </div>
          </div>
        </>
      )}
    </Modal>
  )
}

export default FileHistoryPanel
