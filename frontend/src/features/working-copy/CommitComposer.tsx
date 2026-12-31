import clsx from 'clsx'
import Checkbox from '../../components/forms/Checkbox'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { GitCommitVertical, UserPlus, X } from 'lucide-react'
import { useEventCallback } from 'usehooks-ts'
import {
  CommitService,
  ConflictService,
  type ConflictStateInfo,
  IdentityService,
  type AuthorInfo,
} from '@current-client-bindings/app'
import { operationNoun } from '../../lib/conflictWords'
import { COMMIT_TYPES, parsePrefix, withPrefix } from '../../lib/conventionalCommit'
import { errorMessage, ignoreDecorativeFailure } from '../../lib/errors'
import { plural } from '../../lib/plural'
import { useChangesCommand } from '../../lib/sidebarCommands'
import { useAsyncData } from '../../lib/useAsyncData'
import { useDialogs } from '../../lib/useDialogs'
import { useDismissibleDetails } from '../../lib/useDismissibleDetails'
import Kbd from '../../components/controls/Kbd'
import { matchesShortcut, shortcutLabel } from '../../lib/shortcuts'
import WorkingIcon from '../../components/controls/WorkingIcon'
import SplitButton from '../../components/controls/SplitButton'
import IdentityPrompt from './IdentityPrompt'
import IdentityRuleWarning from './IdentityRuleWarning'
import { capitalize } from '../../lib/text'
import { useCommitting } from './useCommitting'
import { useStillRunning } from '../../lib/useStillRunning'
import './CommitComposer.scss'

interface CommitComposerProps {
  repoPath: string
  stagedCount: number
  // Everything changed in the working tree; undefined where it isn't known.
  changedCount?: number
  onCommitted: (result?: string) => void
  onPushRequested?: () => void
  initialMessage?: string
  onMessageChange?: (message: string) => void
  showTypePicker?: boolean
  // While a merge, rebase, cherry-pick or revert is in progress the composer
  // writes that operation's commit and its button continues the operation.
  conflict?: ConflictStateInfo | null
  // Set while there are changes that could belong to an earlier commit.
  onFixUp?: () => void
}

const SUBJECT_TARGET = 72

function splitMessage(raw: string): { subject: string; body: string } {
  const newlineIndex = raw.indexOf('\n')
  if (newlineIndex === -1) {
    return { subject: raw, body: '' }
  }
  return { subject: raw.slice(0, newlineIndex), body: raw.slice(newlineIndex + 1).replace(/^\n+/, '') }
}

function joinMessage(subject: string, body: string): string {
  return body.trim() === '' ? subject : `${subject}\n\n${body}`
}

function withCoAuthorTrailers(body: string, coAuthors: AuthorInfo[]): string {
  if (coAuthors.length === 0) return body
  const trailers = coAuthors.map((a) => `Co-authored-by: ${a.name} <${a.email}>`).join('\n')
  return body.trim() === '' ? trailers : `${body}\n\n${trailers}`
}

function CommitComposer({
  repoPath,
  stagedCount,
  changedCount,
  onCommitted,
  onPushRequested,
  initialMessage = '',
  onMessageChange,
  showTypePicker = false,
  conflict = null,
  onFixUp,
}: CommitComposerProps) {
  const initialSplit = splitMessage(initialMessage)
  const [subject, setSubject] = useState(initialSplit.subject)
  const [body, setBody] = useState(initialSplit.body)
  const [amend, setAmend] = useState(false)
  const [allowEmpty, setAllowEmpty] = useState(false)
  const { confirm } = useDialogs()
  const [menuOpen, setMenuOpen] = useState(false)
  const { committing, error, setError, run } = useCommitting(repoPath)
  const working = useStillRunning(committing)
  const [coAuthors, setCoAuthors] = useState<AuthorInfo[]>([])
  const [coAuthorMenuOpen, setCoAuthorMenuOpen] = useState(false)
  const coAuthorMenuRef = useDismissibleDetails()
  const [sign, setSign] = useState(false)

  const { data: currentUser, reload: reloadCurrentUser } = useAsyncData(
    () => IdentityService.GetCurrentUser(repoPath),
    [repoPath],
  )
  const prefix = parsePrefix(subject)
  const setPrefix = (type: string, scope: string) => setMessage(withPrefix(subject, type, scope), body)

  const needsIdentity = currentUser !== null && (currentUser.name === '' || currentUser.email === '')

  const recentAuthors =
    useAsyncData(() => CommitService.ListRecentAuthors(repoPath).catch(() => []), [repoPath]).data ?? []

  useEffect(() => {
    // Seeded once per repo so a re-render never silently un-signs.
    CommitService.GetGPGSignDefault(repoPath).then(setSign).catch(ignoreDecorativeFailure)
  }, [repoPath])

  // The message git prepared for the operation's commit, unless a draft is already there.
  const preparedMessage = conflict?.message ?? ''
  const seedPrepared = useEventCallback((message: string) => {
    if (initialMessage !== '') return
    const split = splitMessage(message)
    setMessage(split.subject, split.body)
  })
  // Seeded once per operation; the draft takes over from there.
  useEffect(() => {
    if (preparedMessage) seedPrepared(preparedMessage)
  }, [preparedMessage, seedPrepared])

  // After a squash merge, start the message with the squashed commits, unless a draft is already there.
  const seedSquashed = useEventCallback((path: string) => {
    if (initialMessage !== '' || conflict) return
    CommitService.GetSquashedSubjects(path)
      .then((subjects) => {
        if (subjects?.length) setMessage('', subjects.map((s) => `- ${s}`).join('\n'))
      })
      .catch(ignoreDecorativeFailure)
  })
  // Checked once when the composer opens; the draft takes over from there.
  useEffect(() => seedSquashed(repoPath), [repoPath, seedSquashed])

  const setMessage = (nextSubject: string, nextBody: string) => {
    setSubject(nextSubject)
    setBody(nextBody)
    onMessageChange?.(joinMessage(nextSubject, nextBody))
  }

  const toggleCoAuthor = (a: AuthorInfo) => {
    setCoAuthors((prev) =>
      prev.some((c) => c.email === a.email) ? prev.filter((c) => c.email !== a.email) : [...prev, a],
    )
  }

  const toggleAmend = (checked: boolean) => {
    setError(null)
    if (!checked) {
      setAmend(false)
      setMessage('', '')
      return
    }
    CommitService.GetLastCommitMessage(repoPath)
      .then((lastMessage) => {
        setAmend(true)
        const split = splitMessage(lastMessage)
        setMessage(split.subject, split.body)
      })
      .catch((err: unknown) => setError(`Could not amend: ${errorMessage(err)}`))
  }

  const commit = (andPush: boolean) => {
    setMenuOpen(false)
    const message = joinMessage(subject, withCoAuthorTrailers(body, coAuthors))
    run(() =>
      CommitService.Commit(repoPath, message, amend, allowEmpty, sign)
        .then(() => {
          setMessage('', '')
          setAmend(false)
          setAllowEmpty(false)
          setCoAuthors([])
          onCommitted(`${amend ? 'Amended' : 'Committed'} ${subject}`)
          if (andPush) {
            onPushRequested?.()
          }
        })
        .catch((err: unknown) => setError(`Could not commit: ${errorMessage(err)}`)),
    )
  }

  const undoLastCommit = () => {
    setError(null)
    setMenuOpen(false)
    CommitService.IsLastCommitPushed(repoPath)
      .then(async (pushed) => {
        const confirmed =
          !pushed ||
          (await confirm({
            title: 'Undo pushed commit',
            message: 'The last commit has already been pushed. Undoing it rewrites published history.',
            confirmLabel: 'Undo commit',
            destructive: true,
          }))
        if (confirmed) return CommitService.UndoLastCommit(repoPath).then(() => onCommitted('Undid last commit'))
      })
      .catch((err: unknown) => setError(`Could not undo last commit: ${errorMessage(err)}`))
  }

  const continueOperation = () => {
    if (!conflict) return
    const message = joinMessage(subject, withCoAuthorTrailers(body, coAuthors))
    run(() =>
      ConflictService.ContinueWith(repoPath, message)
        .then(() => {
          setMessage('', '')
          setCoAuthors([])
          onCommitted()
        })
        .catch((err: unknown) => setError(`Could not continue: ${errorMessage(err)}`)),
    )
  }

  const stillConflicted = conflict?.conflictedPaths.length ?? 0
  const nothingToCommit = !conflict && changedCount === 0 && stagedCount === 0 && !amend && !allowEmpty
  const blockReason = (() => {
    if (nothingToCommit) return 'Nothing to commit.'
    if (conflict && stillConflicted > 0) return `${plural(stillConflicted, 'file')} still conflicted.`
    if (needsIdentity) return 'Set a name and email to commit.'
    if (!conflict && !amend && !allowEmpty && stagedCount === 0) return 'Stage files to commit.'
    if (subject.trim() === '') return 'Enter a commit message.'
    return null
  })()

  const commitIcon = working ? <WorkingIcon /> : <GitCommitVertical size={14} strokeWidth={1.75} />
  const commitLabel = amend
    ? 'Amend'
    : stagedCount === 0 && allowEmpty
      ? 'Commit (empty)'
      : `Commit ${plural(stagedCount, 'file')}`

  const subjectInput = useRef<HTMLInputElement>(null)
  useChangesCommand('write-message', () => subjectInput.current?.focus())
  useChangesCommand('amend', () => {
    if (!conflict) toggleAmend(!amend)
    subjectInput.current?.focus()
  })
  useChangesCommand('commit-and-push', () => {
    if (conflict || blockReason !== null || committing) subjectInput.current?.focus()
    else commit(true)
  })

  const onMessageKeyDown = (e: KeyboardEvent) => {
    if (matchesShortcut(e, 'mod+Enter') && blockReason === null) {
      e.preventDefault()
      if (conflict) continueOperation()
      else commit(false)
    }
  }

  return (
    <section className="commit-composer" data-pane="composer">
      <div className="commit-composer-header" hidden={nothingToCommit}>
        <span className="commit-composer-label">
          {conflict ? `${capitalize(operationNoun(conflict.operation))} commit` : 'Commit message'}
        </span>
        {showTypePicker && !conflict && (
          <div className="commit-composer-type">
            <select
              className="commit-composer-type-select"
              aria-label="Commit type"
              value={prefix?.type ?? ''}
              onChange={(e) => setPrefix(e.target.value, prefix?.scope ?? '')}
            >
              <option value="">No type</option>
              {prefix && !COMMIT_TYPES.includes(prefix.type) && <option value={prefix.type}>{prefix.type}</option>}
              {COMMIT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
            {prefix && (
              <input
                className="commit-composer-type-scope"
                aria-label="Scope"
                placeholder="scope"
                value={prefix.scope ?? ''}
                onChange={(e) => setPrefix(prefix.type, e.target.value.replace(/[()\s]/g, ''))}
              />
            )}
          </div>
        )}
      </div>
      {!nothingToCommit && (
        <>
          {!needsIdentity && (
            <IdentityRuleWarning
              key={repoPath}
              repoPath={repoPath}
              refreshKey={currentUser}
              onUsed={reloadCurrentUser}
            />
          )}
          <div className="commit-composer-field">
            <input
              ref={subjectInput}
              className="commit-composer-subject"
              value={subject}
              onChange={(e) => setMessage(e.target.value, body)}
              onKeyDown={onMessageKeyDown}
              aria-label="Summary"
              placeholder="Summary"
            />
            <div className="commit-composer-body-wrap">
              <textarea
                className="commit-composer-body"
                value={body}
                onChange={(e) => setMessage(subject, e.target.value)}
                onKeyDown={onMessageKeyDown}
                aria-label="Description"
                placeholder="Description"
                rows={2}
              />
              <details
                ref={coAuthorMenuRef}
                className="commit-composer-coauthors"
                open={coAuthorMenuOpen}
                onToggle={(e) => setCoAuthorMenuOpen(e.currentTarget.open)}
              >
                <summary
                  className="commit-composer-coauthors-toggle"
                  title="Add co-authors"
                  aria-label="Add co-authors"
                >
                  <UserPlus size={14} strokeWidth={1.75} />
                  {coAuthors.length > 0 && <span className="commit-composer-coauthors-badge">{coAuthors.length}</span>}
                </summary>
                <div className="commit-composer-coauthors-menu">
                  {recentAuthors.length === 0 ? (
                    <p className="commit-composer-coauthors-empty">No recent authors.</p>
                  ) : (
                    recentAuthors.map((a) => (
                      <span key={a.email} className="commit-composer-coauthors-option">
                        <Checkbox
                          checked={coAuthors.some((c) => c.email === a.email)}
                          onChange={() => toggleCoAuthor(a)}
                          label={a.name}
                        />
                      </span>
                    ))
                  )}
                </div>
              </details>
            </div>
          </div>
        </>
      )}
      {!conflict && !needsIdentity && (
        <div className="commit-composer-meta">
          <Checkbox checked={amend} onChange={toggleAmend} label="Amend last commit" />
          {!nothingToCommit && subject.length > 0 && (
            <span className="commit-composer-counter" title={`${SUBJECT_TARGET} characters or fewer fit most tools`}>
              <span
                className={clsx(
                  'commit-composer-counter-value',
                  subject.length > SUBJECT_TARGET && 'commit-composer-counter-over',
                )}
              >
                {subject.length}/{SUBJECT_TARGET}
              </span>
              <span className="commit-composer-counter-bar">
                <span
                  className={clsx(
                    'commit-composer-counter-fill',
                    subject.length > SUBJECT_TARGET && 'commit-composer-counter-fill-over',
                  )}
                  style={{ width: `${Math.min(100, (subject.length / SUBJECT_TARGET) * 100)}%` }}
                />
              </span>
            </span>
          )}
        </div>
      )}
      {coAuthors.length > 0 && (
        <div className="commit-composer-coauthor-chips">
          {coAuthors.map((a) => (
            <span key={a.email} className="commit-composer-coauthor-chip">
              {a.name}
              <button type="button" onClick={() => toggleCoAuthor(a)} aria-label={`Remove co-author ${a.name}`}>
                <X size={12} strokeWidth={2} />
              </button>
            </span>
          ))}
        </div>
      )}
      {needsIdentity && (
        <IdentityPrompt
          repoPath={repoPath}
          initialName={currentUser.name}
          initialEmail={currentUser.email}
          onSaved={reloadCurrentUser}
        />
      )}
      {conflict ? (
        <button
          type="button"
          className="commit-composer-continue"
          onClick={continueOperation}
          disabled={blockReason !== null || working}
          title={blockReason ?? undefined}
        >
          {commitIcon}
          {working
            ? `Continuing ${operationNoun(conflict.operation)}…`
            : blockReason
              ? blockReason.replace(/\.$/, '')
              : `Continue ${operationNoun(conflict.operation)}`}
        </button>
      ) : (
        <SplitButton
          onClick={() => commit(false)}
          disabled={blockReason !== null || working}
          menuLabel="More commit actions"
          placement="above"
          open={menuOpen}
          onOpenChange={setMenuOpen}
          menu={
            <>
              <span className="commit-composer-menu-checkbox">
                <Checkbox checked={allowEmpty} onChange={setAllowEmpty} label="Allow empty commit" />
              </span>
              <span className="commit-composer-menu-checkbox">
                <Checkbox checked={sign} onChange={setSign} label="Sign this commit" />
              </span>
              <div className="split-button-menu-divider" />
              <button
                type="button"
                onClick={() => commit(true)}
                disabled={blockReason !== null || committing}
                title={blockReason ?? undefined}
              >
                Commit and push
                <Kbd>{shortcutLabel('mod+shift+Enter')}</Kbd>
              </button>
              {onFixUp && (
                <button
                  type="button"
                  title="Move changes into the earlier commits they belong to"
                  onClick={() => {
                    setMenuOpen(false)
                    onFixUp()
                  }}
                >
                  Fix up hunks…
                </button>
              )}
              <div className="split-button-menu-divider" />
              <button
                type="button"
                className="split-button-menu-destructive"
                onClick={undoLastCommit}
                disabled={committing}
              >
                Undo last commit
              </button>
            </>
          }
        >
          {commitIcon}
          {working ? (amend ? 'Amending…' : 'Committing…') : (blockReason?.replace(/\.$/, '') ?? commitLabel)}
          {!blockReason && !working && <Kbd>{shortcutLabel('mod+Enter')}</Kbd>}
        </SplitButton>
      )}
      {error && <p className="commit-composer-error">{error}</p>}
    </section>
  )
}

export default CommitComposer
