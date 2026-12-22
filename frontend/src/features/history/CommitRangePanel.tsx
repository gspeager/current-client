import { useState } from 'react'
import { Copy, GitCommitVertical, X } from 'lucide-react'
import { type ChangedFile, type CommitRangeInfo, CompareService } from '@current-client-bindings/app'
import type { Links } from '@current-client-bindings/core/hostlink'
import { Fact, FactList } from '../../components/chrome/FactList'
import ChangedFileRow from '../../components/git/ChangedFileRow'
import CommitSubject from '../../components/git/CommitSubject'
import { plural } from '../../lib/plural'
import { shortSha } from '../../lib/text'
import { useAsyncData } from '../../lib/useAsyncData'
import { useCopyToClipboard } from '../../lib/useCopyToClipboard'
import { useFileTools } from './useFileTools'
import './CommitDetailPanel.scss'
import './CommitRangePanel.scss'

const COMMITS_SHOWN = 5

interface CommitRangePanelProps {
  repoPath: string
  range: CommitRangeInfo | null
  error: string | null
  conventional?: boolean
  hostLinks?: Links | null
  openedPath?: string | null
  onOpenFile: (file: ChangedFile) => void
  onClose: () => void
}

// The inspector for several commits: what they changed together.
function CommitRangePanel({
  repoPath,
  range,
  error,
  conventional,
  hostLinks = null,
  openedPath,
  onOpenFile,
  onClose,
}: CommitRangePanelProps) {
  const whole = range && !range.apart ? range : null
  return (
    <section className="commit-detail" aria-label="Selected commits">
      <div className="commit-detail-scroll">
        <div className="commit-detail-header">
          <GitCommitVertical size={16} strokeWidth={1.75} className="commit-detail-title-icon" />
          <span className="commit-detail-title">{whole ? plural(whole.commits.length, 'commit') : 'Commits'}</span>
          {range && (
            <span className="commit-detail-sha">
              {shortSha(range.oldest)}…{shortSha(range.newest)}
            </span>
          )}
          <button
            type="button"
            className="commit-detail-close"
            aria-label="Close commit detail"
            title="Close (Esc)"
            onClick={onClose}
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>
        {error ? (
          <p className="commit-detail-error">Could not read these commits: {error}</p>
        ) : whole ? (
          <NetChange
            key={`${whole.oldest}…${whole.newest}`}
            repoPath={repoPath}
            range={whole}
            conventional={conventional}
            hostLinks={hostLinks}
            openedPath={openedPath}
            onOpenFile={onOpenFile}
          />
        ) : range ? (
          <p className="commit-detail-hint">
            {range.apart === 'merge'
              ? `${shortSha(range.oldest)} came in through a merge, so it isn’t on one line with ${shortSha(range.newest)}. A range runs along one branch, and can include the merge itself.`
              : range.apart === 'shallow'
                ? `This clone is shallow and its history stops at ${shortSha(range.oldest)}, so there is nothing to compare it with.`
                : 'These two commits are on separate branches, and neither leads to the other. A range runs along one branch.'}
          </p>
        ) : (
          <p className="commit-detail-hint">Loading commits…</p>
        )}
      </div>
    </section>
  )
}

function NetChange({
  repoPath,
  range,
  conventional,
  hostLinks,
  openedPath,
  onOpenFile,
}: Pick<CommitRangePanelProps, 'repoPath' | 'conventional' | 'hostLinks' | 'openedPath' | 'onOpenFile'> & {
  range: CommitRangeInfo
}) {
  const [showAll, setShowAll] = useState(false)
  const { copied, copy } = useCopyToClipboard()
  const fileTools = useFileTools(repoPath)
  const { commits, base, oldest, newest } = range
  const { data: files, error } = useAsyncData(
    () => CompareService.GetChangedFiles(repoPath, base, newest),
    [repoPath, base, newest],
    { cancelSuperseded: true },
  )
  const authors = [...new Set(commits.map((commit) => commit.authorName))].join(', ')
  const fromRoot = commits.some((commit) => commit.sha === oldest && commit.parentShas.length === 0)

  return (
    <>
      <div className="commit-detail-actions">
        <button type="button" onClick={() => copy(commits.map((commit) => commit.sha).join('\n'))}>
          <Copy size={14} strokeWidth={1.75} />
          {copied ? 'Copied' : 'Copy hashes'}
        </button>
      </div>
      <FactList>
        <Fact label="Compared with" className="fact-list-data">
          {fromRoot ? 'Nothing (from the root commit)' : shortSha(base)}
        </Fact>
        <Fact label="Authors">
          <span title={authors}>{authors}</span>
        </Fact>
      </FactList>

      <div className="commit-detail-section-header">
        <span className="commit-detail-label">Commits</span>
        {commits.length > COMMITS_SHOWN && (
          <button type="button" className="commit-range-all" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer' : `Show all ${commits.length}`}
          </button>
        )}
      </div>
      <ul className="commit-range-commits" aria-label="Commits">
        {(showAll ? commits : commits.slice(0, COMMITS_SHOWN)).map((commit) => (
          <li key={commit.sha}>
            <span className="commit-range-subject" title={commit.subject}>
              <CommitSubject subject={commit.subject} conventional={conventional} links={hostLinks ?? null} />
            </span>
            <span className="commit-detail-sha">{shortSha(commit.sha)}</span>
          </li>
        ))}
      </ul>

      <div className="commit-detail-section-header">
        <span className="commit-detail-label">Changed files</span>
        {files && <span className="commit-detail-section-count">{plural(files.length, 'file')}</span>}
      </div>
      {error ? (
        <p className="commit-detail-error">Could not load changed files: {error}</p>
      ) : files === null ? (
        <p className="commit-detail-hint">Loading changed files…</p>
      ) : files.length === 0 ? (
        <p className="commit-detail-hint">No file changes. These commits undo each other.</p>
      ) : (
        <ul className="changed-file-list">
          {files.map((file) => (
            <ChangedFileRow
              key={file.path}
              file={file}
              selected={openedPath === file.path}
              onSelect={() => onOpenFile(file)}
              onContextMenu={(e) => fileTools.openMenu(e, fileTools.pathItems(file.path))}
            />
          ))}
        </ul>
      )}
      {fileTools.overlays}
    </>
  )
}

export default CommitRangePanel
