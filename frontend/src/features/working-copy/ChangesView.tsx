import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  Columns2,
  ExternalLink,
  Merge,
  PanelLeftClose,
  PanelLeftOpen,
  Rows2,
  Users,
} from 'lucide-react'
import { useEventCallback } from 'usehooks-ts'
import {
  CommitService,
  type ConflictStateInfo,
  DiffService,
  type FixupTargetInfo,
  type LineSelection,
  TidyService,
} from '@current-client-bindings/app'
import ResizeHandle from '../../components/chrome/ResizeHandle'
import WaveMark from '../../components/chrome/WaveMark'
import CommitComposer from './CommitComposer'
import DiffViewer, { type DiffFocus } from '../diff/DiffViewer'
import DiffViewMenu from '../diff/DiffViewMenu'
import DiffViewModeToggle from '../diff/DiffViewModeToggle'
import { useDiffViewMode } from '../diff/useDiffViewMode'
import { useIgnoreWhitespace } from '../diff/ignoreWhitespace'
import { useMoves, type MoveEnd } from '../diff/moves'
import { useRowMenu } from '../../components/controls/RowActions'
import SegmentedControl from '../../components/controls/SegmentedControl'
import { fixUp } from './fixUp'
import type { FixupRequest } from './FixupDialog'
import FixupStrip from './FixupStrip'
import RiskReport from './RiskReport'
import WorkingTreeFileList from './WorkingTreeFileList'
import { diffStats } from '../diff/diffRows'
import { conflictCount, type ConflictView } from '../diff/conflictRows'
import { errorMessage } from '../../lib/errors'
import { plural } from '../../lib/plural'
import { useChangesCommand } from '../../lib/sidebarCommands'
import { useAsyncData } from '../../lib/useAsyncData'
import { useDialogs } from '../../lib/useDialogs'
import { useHeadCommit } from '../history/useHeadCommit'
import { useResizableWidth } from '../../lib/useResizableWidth'
import { nextSelection, type SectionPaths } from './selection'
import type { WorkingTreeSection, useWorkingTree } from './useWorkingTree'
import { useReviewThreads } from '../../lib/useReviewThreads'
import { useHostLinks } from '../../lib/useHostLinks'
import { useFileOwners } from '../../lib/useFileOwners'
import { filePage, openWebPage } from '../../lib/hostPages'
import { useWorkingTreeActions } from './useWorkingTreeActions'
import { useConflictResolution } from './useConflictResolution'
import ConflictResolver, { OURS_COLOR, THEIRS_COLOR } from '../conflicts/ConflictResolver'
import ProposalsStrip from '../conflicts/ProposalsStrip'
import { keepConflictDrafts } from '../conflicts/drafts'
import { useConflictFile } from '../conflicts/useConflictFile'
import { useWindowKeydown } from '../../lib/useWindowKeydown'
import { shortSha } from '../../lib/text'
import PathText from '../../components/git/PathText'
import './ChangesView.scss'

interface ChangesViewProps {
  repoPath: string
  workingTree: ReturnType<typeof useWorkingTree>
  onPushRequested?: () => void
  onBranchChanged?: () => void
  onCommitted?: (result?: string) => void
  onTidyUp?: () => void
  onFixUpHunks?: (request: FixupRequest) => void
  onReviewProposals?: (paths: string[]) => void
  // The diff takes the file list's space too while a file is open.
  diffExpanded?: boolean
  onDiffExpandedChange?: (expanded: boolean) => void
  initialSelectedPath?: string | null
  onSelectedPathChange?: (path: string | null) => void
  initialDiffScrollTop?: number
  onDiffScrollChange?: (top: number) => void
  initialCommitDraft?: string
  onCommitDraftChange?: (message: string) => void
  showCommitTypePicker?: boolean
  // The merge, rebase, cherry-pick or revert in progress, if any.
  conflict?: ConflictStateInfo | null
  // Rereads the risk report when its rules change.
  riskRulesOff?: string[]
}

function splitDirFile(path: string): { dir: string; file: string } {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? { dir: '', file: path } : { dir: path.slice(0, slash + 1), file: path.slice(slash + 1) }
}

// Below this, a split diff's columns wrap most lines, so unified is the default.
const WIDE_ENOUGH_FOR_SPLIT = 1500
const SPACE_HANDLING_CONTROLS = 'a, button, input, select, summary, textarea, [contenteditable], [role="button"]'

function ChangesView({
  repoPath,
  workingTree,
  onPushRequested,
  onBranchChanged,
  onCommitted,
  onTidyUp,
  onFixUpHunks,
  onReviewProposals,
  diffExpanded = false,
  onDiffExpandedChange,
  initialSelectedPath = null,
  onSelectedPathChange,
  initialDiffScrollTop = 0,
  onDiffScrollChange,
  initialCommitDraft = '',
  onCommitDraftChange,
  showCommitTypePicker = false,
  conflict = null,
  riskRulesOff = [],
}: ChangesViewProps) {
  const reviewThreads = useReviewThreads(repoPath)
  const hostLinks = useHostLinks(repoPath)
  const { files, conflicted, staged, unstaged, loadStatus } = workingTree
  const actions = useWorkingTreeActions(repoPath, loadStatus, onBranchChanged)
  const sideMenu = useRowMenu()
  const conflicts = useConflictResolution(repoPath, conflicted.length > 0, actions.run)
  const { confirm } = useDialogs()
  const [selectedPath, setSelectedPath] = useState<string | null>(initialSelectedPath)
  const selectedOwners = useFileOwners(repoPath, selectedPath ? [selectedPath] : [])[selectedPath ?? '']
  // A staged file's diff is HEAD→index; an unstaged file's is index→working tree.
  const [openSection, setOpenSection] = useState<WorkingTreeSection>('unstaged')
  const [forcedPath, setForcedPath] = useState<string | null>(null)
  const [ignoreWhitespace, setIgnoreWhitespace] = useIgnoreWhitespace()
  const [wideAtFirst] = useState(() => window.innerWidth >= WIDE_ENOUGH_FOR_SPLIT)
  const [viewMode, setViewMode] = useDiffViewMode(wideAtFirst ? 'split' : 'unified')
  const [conflictView, setConflictView] = useState<ConflictView | 'resolve'>('resolve')
  const [externalToolError, setExternalToolError] = useState<string | null>(null)
  const [externalToolBusy, setExternalToolBusy] = useState(false)
  const headCommit = useHeadCommit(repoPath)
  const filesWidth = useResizableWidth('pane-width-changes-files', 318, 240, 640)
  const showsStaged = openSection === 'staged'
  // A new file's diff is the whole file: it's staged or discarded as a file, not by hunk.
  const untracked = !showsStaged && unstaged.some((f) => f.path === selectedPath && f.worktreeStatus === '?')

  // A ref, since a diff remounts when another file loads and has to open at the
  // current value, which the parent doesn't re-render for.
  const diffScrollTop = useRef(initialDiffScrollTop)
  const setDiffScrollTop = (top: number) => {
    diffScrollTop.current = top
    onDiffScrollChange?.(top)
  }

  const selectPath = (path: string | null) => {
    if (path !== selectedPath) setDiffScrollTop(0)
    setSelectedPath(path)
    onSelectedPathChange?.(path)
  }

  const [focusLine, setFocusLine] = useState<DiffFocus | null>(null)

  const openFile = (path: string, section: WorkingTreeSection) => {
    setFocusLine(null)
    selectPath(path)
    setOpenSection(section)
  }

  const openFinding = (path: string, line: number, oldLine: number) => {
    openFile(path, 'staged')
    setFocusLine(line || oldLine ? { line, oldLine } : null)
  }

  const previousLists = useRef<SectionPaths | null>(null)
  const followStatus = useEventCallback(() => {
    const lists = {
      conflicted: conflicted.map((f) => f.path),
      unstaged: unstaged.map((f) => f.path),
      staged: staged.map((f) => f.path),
    }
    const current = selectedPath === null ? null : { path: selectedPath, section: openSection }
    const next = nextSelection(lists, current, previousLists.current)
    previousLists.current = lists
    if (next === current) return
    if (next) openFile(next.path, next.section)
    else selectPath(null)
  })
  useEffect(() => {
    if (files) followStatus()
  }, [files, followStatus])

  // Large files load only after an explicit request, and only for that file.
  // Every status reload (file watcher, staging, hunk actions) also refreshes the open diff.
  const force = forcedPath !== null && forcedPath === selectedPath
  // A staged rename is diffed from its old path, so only the edit shows.
  const origPath = (showsStaged && staged.find((f) => f.path === selectedPath)?.origPath) || ''
  const { data: read, error: diffError } = useAsyncData(
    () => {
      if (!selectedPath) return null
      const diff = showsStaged
        ? DiffService.GetIndexDiff(repoPath, selectedPath, origPath, force, ignoreWhitespace)
        : DiffService.GetWorkingTreeDiff(repoPath, selectedPath, force, ignoreWhitespace)
      return diff.then((diff) => ({ diff, files }))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- files is the refresh key
    [repoPath, selectedPath, showsStaged, origPath, ignoreWhitespace, force],
    { refreshKey: files },
  )
  const diff = read?.diff ?? null

  const moves = useMoves(
    diff,
    selectedPath && `${repoPath}:${showsStaged}`,
    () => DiffService.GetUncommittedMoves(repoPath, showsStaged),
    { version: files, diffVersion: read?.files },
  )
  // Read once the diff is up, so finding whose lines a hunk changes never holds it back.
  const { data: targets } = useAsyncData(
    () =>
      diff?.hunks.length && selectedPath && !untracked && !diff.conflicted
        ? CommitService.GetFixupTargets(repoPath, [selectedPath], showsStaged)
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the diff is of these
    [diff],
    { keepData: true },
  )
  const fixups = useMemo(() => new Map((targets ?? []).map((target) => [target.raw, target])), [targets])
  // The targets as they were when one was clicked, until they're read again.
  const [fixedFrom, setFixedFrom] = useState<FixupTargetInfo[] | null>(null)
  const fixUpHunk = (target: FixupTargetInfo) => {
    setFixedFrom(targets)
    actions.run(
      fixUp(repoPath, showsStaged, [target]).then(
        (result) => {
          onBranchChanged?.()
          onCommitted?.(result)
        },
        (err: unknown) => {
          setFixedFrom(null)
          throw err
        },
      ),
    )
  }
  const tracked = unstaged.filter((f) => f.worktreeStatus !== '?')
  const fixesStaged = (showsStaged && staged.length > 0) || tracked.length === 0
  const fixable = conflicted.length > 0 ? [] : fixesStaged ? staged : tracked
  const openMove = ({ path, line, oldLine }: MoveEnd) => {
    openFile(path, openSection)
    setFocusLine({ line, oldLine })
  }

  // With lines, only those lines of the hunk; otherwise the whole hunk.
  const hunkAction =
    (apply: (path: string, hunk: string, lines?: LineSelection) => Promise<void>) =>
    (hunk: string, lines?: LineSelection) => {
      if (selectedPath) actions.run(apply(selectedPath, hunk, lines))
    }

  const stageHunk = hunkAction((path, hunk, lines) =>
    lines ? DiffService.StageLines(repoPath, path, hunk, lines) : DiffService.StageHunk(repoPath, path, hunk),
  )
  const unstageHunk = hunkAction((path, hunk, lines) =>
    lines ? DiffService.UnstageLines(repoPath, path, hunk, lines) : DiffService.UnstageHunk(repoPath, path, hunk),
  )
  const applyDiscardHunk = hunkAction((path, hunk, lines) =>
    lines
      ? DiffService.DiscardLines(repoPath, path, hunk, lines)
      : (showsStaged ? DiffService.DiscardStagedHunk : DiffService.DiscardHunk)(repoPath, path, hunk),
  )
  const discardHunk = async (hunk: string, lines?: LineSelection) => {
    const count = lines ? lines.added.length + lines.removed.length : 0
    const confirmed = await confirm({
      title: count ? 'Discard lines' : 'Discard hunk',
      message: count
        ? `Discard ${count === 1 ? 'this line' : `these ${count} lines`}? A snapshot goes to Recover first.`
        : showsStaged
          ? 'Discard this staged hunk from the index and the working tree? A snapshot goes to Recover first.'
          : 'Discard this hunk? A snapshot goes to Recover first.',
      confirmLabel: 'Discard',
      destructive: true,
    })
    if (confirmed) applyDiscardHunk(hunk, lines)
  }

  const openInExternalTool = () => {
    if (!selectedPath) return
    setExternalToolError(null)
    setExternalToolBusy(true)
    DiffService.OpenInExternalTool(repoPath, selectedPath, showsStaged)
      .catch((err: unknown) => setExternalToolError(errorMessage(err)))
      .finally(() => setExternalToolBusy(false))
  }

  useWindowKeydown((e) => {
    if (e.code !== 'Space' || !selectedPath) return
    const control = e.target instanceof Element ? e.target.closest(SPACE_HANDLING_CONTROLS) : null
    if (control && !control.matches('.file-row-path')) return
    e.preventDefault()
    const f = (showsStaged ? staged : unstaged).find((x) => x.path === selectedPath)
    if (f) (showsStaged ? actions.unstage : actions.stage)(f)
  })

  // A staged diff disappears once committed. repoVersion must bump so the
  // header's ahead count sees the new commit.
  const afterCommit = (result?: string) => {
    loadStatus()
    onBranchChanged?.()
    onCommitted?.(result)
    if (showsStaged) {
      selectPath(null)
    }
  }

  const openConflict = openSection === 'conflicted' ? conflicted.find((f) => f.path === selectedPath) : undefined
  const resolving = useConflictFile(repoPath, openConflict?.path ?? null, files)
  // Binary files and the like have only one side or the other to choose.
  const resolvable = !resolving.file?.whole
  const shownConflictView = conflictView === 'resolve' && !resolvable ? 'side-by-side' : conflictView
  const showsResolve = !!openConflict && shownConflictView === 'resolve'
  useEffect(() => {
    if (files) {
      keepConflictDrafts(
        repoPath,
        files.filter((f) => f.conflicted).map((f) => f.path),
      )
    }
  }, [files, repoPath])
  const readAgain = async () => {
    const confirmed = await confirm({
      title: 'Read the file again',
      message: 'What was chosen and typed here is discarded, and the file is shown as it is on disk now.',
      confirmLabel: 'Read again',
      destructive: true,
    })
    if (confirmed) resolving.startOver()
  }
  const headSha = headCommit?.sha
  const { data: plan } = useAsyncData(() => (headSha ? TidyService.Plan(repoPath) : null), [repoPath, headSha], {
    keepData: true,
  })
  const rewritable = plan && !plan.hasMerges ? plan.commits : []
  const fixupsWaiting = onTidyUp ? rewritable.filter((commit) => commit.suggested).length : 0
  // Only while there are changes that could belong to an earlier commit.
  const fixUpHunks =
    onFixUpHunks && fixable.length > 0 && rewritable.length > 0
      ? () => onFixUpHunks({ paths: fixable.map((f) => f.path), staged: fixesStaged })
      : undefined
  useChangesCommand('open-in-editor', () => {
    const open = files?.find((f) => f.path === selectedPath)
    if (open) void conflicts.openInEditor(open)
  })
  const fullyStaged =
    selectedPath !== null &&
    staged.some((f) => f.path === selectedPath) &&
    !unstaged.some((f) => f.path === selectedPath)
  const stats = diff ? diffStats(diff) : null
  const { dir, file } = selectedPath ? splitDirFile(selectedPath) : { dir: '', file: '' }

  // With nothing open there'd be nothing to show, so the file list always comes back.
  const expanded = diffExpanded && selectedPath !== null

  return (
    <div className="changes-view">
      <div className="changes-files" style={{ width: filesWidth.width, minWidth: filesWidth.width }} hidden={expanded}>
        <WorkingTreeFileList
          repoPath={repoPath}
          workingTree={workingTree}
          actions={actions}
          conflicts={conflicts}
          openPath={selectedPath}
          openSection={openSection}
          onOpen={openFile}
          threadCounts={reviewThreads.counts}
          onOpenOnHost={
            hostLinks?.blob && headCommit ? (path) => openWebPage(filePage(hostLinks, headCommit.sha, path)) : undefined
          }
          mergeMode={conflict !== null}
        />
        <ProposalsStrip
          repoPath={repoPath}
          paths={conflicted.map((f) => f.path)}
          refreshKey={files}
          onReview={onReviewProposals}
          onUndone={loadStatus}
        />
        <FixupStrip waiting={fixupsWaiting} onFixUp={fixUpHunks} onTidyUp={onTidyUp} />
        <RiskReport repoPath={repoPath} staged={staged} rulesOff={riskRulesOff} onOpen={openFinding} />
        <CommitComposer
          repoPath={repoPath}
          stagedCount={staged.length}
          changedCount={files?.length ?? 0}
          onCommitted={afterCommit}
          onPushRequested={onPushRequested}
          initialMessage={initialCommitDraft}
          onMessageChange={onCommitDraftChange}
          showTypePicker={showCommitTypePicker}
          conflict={conflict}
          onFixUp={fixupsWaiting > 0 ? undefined : fixUpHunks}
        />
      </div>

      {!expanded && <ResizeHandle onDragStart={filesWidth.onDragStart} ariaLabel="Resize file list" />}

      <div className="changes-diff" data-pane="diff">
        {selectedPath ? (
          <>
            <div className="changes-diff-header">
              {onDiffExpandedChange && (
                <button
                  type="button"
                  className="changes-diff-expand"
                  onClick={() => onDiffExpandedChange(!expanded)}
                  aria-label={expanded ? 'Show file list' : 'Expand diff'}
                  title={expanded ? 'Show file list' : 'Expand diff'}
                  aria-pressed={expanded}
                >
                  {expanded ? (
                    <PanelLeftOpen size={14} strokeWidth={1.75} />
                  ) : (
                    <PanelLeftClose size={14} strokeWidth={1.75} />
                  )}
                </button>
              )}
              <span className="changes-diff-path">
                {dir && <PathText path={dir} className="changes-diff-path-dir" />}
                <span className="changes-diff-path-file">{file}</span>
              </span>
              {showsResolve
                ? resolving.file && (
                    <span className="changes-diff-stats changes-conflicts-left">
                      {resolving.left === 0
                        ? resolving.markersLeft
                          ? 'Conflict markers left'
                          : 'No conflicts left'
                        : `${resolving.left} of ${plural(resolving.total, 'conflict')} left`}
                    </span>
                  )
                : diff?.conflicted
                  ? resolvable && (
                      <span className="changes-diff-stats">{plural(conflictCount(diff.hunks), 'conflict')}</span>
                    )
                  : stats && (
                      <span className="changes-diff-stats">
                        <span className="changes-diff-stat-added">+{stats.added}</span>
                        <span className="changes-diff-stat-removed">-{stats.removed}</span>
                        <span className="changes-diff-stat-hunks">{plural(stats.hunks, 'hunk')}</span>
                      </span>
                    )}
              {selectedOwners && selectedOwners.length > 0 && (
                <span className="changes-diff-owners" title={`Code owners: ${selectedOwners.join(' ')}`}>
                  <Users size={12} strokeWidth={1.75} aria-hidden="true" />
                  <span className="changes-diff-owners-names">{selectedOwners.join(' ')}</span>
                  <span className="changes-diff-owners-count">{plural(selectedOwners.length, 'owner')}</span>
                </span>
              )}

              <div className="changes-diff-header-spacer" />

              {openConflict ? (
                <SegmentedControl
                  label="Conflict view"
                  value={shownConflictView}
                  onChange={setConflictView}
                  options={[
                    ...(resolvable ? [{ value: 'resolve' as const, label: 'Resolve', icon: Merge }] : []),
                    { value: 'side-by-side', label: 'Side by side', icon: Columns2 },
                    { value: 'result', label: 'File', icon: Rows2 },
                  ]}
                />
              ) : (
                <DiffViewModeToggle
                  value={viewMode}
                  onChange={(mode) => {
                    setViewMode(mode)
                    if (mode === 'split' && !expanded && window.innerWidth < WIDE_ENOUGH_FOR_SPLIT) {
                      onDiffExpandedChange?.(true)
                    }
                  }}
                />
              )}
              <DiffViewMenu ignoreWhitespace={ignoreWhitespace} onIgnoreWhitespaceChange={setIgnoreWhitespace} />
              <button
                type="button"
                className="changes-diff-external-tool"
                onClick={openInExternalTool}
                disabled={externalToolBusy}
                aria-label="Open in external tool"
                title="Open in external tool"
              >
                <ExternalLink size={14} strokeWidth={1.75} />
              </button>
              {fullyStaged && (
                <span className="changes-diff-staged-badge">
                  <Check size={12} strokeWidth={2} /> Fully staged
                </span>
              )}
            </div>
            {openConflict && (
              <div className="changes-conflict-actions">
                {resolvable ? (
                  <button
                    type="button"
                    aria-haspopup="menu"
                    onClick={sideMenu.open(
                      (['ours', 'theirs'] as const).map((side) => ({
                        label: conflicts.keepLabel(openConflict, side),
                        run: () => void conflicts.keep(openConflict, side),
                      })),
                    )}
                  >
                    Use one side
                    <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                ) : (
                  (['ours', 'theirs'] as const).map((side) => (
                    <button key={side} type="button" onClick={() => void conflicts.keep(openConflict, side)}>
                      {conflicts.keepLabel(openConflict, side)}
                    </button>
                  ))
                )}
                {sideMenu.menu}
                <button type="button" onClick={() => conflicts.openInEditor(openConflict)}>
                  Open in editor
                </button>
                {resolving.dirty && (
                  <button
                    type="button"
                    disabled={resolving.busy || resolving.outdated}
                    title="Writes the choices into the file, which stays conflicted"
                    onClick={() => void resolving.save()}
                  >
                    Save
                  </button>
                )}
                <button
                  type="button"
                  className={
                    (
                      showsResolve
                        ? resolving.file && resolving.left === 0 && !resolving.markersLeft
                        : resolvable && diff && conflictCount(diff.hunks) === 0
                    )
                      ? 'changes-conflict-primary'
                      : undefined
                  }
                  disabled={resolving.busy || resolving.outdated}
                  onClick={() => void conflicts.markResolved(openConflict)}
                >
                  Mark resolved
                </button>
              </div>
            )}
            {externalToolError && <p className="changes-error">Could not open external tool: {externalToolError}</p>}
            {openConflict && resolving.outdated && (
              <p className="changes-conflict-outdated">
                The file has changed on disk since these choices were made, so they can’t be saved.
                <button type="button" onClick={() => void readAgain()}>
                  Read it again…
                </button>
              </p>
            )}
            {openConflict && resolving.error && (
              <p className="changes-error">Could not resolve here: {resolving.error}</p>
            )}
            {showsResolve ? (
              resolving.file ? (
                <ConflictResolver
                  key={selectedPath}
                  path={selectedPath}
                  file={resolving.file}
                  choices={resolving.choices}
                  ours={conflicts.name('ours')}
                  theirs={conflicts.name('theirs')}
                  disabled={resolving.busy}
                  onChoose={resolving.choose}
                />
              ) : (
                !resolving.error && <p className="changes-empty">Reading the conflicts…</p>
              )
            ) : diffError ? (
              <p className="changes-empty">Could not load diff: {diffError}</p>
            ) : diff ? (
              <DiffViewer
                fill
                diff={diff}
                path={selectedPath}
                viewMode={viewMode}
                initialScrollTop={diffScrollTop.current}
                focusLine={focusLine}
                moves={moves}
                onOpenMove={openMove}
                onScrollTopChange={setDiffScrollTop}
                threads={reviewThreads.byPath[selectedPath]}
                outdatedThreads={reviewThreads.outdatedByPath[selectedPath]}
                baseSide={
                  openConflict
                    ? {
                        label: `${conflict?.ours || 'HEAD'} (current branch)`,
                        color: OURS_COLOR,
                      }
                    : showsStaged
                      ? { label: 'HEAD', sha: headCommit ? shortSha(headCommit.sha) : undefined }
                      : { label: untracked ? 'Untracked' : 'Staged' }
                }
                targetSide={
                  openConflict
                    ? {
                        label: `${conflict?.theirs || 'incoming'} (incoming)`,
                        color: THEIRS_COLOR,
                      }
                    : showsStaged
                      ? { label: 'Staged' }
                      : { label: 'Working tree' }
                }
                conflictView={shownConflictView === 'result' ? 'result' : 'side-by-side'}
                onStageHunk={showsStaged || untracked ? undefined : stageHunk}
                onUnstageHunk={showsStaged ? unstageHunk : undefined}
                onDiscardHunk={untracked ? undefined : discardHunk}
                fixups={fixups}
                onFixupHunk={fixUpHunk}
                fixingUp={fixedFrom !== null && fixedFrom === targets}
                canDiscardLines={!showsStaged && !untracked}
                onForceLoad={() => setForcedPath(selectedPath)}
                repoPath={repoPath}
                images={{
                  repoPath,
                  before: showsStaged ? { kind: 'commit', rev: 'HEAD' } : { kind: 'index', rev: '' },
                  after: showsStaged ? { kind: 'index', rev: '' } : { kind: 'worktree', rev: '' },
                }}
              />
            ) : (
              <p className="changes-empty">Loading diff…</p>
            )}
          </>
        ) : (files?.length ?? 0) === 0 ? (
          <div className="changes-clean">
            <WaveMark />
            {headCommit && <p>Last commit</p>}
            {headCommit && (
              <p className="changes-clean-commit">
                <span>{shortSha(headCommit.sha)}</span> {headCommit.subject}
              </p>
            )}
          </div>
        ) : (
          <p className="changes-empty">Select a file to see its diff.</p>
        )}
      </div>
    </div>
  )
}

export default ChangesView
