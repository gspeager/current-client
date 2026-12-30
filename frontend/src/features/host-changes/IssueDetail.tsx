import clsx from 'clsx'
import IdentityBadge from '../../components/git/IdentityBadge'
import { hostUserName, useNameIdentities } from '../../lib/useNameIdentities'
import { useState, type FormEvent, type ReactNode } from 'react'
import { CircleCheck, CircleDot, GitBranch, GitBranchPlus } from 'lucide-react'
import { BranchService, HostService } from '@current-client-bindings/app'
import { Fact, FactList } from '../../components/chrome/FactList'
import HostMarkdown from '../../components/git/HostMarkdown'
import LabelChip from '../../components/git/LabelChip'
import { taskProgress } from './taskProgress'
import { issueBranchName } from '../../lib/branchName'
import { openWebPage } from '../../lib/hostPages'
import { useNewIssue, useTracker } from '../../lib/issuePanel'
import { plural } from '../../lib/plural'
import { relativeTime } from '../../lib/relativeTime'
import { useAsyncData } from '../../lib/useAsyncData'
import '../../components/chrome/dialog.scss'
import './IssuePanel.scss'
import { hostLogo, issueProvider } from '../../components/git/hostLogos'
import { useHostLinks } from '../../lib/useHostLinks'
import ChangeStateLabel from '../../components/git/ChangeStateLabel'
import DialogError from '../../components/chrome/DialogError'
import { useAction } from '../../lib/useAction'

interface IssueDetailProps {
  repoPath: string
  issueKey: string
  // A local branch named after the issue, when the caller knows one.
  branch?: string
  onBranchChanged?: () => void
  // Beside the state in the header, such as the inspector's close button.
  headerAccessory?: ReactNode
  // No top or right inset: the pane lines it up with a pull request's title.
  flush?: boolean
}

// An issue, fetched the first time it opens and kept until the next refresh:
// the Issues tab's pane and the inspector a key opens. Where the tracker
// takes writes, it takes a comment and closes or reopens; each is one
// request on a click, and the pane then reads the cache again.
function IssueDetail({
  repoPath,
  issueKey,
  branch = '',
  onBranchChanged,
  headerAccessory,
  flush = false,
}: IssueDetailProps) {
  const HostIcon = hostLogo(issueProvider(issueKey, useHostLinks(repoPath), useTracker()))
  const { data, error, reload } = useAsyncData(
    () => HostService.IssueDetails(repoPath, issueKey),
    [repoPath, issueKey],
    { keepData: true },
  )
  // Present only with write scope, so it also says whether writes are offered.
  const canWrite = !!useNewIssue()
  const [comment, setComment] = useState('')
  const [running, setRunning] = useState<'comment' | 'state' | 'branch' | null>(null)
  const { error: actionError, setError: setActionError, fail } = useAction()
  const issue = data?.issue
  const writable = canWrite && !!data?.writable
  const closed = issue?.state === 'closed'
  const tasks = data?.descriptionHtml ? taskProgress(data.descriptionHtml) : null

  const run = (kind: 'comment' | 'state' | 'branch', request: () => Promise<unknown>, after: () => void) => {
    setRunning(kind)
    setActionError(null)
    request()
      .then(after)
      .catch(fail)
      .finally(() => setRunning(null))
  }
  const submitComment = (e: FormEvent) => {
    e.preventDefault()
    if (comment.trim())
      run(
        'comment',
        () => HostService.CommentOnIssue(repoPath, issueKey, comment),
        () => {
          setComment('')
          reload()
        },
      )
  }
  const [stateResult, setStateResult] = useState<string | null>(null)
  const toggleState = () => {
    setStateResult(null)
    run(
      'state',
      () => HostService.SetIssueState(repoPath, issueKey, closed),
      () => {
        setStateResult(`${closed ? 'Reopened' : 'Closed'} ${data?.reference ?? issueKey} on the host`)
        reload()
      },
    )
  }
  const switchToBranch = () => {
    if (!issue) return
    const name = branch || issueBranchName(issue.number || issue.key, issue.title)
    run(
      'branch',
      () =>
        branch
          ? BranchService.CheckoutBranch(repoPath, name)
          : BranchService.CreateBranch(repoPath, name).then(() => BranchService.CheckoutBranch(repoPath, name)),
      () => onBranchChanged?.(),
    )
  }

  const identities = useNameIdentities(
    [data?.issue.author, ...(data?.comments ?? []).map((c) => c.author)].flatMap((a) => (a ? [hostUserName(a)] : [])),
    repoPath,
  )
  return (
    <article
      className={clsx('issue-detail', flush && 'issue-detail-flush')}
      data-pane="issue-detail"
      aria-label={data?.reference ?? issueKey}
    >
      <header className="issue-detail-header">
        <span className="issue-detail-reference">{data?.reference ?? issueKey}</span>
        {issue?.state && <ChangeStateLabel state={issue.state} issue />}
        {issue && <h3 className="host-change-detail-title issue-detail-title">{issue.title}</h3>}
        {issue && (
          <div className="host-change-actions">
            {writable && (
              <button type="button" className="host-change-button" disabled={running !== null} onClick={toggleState}>
                {closed ? <CircleDot size={14} strokeWidth={1.75} /> : <CircleCheck size={14} strokeWidth={1.75} />}
                {running === 'state' ? (closed ? 'Reopening…' : 'Closing…') : closed ? 'Reopen issue' : 'Close issue'}
              </button>
            )}
            <button type="button" className="host-change-button" disabled={running !== null} onClick={switchToBranch}>
              {branch ? <GitBranch size={14} strokeWidth={1.75} /> : <GitBranchPlus size={14} strokeWidth={1.75} />}
              {branch ? `Check out ${branch}` : 'New branch from issue'}
            </button>
            <button
              type="button"
              className="host-change-button host-change-button-quiet"
              onClick={() => openWebPage(issue.webUrl)}
              disabled={!issue.webUrl}
            >
              <HostIcon size={14} strokeWidth={1.75} />
              Open on host
            </button>
          </div>
        )}
        {stateResult && (
          <p className="issue-detail-result" role="status">
            {stateResult}
          </p>
        )}
        {headerAccessory}
      </header>
      <div className="issue-panel-body">
        {error && <DialogError>Could not load the issue: {error}</DialogError>}
        {!data && !error && <p className="issue-panel-hint">Loading…</p>}
        {data && issue && (
          <div className="issue-panel-columns">
            <div className="issue-panel-main">
              {data.descriptionHtml ? (
                <HostMarkdown html={data.descriptionHtml} className="issue-panel-description" />
              ) : (
                <p className="issue-panel-hint">No description.</p>
              )}
              <section className="issue-panel-comments" aria-label="Comments">
                <h4 className="issue-panel-comments-title">{plural(data.comments.length, 'comment')}</h4>
                {data.comments.map((c, i) => {
                  const name = hostUserName(c.author)
                  const identity = identities.get(name)
                  return (
                    <article key={i} className="issue-panel-comment">
                      <p className="issue-panel-comment-head">
                        {identity && <IdentityBadge identity={identity} name={name} email="" size={20} />}
                        <span className="issue-panel-comment-author">{identity?.displayName ?? name}</span>
                        <span className="issue-panel-comment-time">{relativeTime(new Date(c.createdAt))}</span>
                      </p>
                      <HostMarkdown html={c.bodyHtml} className="issue-panel-comment-body" />
                    </article>
                  )
                })}
              </section>
            </div>
            <div className="issue-panel-aside">
              <FactList>
                <Fact label="Author">
                  {identities.get(hostUserName(issue.author))?.displayName ?? hostUserName(issue.author)}
                </Fact>
                <Fact label="Opened">{relativeTime(new Date(issue.createdAt))}</Fact>
                {issue.milestone && <Fact label="Milestone">{issue.milestone}</Fact>}
                {issue.labels.length > 0 && (
                  <Fact label="Labels" className="issue-panel-labels">
                    {issue.labels.map((label) => (
                      <LabelChip key={label} label={label} />
                    ))}
                  </Fact>
                )}
                {tasks && (
                  <Fact label="Tasks" className="issue-panel-tasks">
                    <progress
                      value={tasks.done}
                      max={tasks.total}
                      aria-label={`${tasks.done} of ${tasks.total} tasks done`}
                    />
                    {tasks.done} of {tasks.total}
                  </Fact>
                )}
                {branch && (
                  <Fact label="Branch" className="fact-list-data">
                    {branch}
                  </Fact>
                )}
              </FactList>
            </div>
          </div>
        )}
      </div>
      {actionError && (
        <p className="dialog-error issue-detail-error" role="alert">
          {actionError}
        </p>
      )}
      {writable && (
        <form className="issue-detail-footer" onSubmit={submitComment}>
          <textarea
            className="dialog-input issue-panel-reply-input"
            aria-label="Comment"
            placeholder="Comment"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={1}
          />
          <button
            type="submit"
            className="dialog-button dialog-button-primary issue-detail-comment"
            disabled={!comment.trim() || running !== null}
          >
            {running === 'comment' ? 'Commenting…' : 'Comment'}
          </button>
        </form>
      )}
    </article>
  )
}

export default IssueDetail
