import clsx from 'clsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  NotesService,
  ReadThroughInfo,
  ReadThroughNote,
  ReadThroughRequest,
  ReadThroughService,
  TaskService,
  type ReadThroughFile,
} from '@current-client-bindings/app'
import type { DiffFocus } from '../diff/DiffViewer'
import DiffSheet from '../../components/chrome/DiffSheet'
import { useModalInPlace } from '../../components/chrome/Modal'
import LoadingLine from '../../components/chrome/LoadingLine'
import ScrollCue from '../../components/chrome/ScrollCue'
import SegmentedControl from '../../components/controls/SegmentedControl'
import Checkbox from '../../components/forms/Checkbox'
import ChangedFileDiff from '../diff/ChangedFileDiff'
import { movedByFile } from '../diff/moves'
import PathText from '../../components/git/PathText'
import RefSelect, { useRefGroups } from '../../components/git/RefSelect'
import ChangedFileRow from '../../components/git/ChangedFileRow'
import ReviewComposer from '../review/ReviewComposer'
import ReviewNoteBlock, { noteWhere } from '../review/ReviewNoteBlock'
import { plural } from '../../lib/plural'
import { useCopyToClipboard } from '../../lib/useCopyToClipboard'
import { useAction } from '../../lib/useAction'
import { useAsyncData } from '../../lib/useAsyncData'
import { useRovingRows } from '../../lib/useRovingRows'
import Conflicts from './Conflicts'
import Rework from './Rework'
import SecondLook from './SecondLook'
import MovedCode from './MovedCode'
import OverviewSection from './OverviewSection'
import ReadFirst from './ReadFirst'
import TaskChecks from './TaskChecks'
import { groupFiles, totalsByKind, totalsByStatus } from './groupFiles'
import { notesText } from './notesText'
import type { ReadThroughOpening } from '../../lib/readThrough'
import './ReadThroughSheet.scss'
import { dirName } from '../../lib/paths'

// A file read before, with its line counts replaced by what changed since.
const shownSince = (file: ReadThroughFile): ReadThroughFile =>
  file.again ? { ...file, added: file.sinceAdded, removed: file.sinceRemoved, binary: file.sinceBinary } : file

function againText({ gone, conflict, sinceAdded, sinceRemoved }: ReadThroughFile): string {
  const since = `Changed since it was read: +${sinceAdded} -${sinceRemoved}.`
  if (gone) return `${since} The change no longer holds it.`
  if (conflict)
    return `${since} What was read doesn't merge with the new base, so the base's own changes are among them.`
  return since
}

const versionsOf = (files: ReadThroughFile[]) => new Map(files.map((f) => [f.path, f.newBlob + f.oldBlob]))

const versionOf = (file: ReadThroughFile) => `${file.newBlob}:${file.path}`

interface ReadThroughSheetProps {
  repoPath: string
  opening: ReadThroughOpening
  refreshKey: unknown
  onNotesChanged: () => void
  onClose: () => void
}

function ReadThroughSheet({ repoPath, opening, refreshKey, onNotesChanged, onClose }: ReadThroughSheetProps) {
  const [target, setTarget] = useState(opening.target ?? '')
  const [uncommitted, setUncommitted] = useState(opening.uncommitted ?? true)
  const {
    data: info,
    error,
    reload,
  } = useAsyncData(
    () =>
      ReadThroughService.Open(
        repoPath,
        new ReadThroughRequest({ ref: opening.ref, path: opening.path, target, uncommitted }),
      ),
    [repoPath, opening, target, uncommitted],
    { refreshKey, keepData: true },
  )
  const refGroups = useRefGroups(repoPath)
  // In a view that names the change and its target itself.
  const inPlace = useModalInPlace()
  const { error: actionError, setError: setActionError, fail } = useAction()
  // Null is the overview.
  const [path, setPath] = useState<string | null>(opening.at?.path ?? null)
  const [focusLine, setFocusLine] = useState<DiffFocus | null>(opening.at?.line ? { line: opening.at.line } : null)
  const [noting, setNoting] = useState(false)
  // Ticks shown before they're saved.
  const [ticking, setTicking] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [mode, setMode] = useState<'whole' | 'since'>('whole')
  const rows = useRovingRows('.read-through-row')

  // Another worktree isn't watched, so what changed there shows on coming back.
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  useEffect(() => {
    const onFocus = () => reloadRef.current()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const all = useMemo(
    () =>
      (info?.files ?? []).map((f) => {
        const read = ticking.get(versionOf(f)) ?? f.read
        return { ...f, read, again: f.again && !read }
      }),
    [info, ticking],
  )
  const since = mode === 'since' && !!info?.marked
  // One ticked in this mode stays listed, so the list doesn't move under the pointer.
  const [tickedSince, setTickedSince] = useState<ReadonlySet<string>>(new Set())
  const showMode = (next: 'whole' | 'since') => {
    setMode(next)
    setTickedSince(new Set())
  }
  // A folder the structure opened, whose files are all that's listed.
  const [area, setArea] = useState<string | null>(null)
  const [areaOf, setAreaOf] = useState(info?.key)
  if (areaOf !== info?.key) {
    setAreaOf(info?.key)
    setArea(null)
  }
  const listed = useMemo(
    () => all.filter((f) => (since ? !f.read || tickedSince.has(versionOf(f)) : !f.gone)),
    [all, since, tickedSince],
  )
  const inArea = listed.filter((f) => [f.path, f.origPath].some((p) => p && dirName(p) === area))
  // A folder with nothing left listed lists everything again.
  const files = area !== null && inArea.length > 0 ? inArea : listed
  const showingArea = area !== null && inArea.length > 0
  const groups = useMemo(() => groupFiles(files), [files])
  const ordered = useMemo(() => groups.flatMap((group) => group.files), [groups])
  const selected = all.find((f) => f.path === path) ?? null
  const whole = all.filter((f) => !f.gone)
  const unread = all.filter((f) => !f.read)
  const againCount = all.filter((f) => f.again).length
  const progress = `${whole.filter((f) => f.read).length} of ${whole.length} read`

  // The info without its files, which every call would otherwise send back.
  const range = useMemo(() => info && new ReadThroughInfo({ ...info, files: [] }), [info])
  // Against its own last commit, only uncommitted work is read, which merges into nothing.
  const againstItself = !!info && (info.target === info.key || info.target === info.head)
  const { data: notes, reload: reloadNotes } = useAsyncData(
    () => (range ? ReadThroughService.Notes(range) : null),
    [range],
    { keepData: true },
  )
  const versions = useMemo(() => info && [...versionsOf(info.files).values()].join(), [info])
  // The overview lists them, so they're only read again for it.
  const findingsOf = useRef('')
  if (path === null) findingsOf.current = `${info?.head}:${versions}`
  const { data: shape, error: shapeError } = useAsyncData(
    () => (info && info.base ? ReadThroughService.Structure(info) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new info re-reads it only through findingsOf
    [info?.key, info?.base],
    { refreshKey: findingsOf.current, keepData: true },
  )
  const { data: report, error: reportError } = useAsyncData(
    () => (range && range.base ? ReadThroughService.Findings(range) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new info re-reads it only through findingsOf
    [info?.key, info?.base],
    { refreshKey: findingsOf.current, keepData: true },
  )
  const { data: rework, error: reworkError } = useAsyncData(
    () => (range && range.base ? ReadThroughService.Rework(range) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- commits only, so nothing else in a new info changes it
    [info?.path, info?.base, info?.head],
    { keepData: true },
  )
  const { data: conflicts, error: conflictsError } = useAsyncData(
    () => (range && range.base ? ReadThroughService.Conflicts(range) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new info re-reads it only through findingsOf
    [info?.key, info?.base],
    { refreshKey: findingsOf.current, keepData: true },
  )
  const { data: moves, error: movesError } = useAsyncData(
    () =>
      range && range.base
        ? ReadThroughService.Moves(range).then((report) => ({ report, versions: versionsOf(info!.files) }))
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when a file's version changes
    [info?.key, info?.base],
    { refreshKey: `${info?.head}:${versions}`, keepData: true, cancelSuperseded: true },
  )
  const movedIn = useMemo(() => movedByFile(moves?.report.blocks ?? []), [moves])
  // Results are kept per worktree, so only where the change is checked out.
  const { data: tasks } = useAsyncData(
    () =>
      info?.checkedOut
        ? Promise.all([TaskService.List(info.path), TaskService.Results(info.path)]).then(([list, results]) => ({
            list,
            results,
          }))
        : null,
    [info],
    { keepData: true },
  )
  const rewrittenIn = useMemo(() => new Map(rework?.files.map((f) => [f.path, f.rewritten])), [rework])
  const noted = () => {
    reloadNotes()
    onNotesChanged()
  }
  const addNote = (file: ReadThroughFile, line: number, oldLine: number, text: string) =>
    ReadThroughService.AddNote(
      range!,
      new ReadThroughNote({ path: file.path, oldPath: file.origPath, line, oldLine, text }),
    ).then(noted)
  const editNote = (id: string, text: string) => NotesService.EditReview(repoPath, id, text).then(noted)
  const openFile = (next: string | null, line = 0, oldLine = 0) => {
    setPath(next)
    setFocusLine(line || oldLine ? { line, oldLine } : null)
    setNoting(false)
  }
  const fileNotes = (notes ?? []).filter((note) => note.path === path)
  const setRead = (changed: ReadThroughFile[], read: boolean) => {
    if (!range) return
    setActionError(null)
    const tick = (value: boolean) =>
      setTicking((prev) => new Map([...prev, ...changed.map((file) => [versionOf(file), value] as const)]))
    tick(read)
    if (since) setTickedSince((prev) => new Set([...prev, ...changed.map(versionOf)]))
    ReadThroughService.SetRead(range, changed, read)
      .catch((err: unknown) => {
        tick(!read)
        fail(err)
      })
      .finally(reload)
  }
  const nextUnread = () => {
    const at = ordered.findIndex((f) => f.path === path)
    const after = [...ordered.slice(at + 1), ...ordered.slice(0, Math.max(0, at))]
    openFile(after.find((f) => !f.read)?.path ?? null)
  }
  // Settled when the diff loads, so ticking a file leaves what's being read as it is.
  const diffVersion = `${info?.base}:${info?.head}:${selected?.oldBlob}:${selected?.newBlob}:${mode}`
  const loaded = useRef({ diff: '', since: false })
  if (loaded.current.diff !== `${path}:${diffVersion}`) {
    loaded.current = {
      diff: `${path}:${diffVersion}`,
      since: !!selected && (selected.gone || (since && selected.again)),
    }
  }
  const sinceDiff = loaded.current.since
  const unreadElsewhere = files.some((f) => !f.read && f.path !== path)

  // Once there's a list, the keyboard starts on it and not on the header's select.
  const overviewRow = useRef<HTMLButtonElement>(null)
  const placed = useRef(false)
  useEffect(() => {
    if (placed.current || !overviewRow.current) return
    placed.current = true
    if (document.activeElement?.closest('.read-through-header')) overviewRow.current.focus()
  })

  // What's said in place of the list of files.
  const nothing = error ? (
    <p className="changed-files-browser-error">{error}</p>
  ) : info === null ? (
    <LoadingLine className="changed-files-browser-hint">Loading changed files…</LoadingLine>
  ) : info.target === '' ? (
    <p className="changed-files-browser-hint">This repository has no default branch to compare with.</p>
  ) : since && files.length === 0 ? (
    <p className="changed-files-browser-hint">Everything is read, and nothing has changed since.</p>
  ) : files.length === 0 ? (
    <p className="changed-files-browser-hint">
      No changes against {info.target}
      {info.uncommitted ? ', committed or not' : ''}.
    </p>
  ) : null
  // With no list and no other way to see the change, the sentence takes the reading pane.
  // A failed refresh keeps the sheet as it was, with the error in place of the list.
  const bare = nothing !== null && !since && !(error && files.length > 0)

  const refresh = (
    <button type="button" className="read-through-refresh" onClick={reload} aria-label="Refresh" title="Refresh">
      <RefreshCw size={16} strokeWidth={1.75} />
    </button>
  )

  return (
    <DiffSheet
      title="Read through"
      compact={bare && (!!error || info !== null)}
      onClose={onClose}
      headerContent={
        !inPlace && (
          <div className="read-through-header">
            <span className="read-through-name" title={opening.name ?? info?.name}>
              {opening.name ?? info?.name}
            </span>
            <span className="read-through-against">against</span>
            <RefSelect
              groups={refGroups}
              value={info?.target ?? target}
              onChange={setTarget}
              label="Compare with"
              extraOptions={info?.target ? [] : [{ value: '', label: 'Choose a branch' }]}
            />
            {(info?.checkedOut || error) && (
              <Checkbox checked={uncommitted} onChange={setUncommitted} label="Uncommitted changes" />
            )}
            {refresh}
          </div>
        )
      }
    >
      <div className="changed-files-browser" aria-busy={!error && info === null}>
        {!bare && (
          <div className="changed-files-browser-files read-through-files">
            <div className="read-through-toolbar">
              {!!info?.marked && (
                <div className="read-through-modes">
                  <SegmentedControl
                    label="What to read"
                    value={mode}
                    onChange={showMode}
                    options={[
                      { value: 'whole', label: 'Whole change' },
                      { value: 'since', label: 'Since last read' },
                    ]}
                  />
                </div>
              )}
              <span className="read-through-progress" role="status">
                {whole.length > 0 && progress}
                {againCount > 0 && ` · ${againCount} changed`}
              </span>
              <button
                type="button"
                className="read-through-button"
                disabled={unread.length === 0}
                onClick={() => setRead(unread, true)}
              >
                Mark all as read
              </button>
              {inPlace && refresh}
            </div>
            {nothing ?? (
              <div ref={rows}>
                {showingArea && (
                  <p className="read-through-area">
                    Only {area || 'the top folder'}
                    <button type="button" className="read-through-button" onClick={() => setArea(null)}>
                      Show all
                    </button>
                  </p>
                )}
                <div className="read-through-row">
                  <button
                    ref={overviewRow}
                    type="button"
                    className={clsx('changed-file', path === null && 'changed-file-selected')}
                    aria-pressed={path === null}
                    onClick={() => openFile(null)}
                  >
                    Overview
                  </button>
                </div>
                {groups.map((group) => (
                  <section key={group.folder} aria-label={group.folder || 'Top folder'}>
                    <h3 className="read-through-folder">
                      {group.folder ? (
                        <PathText path={group.folder} className="read-through-folder-path" />
                      ) : (
                        <span className="read-through-folder-top">Top folder</span>
                      )}
                      <span className="changed-files-browser-count">{group.files.length}</span>
                    </h3>
                    <ul className="changed-file-list">
                      {group.files.map((file) => (
                        <ChangedFileRow
                          key={file.path}
                          file={since ? shownSince(file) : file}
                          selected={file.path === path}
                          onSelect={() => openFile(file.path)}
                          relativeTo={group.folder}
                          read={file.read}
                          onRead={(read) => setRead([file], read)}
                          again={file.again ? againText(file) : undefined}
                          rewritten={rewrittenIn.get(file.path)}
                          moved={movedIn.get(file.path)}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </div>
        )}
        <div className={clsx('changed-files-browser-diff', range && selected && 'changed-files-browser-reading')}>
          {actionError && <p className="changed-files-browser-error">{actionError}</p>}
          {bare &&
            (inPlace ? (
              <div className="read-through-toolbar">
                {nothing}
                {refresh}
              </div>
            ) : (
              nothing
            ))}
          {range && selected ? (
            <ChangedFileDiff
              fill
              file={selected}
              version={diffVersion}
              toolbar={
                <>
                  <PathText
                    path={selected.origPath ? `${selected.origPath} → ${selected.path}` : selected.path}
                    className="read-through-file-path"
                  />
                  <button type="button" className="read-through-button" onClick={() => setNoting(true)}>
                    Add note
                  </button>
                  <Checkbox checked={selected.read} onChange={(read) => setRead([selected], read)} label="Read" />
                  <button
                    type="button"
                    className="read-through-button"
                    disabled={!unreadElsewhere}
                    onClick={nextUnread}
                  >
                    Next unread
                  </button>
                </>
              }
              loadDiff={(file, force, ignoreWhitespace) =>
                sinceDiff && selected.again
                  ? ReadThroughService.SinceDiff(range, file.path, force, ignoreWhitespace)
                  : ReadThroughService.FileDiff(range, file.origPath, file.path, force, ignoreWhitespace)
              }
              notes={{
                items: fileNotes.filter((note) => note.line || (note.oldLine && !sinceDiff)),
                newOnly: sinceDiff,
                add: (line, oldLine, text) => addNote(selected, line, oldLine, text),
                edit: editNote,
              }}
              focusLine={focusLine}
              // What changed since is another diff, with lines of its own, and a file
              // edited since the moves were read has other lines too.
              moves={
                sinceDiff || moves?.versions.get(selected.path) !== versionsOf([selected]).get(selected.path)
                  ? null
                  : moves?.report.blocks
              }
              onOpenMove={(end) => openFile(end.path, end.line, end.oldLine)}
              images={
                sinceDiff
                  ? undefined
                  : {
                      repoPath: range.path,
                      before: { kind: 'commit', rev: range.base },
                      after: range.uncommitted ? { kind: 'worktree', rev: '' } : { kind: 'commit', rev: range.head },
                    }
              }
            >
              {selected.again && (
                <p className="read-through-again">
                  {againText(selected)}{' '}
                  {!selected.gone && (
                    <button
                      type="button"
                      className="read-through-button"
                      onClick={() => showMode(since ? 'whole' : 'since')}
                    >
                      {since ? 'Show the whole change' : 'Show what changed since'}
                    </button>
                  )}
                </p>
              )}
              {noting && (
                <ReviewComposer
                  placeholder={`Note on ${selected.path}`}
                  sendLabel="Save note"
                  onSend={(text) => addNote(selected, 0, 0, text).then(() => setNoting(false))}
                  onCancel={() => setNoting(false)}
                />
              )}
              {fileNotes
                .filter((note) => !note.line && !note.oldLine)
                .map((note) => (
                  <ReviewNoteBlock key={note.id} note={note} onEdit={editNote} />
                ))}
            </ChangedFileDiff>
          ) : (
            info &&
            files.length > 0 && (
              <>
                <div className="read-through-overview">
                  <Headline info={info} files={since ? files.map(shownSince) : files} />
                  <ReadFirst
                    shape={shape}
                    error={shapeError}
                    whole={since}
                    onArea={(folder) => {
                      setArea(folder)
                      const first = all.find((f) => !f.gone && dirName(f.path) === folder)
                      if (first) openFile(first.path)
                    }}
                    onFile={(file) => openFile(file)}
                  />
                  <SecondLook
                    report={report}
                    error={reportError}
                    whole={since}
                    listed={(file) => whole.some((f) => f.path === file)}
                    onOpen={(finding) => openFile(finding.path, finding.line, finding.oldLine)}
                  />
                  {!againstItself && (
                    <Conflicts
                      conflicts={conflicts}
                      error={conflictsError}
                      target={info.target}
                      whole={since}
                      listed={(file) => whole.some((f) => f.path === file)}
                      onOpen={(file) => openFile(file)}
                    />
                  )}
                  <MovedCode
                    report={moves?.report ?? null}
                    error={movesError}
                    whole={since}
                    listed={(file) => whole.some((f) => f.path === file)}
                    onOpen={({ to }) => openFile(to.path, to.line)}
                  />
                  {tasks && <TaskChecks list={tasks.list} results={tasks.results} />}
                  {!againstItself && (
                    <Rework
                      report={rework}
                      error={reworkError}
                      whole={since}
                      uncommitted={info.uncommitted}
                      listed={(file) => whole.some((f) => f.path === file)}
                      onOpen={(file) => openFile(file)}
                    />
                  )}
                  <NoteList
                    notes={notes ?? []}
                    onOpen={(note) =>
                      note.outdated ? openFile(note.path) : openFile(note.path, note.line, note.oldLine)
                    }
                  />
                </div>
                <ScrollCue />
              </>
            )
          )}
        </div>
      </div>
    </DiffSheet>
  )
}

// The change in one line: its files, lines, statuses and kinds.
function Headline({ info, files }: { info: ReadThroughInfo; files: ReadThroughFile[] }) {
  const sum = (count: (file: ReadThroughFile) => number) => files.reduce((total, file) => total + count(file), 0)
  const totals = [...totalsByStatus(files), ...totalsByKind(files)]
  return (
    <p className="read-through-headline">
      <span className="read-through-headline-data">
        {plural(files.length, 'file')} ·{' '}
        <span className="diff-stat-added">+{sum((f) => f.added).toLocaleString()}</span>{' '}
        <span className="diff-stat-removed">−{sum((f) => f.removed).toLocaleString()}</span>
      </span>
      {totals.length > 0 && ` · ${totals.map(({ label, files }) => `${label} ${files}`).join(' · ')}`}
      {info.skipped > 0 && ` · ${plural(info.skipped, 'large untracked file')} left out`}
    </p>
  )
}

function NoteList({ notes, onOpen }: { notes: ReadThroughNote[]; onOpen: (note: ReadThroughNote) => void }) {
  const { copied, copy } = useCopyToClipboard()
  if (notes.length === 0) return null
  return (
    <OverviewSection title="Notes" summary={plural(notes.length, 'note')} open>
      <button type="button" className="read-through-button" onClick={() => copy(notesText(notes))}>
        {copied ? 'Copied' : 'Copy review notes'}
      </button>
      <ul className="read-through-note-list">
        {notes.map((note) => (
          <li key={note.id}>
            <button type="button" className="read-through-note" onClick={() => onOpen(note)}>
              <span className="read-through-note-where">
                {note.path} · {noteWhere(note)}
                {note.outdated && <span className="review-note-outdated">Outdated</span>}
              </span>
              <span className="read-through-note-text">{note.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </OverviewSection>
  )
}

export default ReadThroughSheet
