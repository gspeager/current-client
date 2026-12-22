import clsx from 'clsx'
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { FileVersionInfo } from '@current-client-bindings/app'
import DiffStat from '../../components/git/DiffStat'
import PathText from '../../components/git/PathText'
import { relativeTime } from '../../lib/relativeTime'
import { shortSha } from '../../lib/text'

// As .file-history-row draws them.
const ROW = 62
const RENAME_LINE = 18
const PAGE = 10

interface FileVersionListProps {
  // The newest first.
  versions: FileVersionInfo[]
  selected: number
  onSelect: (index: number) => void
}

function FileVersionList({ versions, selected, onSelect }: FileVersionListProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const rows = useVirtualizer({
    count: versions.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => ROW + (versions[i].oldPath ? RENAME_LINE : 0),
    gap: 2,
    overscan: 8,
    paddingStart: 4,
    paddingEnd: 4,
  })
  useEffect(() => rows.measure(), [rows, versions])
  useEffect(() => rows.scrollToIndex(selected), [rows, selected])
  useEffect(() => scroller.current?.focus({ preventScroll: true }), [])

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const last = versions.length - 1
    const next = {
      ArrowDown: selected + 1,
      ArrowUp: selected - 1,
      PageDown: selected + PAGE,
      PageUp: selected - PAGE,
      Home: 0,
      End: last,
    }[e.key]
    if (next === undefined) return
    e.preventDefault()
    onSelect(Math.max(0, Math.min(last, next)))
  }

  return (
    <div
      ref={scroller}
      className="file-history-list"
      role="listbox"
      aria-label="Versions"
      aria-activedescendant={`file-version-${versions[selected]?.sha}`}
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <div className="file-history-rows" role="presentation" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map(({ index, start, size }) => {
          const { sha, subject, authorName, date, oldPath, copied, added, removed, binary } = versions[index]
          return (
            <div
              key={sha}
              id={`file-version-${sha}`}
              role="option"
              aria-selected={index === selected}
              aria-posinset={index + 1}
              aria-setsize={versions.length}
              className={clsx('file-history-row', index === selected && 'file-history-row-selected')}
              style={{ height: size, transform: `translateY(${start}px)` }}
              onClick={() => onSelect(index)}
            >
              <span className="file-history-row-subject">{subject}</span>
              <span className="file-history-row-author">{authorName}</span>
              <span className="file-history-row-sha">{shortSha(sha)}</span>
              <span className="file-history-row-time">{relativeTime(new Date(date))}</span>
              <DiffStat added={added} removed={removed} binary={binary} />
              {oldPath && (
                <span className="file-history-row-rename">
                  {copied ? 'copied from' : 'was'} <PathText path={oldPath} />
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default FileVersionList
