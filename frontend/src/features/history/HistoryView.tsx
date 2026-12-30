import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type KeyboardEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { BranchService, HistoryService, type CommitInfo, type WorktreeChanges } from '@current-client-bindings/app'
import ContextMenu, { menuAnchor, type ContextMenuState } from '../../components/controls/ContextMenu'
import CommitDetailPanel from './CommitDetailPanel'
import CommitRangePanel from './CommitRangePanel'
import type { DiffFocus } from '../diff/DiffViewer'
import { diffBaseFor } from '../diff/diffMapping'
import CommitFileDiff from './CommitFileDiff'
import CommitRow from './CommitRow'
import { useCommitSizes } from './useCommitSizes'
import WorkingChangesRow from './WorkingChangesRow'
import HistoryToolbar from './HistoryToolbar'
import { FILTER_KEYS, describeSince, typedText } from './typedFilters'
import { buildAsciiGraph } from './asciiGraph'
import { ancestorShas } from './commitAncestry'
import { identityKey } from './identityKey'
import { baseName } from '../../lib/paths'
import { colorsAt } from '../../lib/picture'
import { BREAKING_FILTER } from '../../lib/conventionalCommit'
import { plural } from '../../lib/plural'
import { relativeTime } from '../../lib/relativeTime'
import { useAsyncData } from '../../lib/useAsyncData'
import { useStableValue } from '../../lib/useStableValue'
import { useCommitActions } from './useCommitActions'
import { useCommitGraph } from './useCommitGraph'
import { withWorkingTrees, type WorkingTree } from './workingTrees'
import { graphColumn } from './graphShapes'
import { assignLaneColors, laneNeighbors, withoutRemote } from './laneOwners'
import type { GraphPictureOptions, GraphPictureRow } from './graphPicture'
import SaveGraphDialog, { MOST_ROWS } from './SaveGraphDialog'
import { useLaneColors, type LaneNeighbors } from '../../lib/laneColor'
import { useLaneCount } from './useLaneCount'
import { useRovingRows } from '../../lib/useRovingRows'
import { useResizableWidth } from '../../lib/useResizableWidth'
import { useWindowKeydown } from '../../lib/useWindowKeydown'
import ResizeHandle from '../../components/chrome/ResizeHandle'
import { useCommitHistory } from './useCommitHistory'
import { useHistoryFilter } from './useHistoryFilter'
import { useHistoryScroll } from './useHistoryScroll'
import { useNewCommitFlash } from './useNewCommitFlash'
import { useCopyToClipboard } from '../../lib/useCopyToClipboard'
import { useHeadCommit } from './useHeadCommit'
import { useCurrentUser } from '../../lib/useCurrentUser'
import { useHostLinks } from '../../lib/useHostLinks'
import { useBranchChanges } from '../../lib/useBranchChanges'
import { useCIStatus } from '../../lib/useCIStatus'
import { useDeploymentsBySha } from '../../lib/useDeployments'
import { useReferenceCards } from '../../lib/useReferenceCards'
import { useReviewThreads } from '../../lib/useReviewThreads'
import { useIdentities } from './useIdentities'
import { useRefBadges } from './useRefBadges'
import { commitRowHeight, useDensity } from '../../lib/density'
import { ALL_BRANCHES } from './branchFilter'
import { useOpenReadThrough } from '../../lib/readThrough'
import OverviewStrip from './OverviewStrip'
import './HistoryView.scss'

interface HistoryViewProps {
  repoPath: string
  conventional?: boolean
  initialSelectedSha?: string | null
  // The other end of the range of commits to open with.
  initialRangeEnd?: string | null
  // Only set when initialSelectedSha may be past the first loaded page.
  initialLoadThrough?: number | null
  // Opens History filtered to this branch instead of defaultRef.
  initialRef?: string | null
  // The branch filter to open with, and where a change to it is saved.
  defaultRef?: string
  onRefChange?: (ref: string) => void
  firstParent?: boolean
  onFirstParentChange?: (on: boolean) => void
  // A bar on each row for the lines it changed.
  commitSizes?: boolean
  // The working tree's changed files, from the status App already holds;
  // with any, a row above HEAD says so and opens Changes.
  changedFiles?: number
  worktrees?: WorktreeChanges[]
  onOpenWorktree?: (path: string) => void
  onOpenChanges?: () => void
  onBranchChanged?: () => void
  // App keeps the last-seen top SHA across remounts so new commits can flash.
  previousTopSha?: string | null
  onTopShaChange?: (sha: string) => void
  onSelectedShaChange?: (sha: string | null, rangeEnd: string | null) => void
  currentBranch?: string
  // The branches drawn side by side, which get different colors app-wide.
  onLaneNeighbors?: (neighbors: LaneNeighbors) => void
}

const NO_WORKTREES: WorktreeChanges[] = []

interface HistoryItem {
  commit?: CommitInfo
  tree?: WorkingTree
}

const treeName = ({ branch, path }: WorkingTree) => branch || baseName(path ?? '')

function HistoryView({
  repoPath,
  conventional = false,
  initialSelectedSha = null,
  initialRangeEnd = null,
  initialLoadThrough = null,
  initialRef = null,
  defaultRef = ALL_BRANCHES,
  onRefChange,
  firstParent = false,
  onFirstParentChange,
  commitSizes = false,
  changedFiles = 0,
  onOpenChanges,
  worktrees = NO_WORKTREES,
  onOpenWorktree,
  onBranchChanged,
  previousTopSha,
  onTopShaChange,
  onSelectedShaChange,
  currentBranch,
  onLaneNeighbors,
}: HistoryViewProps) {
  const { data: localBranches } = useAsyncData(() => BranchService.ListLocal(repoPath), [repoPath])
  const branches = useMemo(() => localBranches?.map((b) => b.name), [localBranches])
  const openReadThrough = useOpenReadThrough()
  const upstreams = useMemo(
    () => Object.fromEntries((localBranches ?? []).filter((b) => b.upstream).map((b) => [b.name, b.upstream])),
    [localBranches],
  )
  const { filter, changeFilter, search, setSearch, typed, setTyped } = useHistoryFilter({
    initialRef,
    defaultRef,
    firstParent,
    branches,
    onRefChange,
    onFirstParentChange,
  })
  // All branches reads through the current one, as the status bar counts it.
  const shownBranch = filter.ref === ALL_BRANCHES ? currentBranch : filter.ref || currentBranch
  const { commits, loading, done, error, loadMore, loadThrough } = useCommitHistory(
    repoPath,
    filter,
    initialLoadThrough,
  )
  const head = useHeadCommit(repoPath)
  // Read only where a working-changes row can appear.
  const currentUser = useCurrentUser(changedFiles > 0 && onOpenChanges ? repoPath : null)
  // Only where the commit is in the list, and no filter narrows it.
  const whole = (filter.ref === ALL_BRANCHES || filter.ref === '') && !filter.since && !filter.author && !filter.type
  const trees = useStableValue<WorkingTree[]>(
    whole
      ? [
          ...(changedFiles > 0 && onOpenChanges && head && commits.some((c) => c.sha === head.sha)
            ? [{ id: 'working-tree', parent: head.sha }]
            : []),
          ...worktrees.map((w) => ({ id: `working-tree:${w.path}`, parent: w.head, path: w.path, branch: w.branch })),
        ]
      : [],
  )
  const { nodes, nodeOf } = useCommitGraph(commits, filter.firstParent, trees)
  const refsBySha = useRefBadges(repoPath)
  const rowHeight = commitRowHeight(useDensity())
  const { branchColor, laneColor } = useLaneColors()
  const refsFor = useMemo(() => {
    const others = new Map(trees.filter((tree) => tree.path).map((tree) => [tree.id, tree]))
    return (sha: string) => {
      const tree = others.get(sha)
      if (tree?.branch) return [{ kind: 'branch', name: tree.branch, sha }]
      return refsBySha.get(tree?.parent ?? sha)
    }
  }, [trees, refsBySha])
  const colorsOf = useMemo(() => {
    const colors = assignLaneColors(nodes, refsFor, currentBranch, branchColor, laneColor)
    return new Map(nodes.map((node, i) => [node.sha, colors[i]]))
  }, [nodes, refsFor, currentBranch, branchColor, laneColor])
  const neighbors = useStableValue(
    useMemo(() => laneNeighbors(nodes, refsFor, currentBranch), [nodes, refsFor, currentBranch]),
  )
  useEffect(() => {
    if (nodes.length > 0) onLaneNeighbors?.(neighbors)
  }, [neighbors, nodes.length, onLaneNeighbors])
  const hostLinks = useHostLinks(repoPath)
  // History remounts on every ref move, so the repository path is the only key.
  const changes = useBranchChanges(repoPath)
  const commitTexts = useMemo(() => commits.map((c) => c.subject + '\n' + c.body), [commits])
  const referenceCards = useReferenceCards(repoPath, commitTexts, changes)
  const { identities, colorError, setAuthorColor } = useIdentities(repoPath, commits)
  const commitActions = useCommitActions(repoPath, onBranchChanged, hostLinks)

  const [selectedSha, setSelectedSha] = useState<string | null>(initialSelectedSha)
  // With another commit, the two ends of a range read as one change.
  const [rangeEnd, setRangeEnd] = useState<string | null>(initialRangeEnd)
  // The commit whose Checks a job click asked for.
  const [checksFor, setChecksFor] = useState<string | null>(null)
  const [hideMerges, setHideMerges] = useState(false)
  const [focusedSha, setFocusedSha] = useState<string | null>(null)
  // One highlight at a time: an author (by mailmapped email) or a lane.
  const [highlightedAuthor, setHighlightedAuthor] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  // A file opened from the inspector; it only counts for the commit it was opened from.
  const [openedFile, setOpenedFile] = useState<{
    sha: string
    path: string
    origPath?: string
    focus?: DiffFocus
  } | null>(null)
  const { copied: graphCopied, copy } = useCopyToClipboard()
  const [saving, setSaving] = useState<{
    shown: [number, number]
    width: number
    color: GraphPictureOptions['color']
  } | null>(null)
  const newShas = useNewCommitFlash(commits, previousTopSha, onTopShaChange)
  const parentRef = useRef<HTMLDivElement>(null)

  const inspectorWidth = useResizableWidth('pane-width-history-detail', 340, 280, 640, 'grow-left')
  const closeDetail = () => {
    setSelectedSha(null)
    setRangeEnd(null)
    onSelectedShaChange?.(null, null)
    parentRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  }
  useWindowKeydown((e) => {
    if (
      e.key === 'Escape' &&
      selectedSha &&
      parentRef.current?.offsetParent &&
      !document.querySelector('.modal-panel, .context-menu')
    ) {
      closeDetail()
    }
  })
  const selectSha = (sha: string) => {
    setSelectedSha(sha)
    setRangeEnd(null)
    onSelectedShaChange?.(sha, null)
  }
  // With nothing selected, a range starts at the row that had the focus.
  const leftRow = useRef<string | null>(null)
  const onSelectRow = (sha: string, extend: boolean) => {
    const start = selectedCommit?.sha ?? commits.find((c) => c.sha === leftRow.current)?.sha
    if (extend && start) {
      const end = sha === start ? null : sha
      setSelectedSha(start)
      setRangeEnd(end)
      onSelectedShaChange?.(start, end)
    } else if (sha === selectedSha && !ranged) {
      closeDetail()
    } else {
      selectSha(sha)
    }
  }

  const focusedAncestors = useMemo(() => (focusedSha ? ancestorShas(commits, focusedSha) : null), [commits, focusedSha])
  const onFocusRef = (sha: string) => {
    setHighlightedAuthor(null)
    setFocusedSha((prev) => (prev === sha ? null : sha))
  }
  const highlightAuthor = (email: string) => {
    setFocusedSha(null)
    setHighlightedAuthor((prev) => (prev === email ? null : email))
  }
  useWindowKeydown((e) => {
    if (e.key === 'Escape' && highlightedAuthor) setHighlightedAuthor(null)
  })
  const isDimmed = (commit: CommitInfo) =>
    (focusedAncestors !== null && !focusedAncestors.has(commit.sha)) ||
    (highlightedAuthor !== null && commit.authorEmail !== highlightedAuthor)

  const selectedCommit = selectedSha ? (commits.find((c) => c.sha === selectedSha) ?? null) : null
  const reviewThreads = useReviewThreads(repoPath, undefined, selectedSha ?? undefined)
  const rangeStart = selectedCommit && commits.some((c) => c.sha === rangeEnd) ? selectedCommit.sha : null
  const ranged = rangeStart !== null
  const { data: range, error: rangeError } = useAsyncData(
    () => (rangeStart && rangeEnd ? HistoryService.GetCommitRange(repoPath, rangeStart, rangeEnd) : null),
    [repoPath, rangeStart, rangeEnd],
    // Extending a range keeps what is already marked until the rest is read.
    { keepData: true, cancelSuperseded: true },
  )
  const inRange = useMemo(() => new Set(range?.commits.map((commit) => commit.sha)), [range])
  const isSelected = (sha: string) => sha === selectedSha || (ranged && (sha === rangeEnd || inRange.has(sha)))
  const ends = range && [range.oldest, range.newest]
  // Not while a longer one is read, unlike range.
  const read = rangeStart && rangeEnd && ends?.includes(rangeStart) && ends.includes(rangeEnd) ? range : null
  // What a file opened from the inspector belongs to.
  const openedFor = ranged ? range && `${range.oldest}…${range.newest}` : selectedCommit?.sha
  const opened = openedFor && openedFile?.sha === openedFor ? openedFile : null
  const openedPath = opened?.path ?? null
  const selectedIdentity = selectedCommit
    ? identities.get(identityKey(selectedCommit.authorName, selectedCommit.authorEmail))
    : undefined

  // Graph nodes come from the unfiltered history so filtered rows keep their lanes.
  const text = typedText(search).trim()
  const query = text.toLowerCase()
  const rows = commits
    .map((commit) => ({ commit, graphNode: nodeOf.get(commit.sha) }))
    .filter(({ commit, graphNode }) => {
      if (hideMerges && (graphNode?.parentLanes.length ?? 0) > 1) return false
      if (!query) return true
      return (
        commit.subject.toLowerCase().includes(query) ||
        commit.authorName.toLowerCase().includes(query) ||
        commit.sha.toLowerCase().includes(query)
      )
    })

  const shownTrees = query ? [] : trees.filter((tree) => nodeOf.has(tree.id))
  const items: HistoryItem[] = withWorkingTrees(rows, (row) => row.commit.sha, shownTrees).map((row) =>
    'id' in row ? { tree: row } : row,
  )
  const changedIn = (tree: WorkingTree) =>
    tree.path ? (worktrees.find((w) => w.path === tree.path)?.changed ?? 0) : changedFiles
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
  })
  useEffect(() => virtualizer.measure(), [virtualizer, rowHeight])
  const virtualItems = virtualizer.getVirtualItems()
  const rovingRows = useRovingRows('.commit-row', {
    selectOnMove: '.commit-row:not(.commit-row-working)',
    scrollToEdge: (edge) => virtualizer.scrollToIndex(edge === 'first' ? 0 : items.length - 1),
  })
  const laneCount = useLaneCount(
    virtualItems.flatMap((row) => nodeOf.get(items[row.index].commit?.sha ?? items[row.index].tree!.id) ?? []),
  )
  const deployedAt = useDeploymentsBySha(repoPath)
  const shownCommits = virtualItems.flatMap((row) => items[row.index].commit ?? [])
  const ciMarks = useCIStatus(
    repoPath,
    shownCommits.map((commit) => commit.sha),
  )
  const sizeOf = useCommitSizes(
    repoPath,
    commitSizes ? shownCommits.filter((commit) => commit.parentShas.length < 2) : [],
  )

  // As many as a picture can hold, for the dialog to offer.
  useEffect(() => {
    if (saving) loadThrough(MOST_ROWS - 1)
  }, [saving, loading, loadThrough])

  const jumpTo = useHistoryScroll({
    virtualizer,
    rows: items,
    commits,
    loading,
    done,
    loadMore,
    loadThrough,
    initialSelectedSha,
  })

  const { data: overview } = useAsyncData(
    () => HistoryService.GetHistoryOverview(repoPath, filter),
    [repoPath, filter],
    { keepData: true },
  )
  const { scrollOffset, scrollRect } = virtualizer
  const visibleRange = useMemo(() => {
    if (scrollOffset === null || !scrollRect) return null
    const first = Math.max(0, Math.floor(scrollOffset / rowHeight))
    const last = Math.ceil((scrollOffset + scrollRect.height) / rowHeight)
    const inView = items.slice(first, last + 1).flatMap(({ commit }) => commit ?? [])
    if (inView.length === 0) return null
    return {
      newest: Date.parse(inView[0].date),
      oldest: Date.parse(inView[inView.length - 1].date),
    }
  }, [items, scrollOffset, scrollRect, rowHeight])
  const searchMarkers = useMemo(
    () => (query ? rows.map((row) => ({ kind: 'match', name: row.commit.subject, date: row.commit.date })) : []),
    [rows, query],
  )

  if (error) {
    return <p className="history-empty-state history-empty-state-error">Could not load history: {error}</p>
  }
  // A filter that matches nothing keeps the toolbar, where it can be changed. The box
  // counts as typed, and the filter as applied, which follows it after a pause.
  const typedSearch = search.trim()
  const filtered = typedSearch !== '' || FILTER_KEYS.some((key) => filter[key])
  if (commits.length === 0 && !loading && !filtered) {
    return <p className="history-empty-state">No commits.</p>
  }

  // Copies the visible, filtered rows rather than a fresh git log --graph.
  const copyAsciiGraph = () => {
    copy(
      buildAsciiGraph(
        rows.map(({ commit, graphNode }) => ({
          sha: commit.sha,
          subject: commit.subject,
          lane: graphNode?.lane ?? 0,
          passThrough: graphNode?.passThrough ?? [],
        })),
      ),
    )
  }

  const saveImage = () => {
    const scroller = parentRef.current
    if (!scroller) return
    const first = Math.max(0, Math.floor(scroller.scrollTop / rowHeight))
    const last = Math.ceil((scroller.scrollTop + scroller.clientHeight) / rowHeight)
    const total = items.length
    setSaving({
      shown: [Math.min(first, total - 1), Math.min(last, total)],
      width: scroller.clientWidth,
      color: colorsAt(scroller),
    })
  }

  const pictureRows = (): GraphPictureRow[] =>
    items.flatMap(({ commit, tree }): GraphPictureRow[] => {
      const id = commit?.sha ?? tree!.id
      const node = nodeOf.get(id)
      // More may be loading, ahead of their part of the graph.
      if (!node) return []
      const drawn = { node, colors: colorsOf.get(id) }
      if (!commit) {
        const files = plural(changedIn(tree!), 'uncommitted file')
        return [{ ...drawn, text: tree!.path ? `${treeName(tree!)} · ${files}` : files }]
      }
      return [
        {
          ...drawn,
          commit,
          head: commit.sha === head?.sha,
          dimmed: isDimmed(commit),
          refs: refsBySha.get(commit.sha),
          identity: identities.get(identityKey(commit.authorName, commit.authorEmail)),
          time: relativeTime(new Date(commit.date)),
        },
      ]
    })

  // The list's filters in words. Without names, an author or a search, which may be a
  // person's name, is described rather than quoted.
  const describeList = (names: boolean) =>
    [
      filter.ref === ALL_BRANCHES ? 'all branches' : filter.ref || currentBranch || 'HEAD',
      filter.firstParent && 'first parent only',
      hideMerges && 'without merges',
      typed.since && describeSince(typed.since),
      typed.until && `until ${typed.until}`,
      filter.type && (filter.type === BREAKING_FILTER ? 'breaking changes' : filter.type),
      filter.author && (names ? `by ${filter.author}` : 'by one author'),
      query && (names ? `matching “${text}”` : 'matching a search'),
    ]
      .filter(Boolean)
      .join(', ')

  const commitContextMenu = (commit: CommitInfo) => (e: MouseEvent | KeyboardEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (ranged && !read && !rangeError && isSelected(commit.sha)) return
    if (read && !read.apart && isSelected(commit.sha)) {
      const hashes = read.commits.map((c) => c.sha).join('\n')
      setContextMenu({
        ...menuAnchor(e),
        items: [
          ...commitActions.actionsForRange(read.commits).map((a) => ({
            label: a.label,
            onClick: a.run,
            disabled: a.disabled,
          })),
          {
            label: 'Copy hashes',
            separatorBefore: true,
            onClick: () => void navigator.clipboard.writeText(hashes),
          },
        ],
      })
      return
    }
    selectSha(commit.sha)
    setContextMenu({
      ...menuAnchor(e),
      items: [
        ...commitActions.actionsFor(commit).map((a) => ({
          label: a.label,
          onClick: a.run,
          destructive: a.destructive,
          separatorBefore: a.separatorBefore,
        })),
        {
          label: highlightedAuthor === commit.authorEmail ? 'Clear author highlight' : 'Highlight author’s commits',
          onClick: () => highlightAuthor(commit.authorEmail),
        },
      ],
    })
  }

  return (
    <div className="history-view">
      <div className="history-canvas" data-pane="history">
        {selectedCommit && opened ? (
          <CommitFileDiff
            repoPath={repoPath}
            path={opened.path}
            origPath={opened.origPath}
            focusLine={opened.focus}
            onOpenMove={({ path, origPath, line, oldLine }) =>
              setOpenedFile({ ...opened, path, origPath, focus: { line, oldLine } })
            }
            {...(ranged && range
              ? { base: range.base, sha: range.newest, oldest: range.oldest }
              : { base: diffBaseFor(selectedCommit.parentShas), sha: selectedCommit.sha, reviewThreads })}
            onBack={() => setOpenedFile(null)}
          />
        ) : (
          <>
            <HistoryToolbar
              search={search}
              onSearchChange={setSearch}
              hideMerges={hideMerges}
              onHideMergesChange={setHideMerges}
              branches={branches ?? []}
              filter={filter}
              onFilterChange={changeFilter}
              typed={typed}
              onTypedChange={setTyped}
              showTypeFilter={conventional}
              onCopyAsciiGraph={copyAsciiGraph}
              onSaveImage={rows.length > 0 ? saveImage : undefined}
              readThrough={
                shownBranch && branches?.includes(shownBranch) !== false
                  ? { branch: shownBranch, open: () => openReadThrough({ ref: `refs/heads/${shownBranch}` }) }
                  : undefined
              }
              copied={graphCopied}
            />

            <h2 className="visually-hidden">History</h2>
            {overview && overview.days.length > 0 && (
              <OverviewStrip
                days={overview.days}
                markers={[...overview.markers, ...searchMarkers]}
                visible={visibleRange}
                onJump={jumpTo}
              />
            )}

            <div
              ref={parentRef}
              className="history-scroll"
              style={{ '--graph-width': `${graphColumn(laneCount).width}px` } as CSSProperties}
            >
              <div
                ref={rovingRows}
                role="grid"
                aria-label="Commit history"
                aria-multiselectable="true"
                aria-rowcount={done ? items.length + 1 : -1}
                onFocus={(e) => {
                  const from = e.relatedTarget instanceof Element ? e.relatedTarget : null
                  leftRow.current = from?.closest<HTMLElement>('.commit-row')?.dataset.sha ?? null
                }}
                style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}
              >
                <div role="row" aria-rowindex={1} className="visually-hidden">
                  {['Graph', 'Commit', 'Author', ...(commitSizes ? ['Size'] : []), 'Hash', 'CI', 'Time', 'Actions'].map(
                    (name) => (
                      <span key={name} role="columnheader">
                        {name}
                      </span>
                    ),
                  )}
                </div>
                {virtualItems.map((row) => {
                  const rowStyle = {
                    position: 'absolute' as const,
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: rowHeight,
                    transform: `translateY(${row.start}px)`,
                  }
                  const { commit, tree } = items[row.index]
                  if (!commit) {
                    const { id, path } = tree!
                    return (
                      <WorkingChangesRow
                        key={id}
                        node={nodeOf.get(id)!}
                        colors={colorsOf.get(id)}
                        laneCount={laneCount}
                        rowHeight={rowHeight}
                        sized={commitSizes}
                        changedFiles={changedIn(tree!)}
                        worktree={path ? { path, name: treeName(tree!) } : undefined}
                        user={path ? undefined : currentUser}
                        style={rowStyle}
                        onOpen={() => (path ? onOpenWorktree?.(path) : onOpenChanges?.())}
                      />
                    )
                  }
                  return (
                    <CommitRow
                      key={commit.sha}
                      commit={commit}
                      rowIndex={row.index + 2}
                      graphNode={nodeOf.get(commit.sha)}
                      laneColors={colorsOf.get(commit.sha)}
                      isHead={commit.sha === head?.sha}
                      currentBranch={currentBranch}
                      laneCount={laneCount}
                      hostLinks={hostLinks}
                      changes={changes}
                      repoPath={repoPath}
                      size={commitSizes ? sizeOf(commit) : undefined}
                      ci={ciMarks[commit.sha]}
                      environments={deployedAt.get(commit.sha)}
                      referenceCards={referenceCards}
                      rowHeight={rowHeight}
                      identity={identities.get(identityKey(commit.authorName, commit.authorEmail))}
                      refs={refsBySha.get(commit.sha)}
                      upstreams={upstreams}
                      selected={isSelected(commit.sha)}
                      dimmed={isDimmed(commit)}
                      isNew={newShas.has(commit.sha)}
                      focusedSha={focusedSha}
                      conventional={conventional}
                      onFocusRef={onFocusRef}
                      searchQuery={query}
                      style={rowStyle}
                      onSelect={(extend) => onSelectRow(commit.sha, extend)}
                      onOpenChecks={() => {
                        selectSha(commit.sha)
                        setChecksFor(commit.sha)
                      }}
                      onContextMenu={commitContextMenu(commit)}
                      onHighlightAuthor={() => highlightAuthor(commit.authorEmail)}
                      authorHighlighted={highlightedAuthor === commit.authorEmail}
                    />
                  )
                })}
              </div>
              {loading && <p className="history-loading">Loading…</p>}
              {typedSearch && rows.length === 0 && !loading && (
                <p className="history-empty-state">
                  No commits match <span className="history-empty-filter">{typedSearch}</span>.
                  <button type="button" className="history-empty-clear" onClick={() => setSearch('')}>
                    Clear
                  </button>
                </p>
              )}
              {done && !loading && rows.length > 0 && (
                <p className="history-footer">
                  {plural(rows.length, 'commit')}
                  {filter.ref === ALL_BRANCHES && ' · stashes hidden'}
                </p>
              )}
            </div>
          </>
        )}
      </div>

      {selectedCommit && (
        <>
          <ResizeHandle onDragStart={inspectorWidth.onDragStart} ariaLabel="Resize commit detail" />
          <div className="history-inspector" data-pane="commit-detail" style={{ width: inspectorWidth.width }}>
            {ranged ? (
              <CommitRangePanel
                repoPath={repoPath}
                range={range}
                error={rangeError}
                conventional={conventional}
                hostLinks={hostLinks}
                openedPath={openedPath}
                onOpenFile={(file) =>
                  openedFor && setOpenedFile({ sha: openedFor, path: file.path, origPath: file.origPath })
                }
                onClose={closeDetail}
              />
            ) : (
              <CommitDetailPanel
                onClose={closeDetail}
                repoPath={repoPath}
                commit={selectedCommit}
                identity={selectedIdentity}
                hostLinks={hostLinks}
                referenceCards={referenceCards}
                colorError={colorError}
                onColorChange={(color) => setAuthorColor(selectedCommit.authorName, selectedCommit.authorEmail, color)}
                actions={commitActions.actionsFor(selectedCommit)}
                actionError={commitActions.error}
                openedPath={openedPath}
                onOpenFile={(path) => setOpenedFile({ sha: selectedCommit.sha, path })}
                threadCounts={reviewThreads.counts}
                ci={ciMarks[selectedCommit.sha]}
                checksOpen={checksFor === selectedCommit.sha}
              />
            )}
          </div>
        </>
      )}

      {commitActions.overlays}
      {saving && (
        <SaveGraphDialog
          repoName={baseName(repoPath)}
          about={describeList}
          rows={pictureRows()}
          shown={saving.shown}
          options={{
            width: saving.width,
            rowHeight,
            laneCount,
            upstreams,
            currentBranch,
            laneColor,
            refColor: (ref) => branchColor(withoutRemote(ref), withoutRemote(ref) === currentBranch),
            color: saving.color,
          }}
          onClose={() => setSaving(null)}
        />
      )}
      {contextMenu && <ContextMenu state={contextMenu} onClose={() => setContextMenu(null)} />}
    </div>
  )
}

export default HistoryView
