import clsx from 'clsx'
import { useRef, useState } from 'react'
import { BlameService, type BlameLineInfo } from '@current-client-bindings/app'
import { ageIntensity } from './blameAge'
import { relativeTime } from '../../lib/relativeTime'
import { useClockTick } from '../../lib/useClockTick'
import { useAsyncData } from '../../lib/useAsyncData'
import { useCurrentUser } from '../../lib/useCurrentUser'
import { useRovingRows } from '../../lib/useRovingRows'
import { useOpenCommit } from '../../lib/openCommit'
import { shortSha } from '../../lib/text'
import Modal from '../../components/chrome/Modal'
import PathText from '../../components/git/PathText'
import './BlameView.scss'

interface BlameViewProps {
  repoPath: string
  path: string
  onClose: () => void
}

// Where Blame before this commit has stepped back to.
interface Before {
  rev: string
  path: string
  line: number
}

const uncommitted = (sha: string) => /^0+$/.test(sha)

function BlameView({ repoPath, path, onClose }: BlameViewProps) {
  useClockTick()
  const [steps, setSteps] = useState<Before[]>([])
  const at = steps[steps.length - 1]
  const { data: lines, error } = useAsyncData(
    () => (at ? BlameService.GetBlameAt(repoPath, at.path, at.rev) : BlameService.GetBlame(repoPath, path)),
    [repoPath, path, at],
  )
  const [focusedLine, setFocusedLine] = useState<number | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const currentUser = useCurrentUser(repoPath)
  const openCommit = useOpenCommit()
  const rovingRows = useRovingRows('.blame-row')
  // Set when the keyboard opens a line's card, whose first action then takes the focus.
  const openedByKey = useRef(false)

  const stepBack = (l: BlameLineInfo) => {
    setSteps((prev) => [...prev, { rev: l.previous, path: l.previousPath, line: l.lineNo }])
    setFocusedLine(null)
  }
  const stepForward = (to: number) => {
    setFocusedLine(steps[to]?.line ?? null)
    setSteps((prev) => prev.slice(0, to))
  }
  const copy = (sha: string) => void navigator.clipboard.writeText(sha).then(() => setCopied(sha))

  return (
    <Modal
      title="Blame"
      onClose={onClose}
      className="blame-view"
      placement="sheet"
      headerContent={<PathText path={at?.path ?? path} className="modal-subtitle" />}
    >
      {at && (
        <p className="blame-at" role="status">
          As of {shortSha(at.rev)}, before the line’s commit{at.path !== path && `, when it was ${at.path}`}.
          <button type="button" onClick={() => stepForward(steps.length - 1)}>
            Back
          </button>
          {steps.length > 1 && (
            <button type="button" onClick={() => stepForward(0)}>
              Latest
            </button>
          )}
        </p>
      )}
      <div
        ref={rovingRows}
        className="blame-body"
        role={lines && lines.length > 0 ? 'grid' : undefined}
        aria-label={lines && lines.length > 0 ? 'Lines' : undefined}
      >
        {error ? (
          <p className="blame-hint">Could not load blame: {error}</p>
        ) : lines === null ? (
          <p className="blame-hint">Loading blame…</p>
        ) : lines.length === 0 ? (
          <p className="blame-hint">No lines.</p>
        ) : (
          lines.map((l) => {
            const focused = focusedLine === l.lineNo
            const isYou = currentUser !== null && l.authorEmail === currentUser.email
            const committed = !uncommitted(l.sha)
            return (
              <div
                key={l.lineNo}
                className={clsx('blame-row', focused && 'blame-row-focused')}
                role="row"
                tabIndex={-1}
                aria-expanded={focused}
                aria-label={`Line ${l.lineNo}, ${l.authorName}, ${l.summary}`}
                data-takes-escape={focused || undefined}
                onClick={() => setFocusedLine(focused ? null : l.lineNo)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && focused) {
                    setFocusedLine(null)
                    e.currentTarget.focus()
                  } else if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
                    e.preventDefault()
                    openedByKey.current = !focused
                    setFocusedLine(focused ? null : l.lineNo)
                  }
                }}
                title={`${l.authorName} — ${l.summary}`}
              >
                <span
                  className="blame-row-gutter"
                  style={{
                    background: `color-mix(in srgb, var(--warning) ${ageIntensity(new Date(l.date))}%, transparent)`,
                  }}
                />
                <span role="gridcell" className="blame-row-lineno">
                  {l.lineNo}
                </span>
                <span role="gridcell" className="blame-row-content">
                  {l.content}
                </span>
                {focused && (
                  <div
                    role="gridcell"
                    className="blame-row-detail"
                    ref={(card) => {
                      if (!card || !openedByKey.current) return
                      openedByKey.current = false
                      card.querySelector('button')?.focus()
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {committed ? (
                      <>
                        <code className="blame-row-sha">{shortSha(l.sha)}</code>
                        <span>
                          {relativeTime(new Date(l.date))}, {isYou ? 'you' : l.authorName}, “{l.summary}”
                        </span>
                        {openCommit && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose()
                              openCommit(l.sha)
                            }}
                          >
                            Open in History
                          </button>
                        )}
                        <button type="button" onClick={() => copy(l.sha)}>
                          {copied === l.sha ? 'Copied' : 'Copy hash'}
                        </button>
                        {l.previous ? (
                          <button type="button" onClick={() => stepBack(l)}>
                            Blame before this commit
                          </button>
                        ) : (
                          <span className="blame-row-first">The commit that added this file</span>
                        )}
                      </>
                    ) : (
                      <span>Not committed yet</span>
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </Modal>
  )
}

export default BlameView
