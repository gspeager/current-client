import clsx from 'clsx'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ImageDown } from 'lucide-react'
import { useDebounceValue } from 'usehooks-ts'
import {
  BranchService,
  ExploreService,
  TagService,
  WorktreeService,
  type ExploreComparison,
  type MapChangeInfo,
} from '@current-client-bindings/app'
import LoadingLine from '../../components/chrome/LoadingLine'
import SaveImageDialog from '../../components/chrome/SaveImageDialog'
import SegmentedControl from '../../components/controls/SegmentedControl'
import Checkbox from '../../components/forms/Checkbox'
import { baseName } from '../../lib/paths'
import { withHeading, type HeadingColors, type Picture } from '../../lib/picture'
import { plural } from '../../lib/plural'
import { localDate, relativeTime } from '../../lib/relativeTime'
import { useAsyncData } from '../../lib/useAsyncData'
import { useCurrentClientRoot } from '../../lib/currentClientRoot'
import CompareModal from '../history/CompareModal'
import { useFileTools } from '../history/useFileTools'
import { useOpenReadThrough } from '../../lib/readThrough'
import CodeMap from './CodeMap'
import ComparisonSelect from './ComparisonSelect'
import FolderPath from './FolderPath'
import StructureView from './StructureView'
import TimelineView from './TimelineView'
import { folderAreas, slotFinder, type FolderArea } from './folderAreas'
import { readMapColors, type MapColors } from './drawMap'
import { describeEdits, EDIT_WINDOWS, editLegend, editStep, LIVE, type EditedFile } from './edits'
import { inFolder, type MapItem, type MapLayout } from './mapLayout'
import { mapPicture, type LegendEntry } from './mapPicture'
import { readTimelineColors, timelinePicture } from './drawTimeline'
import type { LanesBy, Span } from './timelineLanes'
import type { TimelineLayout } from './timelineLayout'
import { ageLegend, ageStep, commitSteps, type Step, type StepLegend } from './mapSteps'
import { useEdits } from './useEdits'
import './ExploreView.scss'

const PERIODS = [
  { label: '30 days', words: 'in 30 days' },
  { label: '90 days', words: 'in 90 days' },
  { label: 'A year', words: 'in a year' },
  { label: 'All', words: '' },
]

const STATUS: Record<string, string> = {
  A: 'Added',
  M: 'Modified',
  T: 'Type changed',
  R: 'Renamed',
  D: 'Deleted',
}

const CHANGE_KEYS = [
  ...['A', 'M', 'R', 'D'].map((letter) => ({ letter, label: STATUS[letter] })),
  { letter: '!', label: 'Predicted to conflict' },
]

const DELETED_KEY = { letter: 'D', label: STATUS.D }
const SHARED_KEY = { letter: '2', label: 'Worktrees that edited it' }

interface ExploreViewProps {
  repoPath: string
  currentBranch: string | null
  repoVersion: number
  // Changes with uncommitted edits as well.
  workingVersion: unknown
  conventional?: boolean
  onOpenWorkingFile: (path: string) => void
  // One view with its comparison set by the caller, such as Handoff, without the
  // choice of either. The comparison must keep its identity between renders.
  fixed?: { view: 'changes' | 'structure'; comparison: ExploreComparison }
}

// Explore's modes share what's being compared and the folder that fills the view.
function ExploreView({
  repoPath,
  currentBranch,
  repoVersion,
  workingVersion,
  conventional = false,
  onOpenWorkingFile,
  fixed,
}: ExploreViewProps) {
  const [chosenView, setView] = useState<'code' | 'changes' | 'structure' | 'timeline'>('code')
  const [chosenCompared, setStructureCompared] = useState(false)
  const [folder, setFolder] = useState('')
  const [chosenComparison, setComparison] = useState<ExploreComparison>({ kind: 'working', ref: '' })
  const view = fixed?.view ?? chosenView
  const structureCompared = !!fixed || chosenCompared
  const comparison = fixed?.comparison ?? chosenComparison
  // Today or this week, which only Timeline offers, in place of the comparison.
  const [span, setSpan] = useState<Span | null>(null)
  const [timeline, setTimeline] = useState<TimelineLayout | null>(null)
  const [lanesBy, setLanesBy] = useState<LanesBy>('folders')
  const [coloring, setColoring] = useState<'commits' | 'age' | 'edited'>('commits')
  const [period, setPeriod] = useState(1)
  const [shown, setShown] = useState({ test: true, generated: true, lockfile: false, binary: false })
  // An index into releases, oldest first; null or past the last is HEAD.
  const [position, setPosition] = useState<number | null>(null)
  const [active, setActive] = useState<MapItem | null>(null)
  const [comparing, setComparing] = useState<string | null>(null)
  const [saving, setSaving] = useState<{ picture: Picture; about: string; colors: HeadingColors } | null>(null)
  const [editWindow, setEditWindow] = useState(0)
  const [allWorktrees, setAllWorktrees] = useState(false)
  const [paused, setPaused] = useState(false)
  const { active: onScreen } = useCurrentClientRoot()
  const layout = useRef<MapLayout | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const readThrough = useOpenReadThrough()
  const tools = useFileTools(repoPath)

  const { data: tags } = useAsyncData(() => TagService.ListTags(repoPath), [repoPath], { refreshKey: repoVersion })
  const { data: branches } = useAsyncData(() => BranchService.ListLocal(repoPath), [repoPath], {
    refreshKey: repoVersion,
  })
  // Git lists the newest first.
  const releases = useMemo(() => [...(tags ?? [])].reverse(), [tags])
  const release = position === null ? null : (releases[position] ?? null)
  // Debounced, so dragging the slider doesn't read every release it passes.
  const [settled] = useDebounceValue(release?.name ?? 'HEAD', 120)
  const { data: atHead, error } = useAsyncData(() => ExploreService.Files(repoPath, 'HEAD'), [repoPath], {
    refreshKey: repoVersion,
  })
  const editing = view === 'code' && coloring === 'edited'
  const editMinutes = EDIT_WINDOWS[editWindow].minutes
  const now = useHeld(atHead, editing && paused)
  const { data: worktrees } = useAsyncData(
    () => (editing ? WorktreeService.List(repoPath) : null),
    [repoPath, editing],
    {
      refreshKey: repoVersion,
    },
  )
  const severalWorktrees = (worktrees?.length ?? 0) > 1
  const everywhere = allWorktrees && severalWorktrees
  const edits = useEdits(repoPath, {
    on: coloring === 'edited' && (onScreen || paused),
    paused: paused || !editing,
    all: everywhere,
    window: editWindow,
    openName: currentBranch ?? baseName(repoPath),
    version: workingVersion,
  })
  const { data: then, error: thenError } = useAsyncData(
    () =>
      settled === 'HEAD'
        ? null
        : ExploreService.Files(repoPath, `refs/tags/${settled}`).then((files) => ({ files, release: settled })),
    [repoPath, settled],
    { keepData: true },
  )
  const { data: activity, error: activityError } = useAsyncData(() => ExploreService.Activity(repoPath), [repoPath], {
    refreshKey: repoVersion,
  })
  const { data: changes, error: changesError } = useAsyncData(
    () =>
      view === 'changes'
        ? ExploreService.Changes(repoPath, comparison).then((found) => ({ ...found, comparison }))
        : null,
    [repoPath, view, comparison],
    { refreshKey: workingVersion, keepData: true },
  )

  const code = useMemo(() => (now ?? []).filter((f) => f.kind !== 'lockfile'), [now])
  const areas = useMemo(() => folderAreas(code), [code])
  const slotOf = useMemo(() => slotFinder(areas), [areas])
  const listed = useCallback(
    (file: { kind: string; binary?: boolean }) =>
      (!file.binary || shown.binary) && (file.kind === '' || shown[file.kind as keyof typeof shown]),
    [shown],
  )

  const atRelease = settled !== 'HEAD' && !editing
  const files = useMemo(() => ((atRelease ? then?.files : now) ?? []).filter(listed), [atRelease, then, now, listed])
  const commitsOf = useCallback((path: string) => activity?.files[path]?.commits?.[period] ?? 0, [activity, period])
  const steps = useMemo(() => commitSteps(files.map((f) => commitsOf(f.path))), [files, commitsOf])
  const editedFiles = useMemo(() => edits.files.filter(({ touches }) => listed(touches[0].file)), [edits.files, listed])
  const editOf = useMemo(() => new Map(editedFiles.map((file) => [file.path, file])), [editedFiles])
  const known = useMemo(() => new Set((now ?? []).map((f) => f.path)), [now])
  const editItems = useMemo(() => {
    if (!editing) return []
    // A file that isn't in HEAD yet, here or in another worktree.
    const added = editedFiles.flatMap(({ path, touches }) => {
      const written = touches.find(({ file }) => !file.deleted)?.file
      return written && !known.has(path) ? [written] : []
    })
    return [...files, ...added].map((f): MapItem => {
      const touches = editOf.get(f.path)?.touches ?? []
      return {
        path: f.path,
        size: f.lines,
        slot: slotOf(f.path),
        step: touches.length ? editStep(touches[0].file.written, edits.now, editWindow) : 1,
        status: touches[0]?.file.deleted ? 'D' : undefined,
        worktrees: touches.length > 1 ? touches.length : undefined,
      }
    })
  }, [editing, files, known, editedFiles, edits.now, editOf, slotOf, editWindow])
  const codeItems = useMemo(() => {
    const time = Date.now()
    const stepOf = (path: string): Step => {
      if (atRelease) return 2
      if (coloring === 'commits') return steps.stepOf(commitsOf(path))
      const last = activity?.files[path]?.last
      return ageStep(last ? Date.parse(last) : undefined, time)
    }
    return files.map((f): MapItem => ({ path: f.path, size: f.lines, slot: slotOf(f.path), step: stepOf(f.path) }))
  }, [files, steps, coloring, atRelease, slotOf, activity, commitsOf])
  const changed = useMemo(() => (changes?.files ?? []).filter(listed), [changes, listed])
  const changeItems = useMemo(
    () =>
      changed.map((f): MapItem => ({
        path: f.path,
        size: f.added + f.removed,
        slot: slotOf(f.path),
        // The name, the letter and the outline say what changed, so the fill stays quiet.
        step: 1,
        status: f.status,
        conflict: f.conflict,
      })),
    [changed, slotOf],
  )
  const items = editing ? editItems : view === 'code' ? codeItems : changeItems
  const changeOf = useMemo(() => new Map(changed.map((f) => [f.path, f])), [changed])
  // The folder stays chosen while nothing in it is shown, and shows itself again.
  const root = items.some((item) => inFolder(item.path, folder)) ? folder : ''
  const within = items.filter((item) => inFolder(item.path, root))

  const describe = (item: MapItem): string => {
    const change = changeOf.get(item.path)
    if (view === 'changes' && change) return describeChange(change)
    const lines = `${item.path}, ${plural(item.size, 'line')}`
    if (atRelease) return `${lines} at ${settled}`
    if (editing) {
      const edited = editOf.get(item.path)
      const words = edited ? describeEdits(edited, everywhere) : `not written in the last ${editMinutes} minutes`
      return `${lines}, ${words}`
    }
    if (!activity) return lines
    const file = activity.files[item.path]
    const commits = `${plural(commitsOf(item.path), 'commit')}${PERIODS[period].words && ` ${PERIODS[period].words}`}`
    const last = file ? `changed ${relativeTime(new Date(file.last))}` : 'changed earlier'
    return `${lines}, ${commits}, ${last}`
  }

  const uncommitted = (path: string) => edits.open.some((file) => file.path === path && !file.committed)

  const openCompared = (path: string) => {
    if (comparison.kind === 'working') onOpenWorkingFile(path)
    else if (comparison.kind === 'branch') {
      readThrough({ ref: `refs/heads/${comparison.ref}`, uncommitted: false, at: { path, line: 0 } })
    } else setComparing(path)
  }

  const open = (item: MapItem) => {
    if (view !== 'code') openCompared(item.path)
    else if (editing && uncommitted(item.path)) onOpenWorkingFile(item.path)
    else tools.openHistory(item.path)
  }

  const save = () => {
    if (view === 'timeline') {
      if (!timeline || !box.current) return
      const colors = readTimelineColors(box.current)
      setSaving({
        picture: timelinePicture(timeline, colors),
        about: [
          lanesBy === 'authors' ? 'Timeline by author' : 'Timeline',
          folder,
          span ? SPANS[span] : comparisonName(comparison),
        ]
          .filter(Boolean)
          .join(', '),
        colors: { ground: colors.ground, name: colors.name, muted: colors.muted },
      })
      return
    }
    if (!layout.current || !box.current) return
    const colors = readMapColors(box.current)
    const about =
      view === 'code'
        ? [
            'Code map',
            root,
            atRelease
              ? then?.release
              : editing
                ? `edited in the last ${editMinutes} minutes`
                : coloring === 'age'
                  ? 'by age'
                  : `commits ${PERIODS[period].words || 'of all time'}`,
          ]
        : ['Changes', root, changes && comparisonName(changes.comparison, changes.target)]
    setSaving({
      picture: mapPicture(layout.current, legendEntries(drawn, legend, letters, colors), colors),
      about: about.filter(Boolean).join(', '),
      colors: { ground: colors.ground, name: colors.name, muted: colors.muted },
    })
  }

  const legend: StepLegend[] =
    view === 'changes' || atRelease
      ? []
      : editing
        ? editLegend(editWindow)
        : coloring === 'commits'
          ? steps.legend
          : ageLegend
  const letters =
    view === 'changes' ? CHANGE_KEYS : editing ? (everywhere ? [DELETED_KEY, SHARED_KEY] : [DELETED_KEY]) : []
  const failure = view === 'code' ? (error ?? (atRelease ? thenError : null)) : changesError
  const loading = view === 'code' ? (atRelease ? !then : !now) : !changes
  const mapShown = view === 'code' || view === 'changes'
  const newest = editedFiles[0]?.touches[0].file
  const live = !paused && newest && edits.now - newest.written < LIVE ? newest.path : null
  const total = within.reduce((sum, item) => sum + item.size, 0)
  // The legend names the folders that are drawn, and no others.
  const slots = new Set(within.map((item) => item.slot))
  const drawn = { areas: areas.filter((area) => slots.has(area.slot) && area.slot > 0), others: slots.has(0) }
  const stepsTitle =
    legend.length === 0
      ? ''
      : editing
        ? 'Last written'
        : coloring === 'age'
          ? 'Last changed'
          : `Commits ${PERIODS[period].words || 'of all time'}`

  return (
    <div className="explore-view" ref={box} aria-busy={mapShown && !failure && loading}>
      <h2 className="visually-hidden">Explore</h2>
      <div className="explore-toolbar">
        {!fixed && (
          <SegmentedControl
            label="Explore view"
            value={view}
            onChange={setView}
            options={[
              { value: 'code', label: 'Code' },
              { value: 'changes', label: 'Changes' },
              { value: 'structure', label: 'Structure' },
              { value: 'timeline', label: 'Timeline' },
            ]}
          />
        )}
        {view === 'code' ? (
          <>
            <SegmentedControl
              label="Color by"
              value={coloring}
              onChange={(next) => {
                setColoring(next)
                setPaused(false)
              }}
              options={[
                { value: 'commits', label: 'Commits' },
                { value: 'age', label: 'Age' },
                { value: 'edited', label: 'Just edited' },
              ]}
            />
            {coloring === 'commits' && (
              <select
                className="explore-select"
                aria-label="Period"
                value={period}
                onChange={(e) => setPeriod(Number(e.target.value))}
              >
                {PERIODS.map(({ label }, i) => (
                  <option key={label} value={i}>
                    {label}
                  </option>
                ))}
              </select>
            )}
            {editing && (
              <>
                <select
                  className="explore-select"
                  aria-label="Edited in"
                  value={editWindow}
                  onChange={(e) => setEditWindow(Number(e.target.value))}
                >
                  {EDIT_WINDOWS.map(({ minutes }, i) => (
                    <option key={minutes} value={i}>
                      {minutes} minutes
                    </option>
                  ))}
                </select>
                {severalWorktrees && (
                  <select
                    className="explore-select"
                    aria-label="Worktrees"
                    // The others are read only when they're asked for, which a pause would keep from the map.
                    disabled={paused}
                    value={allWorktrees ? 'all' : 'open'}
                    onChange={(e) => setAllWorktrees(e.target.value === 'all')}
                  >
                    <option value="open">This worktree</option>
                    <option value="all">All worktrees</option>
                  </select>
                )}
                <button type="button" className="explore-pause" onClick={() => setPaused(!paused)}>
                  {paused ? 'Resume' : 'Pause'}
                </button>
              </>
            )}
          </>
        ) : (
          !fixed && (
            <ComparisonSelect
              value={
                view === 'structure' && !structureCompared
                  ? null
                  : view === 'timeline' && span
                    ? { kind: span, ref: '' }
                    : comparison
              }
              none={view === 'structure' ? 'Not compared' : undefined}
              spans={view === 'timeline'}
              branches={branches ?? []}
              releases={[...releases].reverse()}
              currentBranch={currentBranch}
              onChange={(next) => {
                const picked = next && next.kind in SPANS ? (next.kind as Span) : null
                setSpan(picked)
                if (picked) return
                setStructureCompared(!!next)
                if (next) setComparison(next)
              }}
            />
          )
        )}
        {view === 'timeline' && (
          <SegmentedControl
            label="Lanes"
            value={lanesBy}
            onChange={setLanesBy}
            options={[
              { value: 'folders', label: 'Folders' },
              { value: 'authors', label: 'Authors' },
            ]}
          />
        )}
        {view !== 'structure' && (
          <>
            <div className="explore-shown" role="group" aria-label="Show">
              <Checkbox checked={shown.test} onChange={(test) => setShown({ ...shown, test })} label="Tests" />
              <Checkbox
                checked={shown.generated}
                onChange={(generated) => setShown({ ...shown, generated })}
                label="Generated"
              />
              <Checkbox
                checked={shown.lockfile}
                onChange={(lockfile) => setShown({ ...shown, lockfile })}
                label="Lockfiles"
              />
              {view !== 'timeline' && (
                <Checkbox checked={shown.binary} onChange={(binary) => setShown({ ...shown, binary })} label="Binary" />
              )}
            </div>
            <button
              type="button"
              className="explore-save"
              disabled={view === 'timeline' ? !timeline : !!failure || loading || items.length === 0}
              onClick={save}
              aria-label="Save as image"
              title="Save as image"
            >
              <ImageDown size={16} strokeWidth={1.75} />
            </button>
          </>
        )}
      </div>
      {view === 'structure' ? (
        <StructureView
          repoPath={repoPath}
          folder={folder}
          onFolder={setFolder}
          comparison={structureCompared ? comparison : null}
          version={workingVersion}
          conventional={conventional}
          commitsOf={(path) => activity?.files[path]?.commits?.[PERIODS.length - 1]}
          onHistory={tools.openHistory}
          onBlame={tools.openBlame}
          onDiff={openCompared}
        />
      ) : view === 'timeline' ? (
        <TimelineView
          repoPath={repoPath}
          comparison={comparison}
          span={span}
          by={lanesBy}
          version={workingVersion}
          code={code}
          slotOf={slotOf}
          listed={listed}
          tags={releases}
          folder={folder}
          onFolder={setFolder}
          onOpenWorkingFile={onOpenWorkingFile}
          onLayout={setTimeline}
        />
      ) : (
        <>
          <div className="explore-toolbar">
            <FolderPath folder={root} onFolder={setFolder} />
            <span className="explore-total">
              {within.length.toLocaleString()} {within.length === 1 ? 'file' : 'files'} · {total.toLocaleString()}{' '}
              {view === 'code' ? 'lines' : 'lines changed'}
            </span>
            {view === 'code' && !editing && releases.length > 0 && (
              <label className="explore-release">
                <span className="explore-key">Code at</span>
                <span className="explore-release-name">{release?.name ?? 'Now'}</span>
                <input
                  type="range"
                  min={0}
                  max={releases.length}
                  value={position ?? releases.length}
                  aria-label="Release"
                  aria-valuetext={release?.name ?? 'Now'}
                  onChange={(e) =>
                    setPosition(Number(e.target.value) >= releases.length ? null : Number(e.target.value))
                  }
                />
              </label>
            )}
            {view === 'changes' && changes?.target && <span className="explore-note">against {changes.target}</span>}
            {view === 'changes' && comparison.kind === 'branch' && changes && !changes.predicted && (
              <span className="explore-note">Conflicts need Git 2.38 or newer</span>
            )}
            {view === 'changes' && (changes?.skipped ?? 0) > 0 && (
              <span className="explore-note">{plural(changes!.skipped, 'large untracked file')} left out</span>
            )}
          </div>
          {failure ? (
            <p className="explore-message explore-error">{failure}</p>
          ) : loading ? (
            <LoadingLine className="explore-message">Reading files…</LoadingLine>
          ) : items.length === 0 ? (
            <p className="explore-message">
              {view === 'code'
                ? 'No files to show.'
                : comparison.kind === 'branch' && !changes?.target
                  ? 'This repository has no default branch to compare with.'
                  : 'Nothing has changed.'}
            </p>
          ) : (
            <CodeMap
              items={items}
              root={root}
              label={view === 'code' ? 'Code map' : 'Map of the changes'}
              describe={describe}
              onOpen={open}
              onMenu={(e, item) =>
                tools.openMenu(
                  e,
                  tools.pathItems(item.path, view === 'code' ? known.has(item.path) : !/[AD]/.test(item.status!)),
                )
              }
              onRoot={setFolder}
              onActive={setActive}
              onLayout={(next) => (layout.current = next)}
              live={editing ? live : undefined}
            />
          )}
          <div className="explore-facts">
            {active ? (
              <span className="explore-fact">{describe(active)}</span>
            ) : (
              <span className="explore-hint">
                {(editing ? edits.error : activityError) ??
                  (editing
                    ? editSummary(editedFiles, editMinutes, everywhere)
                    : view === 'code' && atRelease
                      ? 'Brightness is off at a release.'
                      : view === 'code' && activity?.limit
                        ? `Commits are counted over the last ${activity.limit.toLocaleString()}.`
                        : 'A tile is a file. A folder’s name opens it.')}
              </span>
            )}
          </div>
          <Legend folders={drawn} steps={legend} stepsTitle={stepsTitle} letters={letters} />
        </>
      )}
      {tools.overlays}
      {saving && (
        <SaveImageDialog
          name={`${baseName(repoPath)}-${view === 'code' ? 'code-map' : view}`}
          picture={() =>
            withHeading(saving.picture, {
              title: baseName(repoPath),
              about: saving.about,
              date: localDate(),
              colors: saving.colors,
            })
          }
          onClose={() => setSaving(null)}
        />
      )}
      {comparing !== null && (
        <CompareModal
          repoPath={repoPath}
          initialFromRef={comparison.ref}
          initialToRef="HEAD"
          initialPath={comparing}
          onClose={() => setComparing(null)}
        />
      )}
    </div>
  )
}

function editSummary(files: EditedFile[], minutes: number, named: boolean): string {
  if (files.length === 0) return `Nothing written in the last ${minutes} minutes.`
  const { path, touches } = files[0]
  const latest = describeEdits({ path, touches: touches.slice(0, 1) }, named)
  return `${plural(files.length, 'file')} in the last ${minutes} minutes. Latest: ${path}, ${latest}.`
}

// The value as it was when held turned on, for as long as it's on.
function useHeld<T>(value: T, held: boolean): T {
  const [kept, setKept] = useState(value)
  if (!held && kept !== value) setKept(value)
  return held ? kept : value
}

function describeChange({ path, origPath, status, added, removed, binary, conflict }: MapChangeInfo): string {
  const what = STATUS[status] ?? status
  const from = origPath ? ` from ${origPath}` : ''
  const lines = binary ? 'binary' : `+${added} -${removed}`
  return `${path}, ${what.toLowerCase()}${from}, ${lines}${conflict ? ', predicted to conflict' : ''}`
}

const SPANS: Record<Span, string> = { today: 'today', week: 'this week' }

function comparisonName({ kind, ref }: ExploreComparison, target?: string): string {
  if (kind === 'working') return 'uncommitted'
  if (kind === 'branch') return target ? `${ref} against ${target}` : `${ref} since its base`
  return `since ${ref}`
}

// The folders drawn, and whether any of the rest are.
interface DrawnFolders {
  areas: FolderArea[]
  others: boolean
}

function legendEntries(
  { areas, others }: DrawnFolders,
  steps: StepLegend[],
  letters: { letter: string; label: string }[],
  colors: MapColors,
): LegendEntry[] {
  return [
    ...areas.map((area) => ({ label: areaName(area), color: colors.steps[area.slot][1] })),
    ...(others ? [{ label: 'Other folders', color: colors.steps[0][1] }] : []),
    ...steps.map(({ step, label }) => ({ label, color: colors.steps[0][step - 1] })),
    ...letters,
  ]
}

const areaName = (area: FolderArea) => area.path || 'Top folder'

interface LegendProps {
  folders: DrawnFolders
  steps: StepLegend[]
  stepsTitle: string
  letters: { letter: string; label: string }[]
}

function Legend({ folders, steps, stepsTitle, letters }: LegendProps) {
  return (
    <div className="explore-legend" aria-label="Legend">
      {folders.areas.map((area) => (
        <span key={`${area.path}-${area.own}`} className="explore-key">
          <span className={`explore-swatch explore-swatch-${area.slot}`} />
          {areaName(area)}
        </span>
      ))}
      {folders.others && (
        <span className="explore-key">
          <span className="explore-swatch explore-swatch-other" />
          Other folders
        </span>
      )}
      <span className="explore-legend-steps">
        {stepsTitle && <span className="explore-key">{stepsTitle}</span>}
        {steps.map(({ step, label }) => (
          <span key={step} className="explore-key">
            <span className={`explore-step explore-step-${step}`} />
            {label}
          </span>
        ))}
        {letters.map(({ letter, label }) => (
          <span key={letter} className="explore-key">
            <span className={clsx('explore-letter', letter === '!' && 'explore-letter-conflict')}>{letter}</span>
            {label}
          </span>
        ))}
      </span>
    </div>
  )
}

export default ExploreView
