import { noteMenuLabel, useNotes } from '../notes/notes'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { arrowIntoList, useRovingRows } from '../../lib/useRovingRows'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useEventCallback } from 'usehooks-ts'
import { fileRowHeight, useDensity } from '../../lib/density'
import { FileDown, Folder, FolderTree, List, RefreshCw, Search } from 'lucide-react'
import Chevron from '../../components/controls/Chevron'
import { PatchService, type FileStatus } from '@current-client-bindings/app'
import type { ContextMenuItem } from '../../components/controls/ContextMenu'
import SegmentedControl from '../../components/controls/SegmentedControl'
import { errorMessage } from '../../lib/errors'
import { buildFileTreeRows } from './fileTree'
import { baseName } from '../../lib/paths'
import { suggestedWorkingTreePatchFilename } from '../../lib/patchFilename'
import { toggled } from '../../lib/sets'
import { withShortcut } from '../../lib/shortcuts'
import { useChangesCommand } from '../../lib/sidebarCommands'
import { useSidebarSections } from '../../lib/useSidebarSections'
import { useFileTools } from '../history/useFileTools'
import type { WorkingTreeSection, useWorkingTree } from './useWorkingTree'
import type { WorkingTreeActions } from './useWorkingTreeActions'
import { useLandedRow } from './useLandedRow'
import type { ConflictResolution } from './useConflictResolution'
import FileRow from './FileRow'
import { useFileOwners } from '../../lib/useFileOwners'
import './WorkingTreeFileList.scss'

interface WorkingTreeFileListProps {
  repoPath: string
  workingTree: ReturnType<typeof useWorkingTree>
  actions: WorkingTreeActions
  conflicts: ConflictResolution
  openPath: string | null
  openSection: WorkingTreeSection
  onOpen: (path: string, section: WorkingTreeSection) => void
  // Unresolved review threads per path, from the checked-out branch's change.
  threadCounts?: Record<string, number | undefined>
  // Opens the file as HEAD has it on the host; absent without a parseable remote.
  onOpenOnHost?: (path: string) => void
  // During a merge the staged group is what's resolved for the merge commit.
  mergeMode?: boolean
}

type ListRow =
  | { kind: 'header'; section: WorkingTreeSection }
  | { kind: 'folder'; section: WorkingTreeSection; path: string; name: string; depth: number }
  | { kind: 'file'; section: WorkingTreeSection; file: FileStatus; depth: number }

// Must match --control-xs and --control-md.
const HEADER_ROW_HEIGHT = 24
const TREE_INDENT_PX = 12

function label(f: FileStatus): string {
  return f.origPath ? `${f.origPath} → ${f.path}` : f.path
}

function treeLabel(f: FileStatus): string {
  return f.origPath ? `${baseName(f.origPath)} → ${baseName(f.path)}` : baseName(f.path)
}

const SECTION_LABEL: Record<WorkingTreeSection, string> = {
  conflicted: 'Conflicted',
  staged: 'Staged',
  unstaged: 'Unstaged',
}

// A leading dot (".env") isn't an extension.
function fileExtension(path: string): string | null {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1) : null
}

// A partially staged file is in both sections, so a row is keyed by both.
function rowKey(section: WorkingTreeSection, path: string): string {
  return `${section}:${path}`
}

function rowId(row: ListRow): string {
  if (row.kind === 'header') return `header:${row.section}`
  return `${row.kind}:${rowKey(row.section, row.kind === 'folder' ? row.path : row.file.path)}`
}

function WorkingTreeFileList({
  repoPath,
  workingTree,
  actions,
  conflicts,
  openPath,
  openSection,
  onOpen,
  threadCounts,
  onOpenOnHost,
  mergeMode = false,
}: WorkingTreeFileListProps) {
  const { files, conflicted, staged, unstaged, error, loadStatus } = workingTree
  const ownerPaths = useMemo(() => (files ?? []).map((f) => f.path), [files])
  const owners = useFileOwners(repoPath, ownerPaths)
  const sectionFiles = useMemo<Record<WorkingTreeSection, FileStatus[]>>(
    () => ({ conflicted, staged, unstaged }),
    [conflicted, staged, unstaged],
  )
  const landed = useLandedRow(actions.moved, files, sectionFiles)
  const pathsIn = (section: WorkingTreeSection) => sectionFiles[section].map((f) => f.path)
  useChangesCommand('stage-all', () => {
    if (sectionFiles.unstaged.length > 0) void actions.stagePaths(pathsIn('unstaged'))
  })
  useChangesCommand('unstage-all', () => {
    if (sectionFiles.staged.length > 0) void actions.unstagePaths(pathsIn('staged'))
  })
  const [viewMode, setViewMode] = useState<'flat' | 'tree'>('flat')
  const [filter, setFilter] = useState('')
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set())
  const sections = useSidebarSections(repoPath)
  // A group with files starts open and an empty one closed, until the user decides.
  const sectionOpen = useCallback(
    (section: WorkingTreeSection) => sections.isOpen(`files-${section}`, sectionFiles[section].length > 0),
    [sections, sectionFiles],
  )
  const fileTools = useFileTools(repoPath)
  const [patchError, setPatchError] = useState<string | null>(null)
  const [patchBusy, setPatchBusy] = useState(false)
  // Multi-select for bulk actions, which can span sections.
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [anchorKey, setAnchorKey] = useState<string | null>(null)
  const notes = useNotes()
  const scrollRef = useRef<HTMLDivElement>(null)
  const rovingRows = useRovingRows('.file-row', { selectOnMove: true })

  const sectionLabel = (section: WorkingTreeSection) =>
    mergeMode && section === 'staged' ? 'Resolved' : SECTION_LABEL[section]

  const toggleFolder = (section: WorkingTreeSection, path: string) =>
    setCollapsedFolders((prev) => toggled(prev, rowKey(section, path)))

  const query = filter.trim().toLowerCase()
  const filtered = useMemo(() => {
    const byName = (a: FileStatus, b: FileStatus) => a.path.localeCompare(b.path, undefined, { numeric: true })
    const match = (list: FileStatus[]) =>
      [...(query ? list.filter((f) => f.path.toLowerCase().includes(query)) : list)].sort(byName)
    return { conflicted: match(conflicted), staged: match(staged), unstaged: match(unstaged) }
  }, [conflicted, staged, unstaged, query])
  const hasConflicts = conflicted.length > 0

  // One flattened list, so every section shares a single virtualized scroll region.
  const listRows = useMemo<ListRow[]>(() => {
    const sectionRows = (section: WorkingTreeSection, sectionFiles: FileStatus[]): ListRow[] => {
      if (!sectionOpen(section)) return []
      if (viewMode === 'flat') {
        return sectionFiles.map((file): ListRow => ({ kind: 'file', section, file, depth: 0 }))
      }
      return buildFileTreeRows(sectionFiles, (path) => collapsedFolders.has(rowKey(section, path))).map(
        (row): ListRow =>
          row.kind === 'folder'
            ? { kind: 'folder', section, path: row.path, name: row.name, depth: row.depth }
            : { kind: 'file', section, file: row.file, depth: row.depth },
      )
    }
    // The conflicted section only exists while a merge, rebase or similar is stopped on conflicts.
    const conflictedRows: ListRow[] = hasConflicts
      ? [{ kind: 'header', section: 'conflicted' }, ...sectionRows('conflicted', filtered.conflicted)]
      : []
    return [
      ...conflictedRows,
      { kind: 'header', section: 'staged' },
      ...sectionRows('staged', filtered.staged),
      { kind: 'header', section: 'unstaged' },
      ...sectionRows('unstaged', filtered.unstaged),
    ]
  }, [hasConflicts, filtered, viewMode, collapsedFolders, sectionOpen])

  const orderedRowKeys = (): string[] =>
    listRows.flatMap((r) => (r.kind === 'file' ? [rowKey(r.section, r.file.path)] : []))

  // Drops selected rows that have since been staged, committed, or discarded.
  const selection = useMemo(
    () =>
      (['conflicted', 'staged', 'unstaged'] as const).flatMap((section) =>
        sectionFiles[section]
          .filter((file) => selectedKeys.has(rowKey(section, file.path)))
          .map((file) => ({ section, file })),
      ),
    [selectedKeys, sectionFiles],
  )
  const isSelected = (section: WorkingTreeSection, path: string) =>
    selection.some((s) => s.section === section && s.file.path === path)

  const selectedPath = selection.length === 1 ? selection[0].file.path : selection.length === 0 ? openPath : null
  const fileHeight = fileRowHeight(useDensity())
  const rowVirtualizer = useVirtualizer({
    count: listRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => {
      const row = listRows[i]
      if (row.kind === 'header') return HEADER_ROW_HEIGHT
      return fileHeight
    },
    // A new function when the rows change, which is what makes it measure them again:
    // a file changing groups moves a header without changing how many rows there are.
    getItemKey: useCallback((i: number) => rowId(listRows[i]), [listRows]),
    overscan: 10,
  })
  useEffect(() => rowVirtualizer.measure(), [rowVirtualizer, fileHeight])

  // A selection made elsewhere, such as the first file on opening, stays in view.
  const rowOf = useEventCallback((path: string) =>
    listRows.findIndex((row) => row.kind === 'file' && row.file.path === path),
  )
  const hasRows = listRows.length > 0
  useEffect(() => {
    if (!selectedPath || !hasRows) return
    const index = rowOf(selectedPath)
    if (index < 0) return
    const frame = requestAnimationFrame(() => rowVirtualizer.scrollToIndex(index, { align: 'center' }))
    return () => cancelAnimationFrame(frame)
  }, [selectedPath, hasRows, rowOf, rowVirtualizer])

  const runPatchExport = (exportPatch: Promise<void>) => {
    setPatchError(null)
    setPatchBusy(true)
    exportPatch.catch((err: unknown) => setPatchError(errorMessage(err))).finally(() => setPatchBusy(false))
  }

  const toggleSelected = (section: WorkingTreeSection, path: string) => {
    const key = rowKey(section, path)
    setSelectedKeys((prev) => toggled(prev, key))
    setAnchorKey(key)
  }

  // Ctrl/⌘-click toggles on mousedown, the one event it always fires once:
  // macOS sends Ctrl-click as a context menu, and WebKit can follow that with
  // a click, so both of those ignore it.
  const isToggleClick = (e: MouseEvent) => e.button === 0 && (e.ctrlKey || e.metaKey)

  const onFileRowMouseDown = (section: WorkingTreeSection, f: FileStatus) => (e: MouseEvent) => {
    if (!isToggleClick(e)) return
    e.preventDefault()
    toggleSelected(section, f.path)
  }

  const onFileRowClick = (section: WorkingTreeSection, f: FileStatus) => (e: MouseEvent) => {
    if (isToggleClick(e)) return
    const path = f.path
    const key = rowKey(section, path)
    const keys = orderedRowKeys()
    const anchorIndex = anchorKey ? keys.indexOf(anchorKey) : -1
    if (e.shiftKey && anchorIndex !== -1) {
      const clickIndex = keys.indexOf(key)
      const [start, end] = anchorIndex < clickIndex ? [anchorIndex, clickIndex] : [clickIndex, anchorIndex]
      setSelectedKeys(new Set(keys.slice(start, end + 1)))
    } else {
      setSelectedKeys(new Set([key]))
      setAnchorKey(key)
    }

    onOpen(path, section)
  }

  // Staging, unstaging and discarding only apply when the selection is all in one section.
  const groupContextMenuItems = (): ContextMenuItem[] => {
    const files = [...new Map(selection.map(({ file }) => [file.path, file])).values()]
    const paths = files.map((f) => f.path)
    const sections = new Set(selection.map((s) => s.section))
    const section = sections.size === 1 ? selection[0].section : null
    const items: ContextMenuItem[] = []
    if (section === 'staged') {
      items.push({ label: `Unstage ${paths.length} files`, onClick: () => actions.unstagePaths(paths) })
    } else if (section) {
      items.push({
        label: section === 'conflicted' ? `Mark ${paths.length} files resolved` : `Stage ${paths.length} files`,
        onClick: () =>
          section === 'conflicted' ? void conflicts.markResolved(...files) : void actions.stagePaths(paths),
      })
    }
    items.push(
      {
        label: 'Export patch…',
        onClick: () =>
          runPatchExport(PatchService.ExportWorkingTreePaths(repoPath, paths, suggestedWorkingTreePatchFilename())),
      },
      { label: `Copy ${paths.length} paths`, onClick: () => void navigator.clipboard.writeText(paths.join('\n')) },
    )
    if (!sections.has('conflicted')) {
      items.push({ label: `Stash ${paths.length} files`, onClick: () => actions.stashFiles(files) })
    }
    if (section === 'unstaged') {
      items.push({
        separatorBefore: true,
        label: 'Discard',
        onClick: () => actions.discardPaths(paths),
        destructive: true,
      })
    }
    return items
  }

  const rowContextMenu = (f: FileStatus, section: WorkingTreeSection) => (e: MouseEvent | KeyboardEvent) => {
    e.stopPropagation()
    if ('button' in e && isToggleClick(e)) {
      e.preventDefault()
      return
    }
    if (selection.length > 1 && isSelected(section, f.path)) {
      fileTools.openMenu(e, groupContextMenuItems())
      return
    }
    const untracked = section === 'unstaged' && f.worktreeStatus === '?'
    const items: ContextMenuItem[] = [
      ...(section === 'conflicted'
        ? conflicts.menuItems(f)
        : [
            section === 'staged'
              ? { label: 'Unstage', onClick: () => actions.unstage(f) }
              : { label: 'Stage', onClick: () => actions.stage(f) },
          ]),
      ...fileTools.pathItems(f.path, !untracked),
      ...(section === 'conflicted' ? [] : [{ label: 'Open in editor', onClick: () => conflicts.openInEditor(f) }]),
      { label: noteMenuLabel(notes, 'file', f.path), onClick: () => notes.edit({ kind: 'file', target: f.path }) },
    ]
    const inHead =
      section !== 'conflicted' && !['A', 'C'].includes(f.indexStatus) && !['A', '?'].includes(f.worktreeStatus)
    if (onOpenOnHost && inHead) {
      items.push({ label: 'Open on host', onClick: () => onOpenOnHost(f.origPath || f.path) })
    }
    if (untracked) {
      items.push({ label: 'Add to .gitignore', onClick: () => actions.ignoreFile(f) })
      const ext = fileExtension(f.path)
      if (ext) {
        items.push({ label: `Add *.${ext} to .gitignore`, onClick: () => actions.addToGitignore(`*.${ext}`) })
      }
    }
    if (section !== 'conflicted') {
      items.push({ label: 'Stash', onClick: () => actions.stashFiles([f]) })
    }
    if (section === 'unstaged') {
      items.push({ separatorBefore: true, label: 'Discard', onClick: () => actions.discardFile(f), destructive: true })
    }
    fileTools.openMenu(e, items)
  }

  const renderRow = (row: ListRow, style: CSSProperties) => {
    const isStaged = row.section === 'staged'

    if (row.kind === 'header') {
      const all = sectionFiles[row.section]
      const open = sectionOpen(row.section)
      return (
        <div key={`header-${row.section}`} className="changes-section-header" style={style}>
          <button
            type="button"
            className="changes-section-toggle"
            onClick={() => sections.toggle(`files-${row.section}`, all.length > 0)}
            aria-expanded={open}
            aria-label={`${sectionLabel(row.section)}, ${filtered[row.section].length}`}
          >
            <Chevron open={open} />
            <span className={`changes-section-label changes-section-label-${row.section}`}>
              {sectionLabel(row.section)} <span className="changes-section-count">{filtered[row.section].length}</span>
            </span>
          </button>
          {/* Marking every conflict resolved at once is too easy to do by accident. */}
          {row.section !== 'conflicted' && all.length > 0 && (
            <button
              type="button"
              className="changes-section-bulk"
              title={withShortcut(isStaged ? 'Unstage all' : 'Stage all', isStaged ? 'mod+shift+U' : 'mod+shift+A')}
              onClick={() => (isStaged ? actions.unstagePaths : actions.stagePaths)(pathsIn(row.section))}
            >
              {isStaged ? 'Unstage all' : 'Stage all'}
            </button>
          )}
        </div>
      )
    }

    if (row.kind === 'folder') {
      const collapsed = collapsedFolders.has(rowKey(row.section, row.path))
      return (
        <button
          key={`folder-${row.section}-${row.path}`}
          type="button"
          className="changes-folder-row"
          style={{ ...style, paddingLeft: `calc(var(--space-2) + ${row.depth * TREE_INDENT_PX}px)` }}
          onClick={() => toggleFolder(row.section, row.path)}
        >
          <Chevron open={!collapsed} />
          <Folder size={14} strokeWidth={1.5} className="changes-folder-row-icon" />
          <span className="changes-folder-row-name">{row.name}</span>
        </button>
      )
    }

    const f = row.file
    return (
      <FileRow
        notePath={f.path}
        key={rowKey(row.section, f.path)}
        style={style}
        indent={row.depth * TREE_INDENT_PX}
        status={isStaged ? f.indexStatus : f.worktreeStatus}
        label={viewMode === 'tree' ? treeLabel(f) : label(f)}
        selected={
          selection.length > 0 ? isSelected(row.section, f.path) : openPath === f.path && openSection === row.section
        }
        checked={isStaged}
        checkLabel={row.section === 'conflicted' ? `Mark ${label(f)} resolved` : undefined}
        added={isStaged ? f.indexAdded : f.workAdded}
        removed={isStaged ? f.indexRemoved : f.workRemoved}
        binary={isStaged ? f.indexBinary : f.workBinary}
        tag={f.submodule ? 'submodule' : f.lfs ? 'LFS' : undefined}
        threads={threadCounts?.[f.path]}
        owners={owners[f.path]}
        landed={landed?.path === f.path && landed.section === row.section}
        onToggleChecked={() =>
          isStaged ? actions.unstage(f) : row.section === 'conflicted' ? conflicts.markResolved(f) : actions.stage(f)
        }
        onSelect={onFileRowClick(row.section, f)}
        onSelectMouseDown={onFileRowMouseDown(row.section, f)}
        onDiscard={row.section === 'unstaged' ? () => actions.discardFile(f) : undefined}
        onContextMenu={rowContextMenu(f, row.section)}
      />
    )
  }

  return (
    <>
      <div className="changes-files-header">
        <h2 className="changes-files-title">Files</h2>
        <div className="changes-files-header-spacer" />
        <SegmentedControl
          label="File layout"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'flat', label: 'List', icon: List },
            { value: 'tree', label: 'Tree', icon: FolderTree },
          ]}
        />
        <button
          type="button"
          className="changes-export-patch"
          onClick={() => runPatchExport(PatchService.ExportWorkingTree(repoPath, suggestedWorkingTreePatchFilename()))}
          disabled={patchBusy || (files?.length ?? 0) === 0}
          aria-label="Export patch"
          title="Export working tree as a patch"
        >
          <FileDown size={18} strokeWidth={1.75} />
        </button>
        <button type="button" className="changes-refresh" onClick={loadStatus} aria-label="Refresh" title="Refresh">
          <RefreshCw size={18} strokeWidth={1.75} />
        </button>
      </div>

      <div className="changes-filter-wrap" hidden={(files?.length ?? 0) === 0}>
        <Search size={14} strokeWidth={1.5} className="changes-filter-icon" />
        <input
          className="changes-filter-input"
          type="search"
          placeholder="Filter files…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter working tree files"
          onKeyDown={arrowIntoList}
        />
      </div>

      {actions.actionError && <p className="changes-error">Could not update changes: {actions.actionError}</p>}
      {patchError && <p className="changes-error">Could not export patch: {patchError}</p>}

      {/* Stays mounted when empty so the commit composer remains pinned to the bottom. */}
      <div ref={scrollRef} className="changes-files-scroll" data-pane="file-list">
        {error ? (
          <p className="changes-empty">Could not load changes: {error}</p>
        ) : files === null ? (
          <p className="changes-empty">Loading changes…</p>
        ) : files.length === 0 ? (
          <p className="changes-empty">Working tree clean.</p>
        ) : (
          <div ref={rovingRows} style={{ height: rowVirtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
            {rowVirtualizer.getVirtualItems().map((vi) =>
              renderRow(listRows[vi.index], {
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: vi.size,
                transform: `translateY(${vi.start}px)`,
              }),
            )}
          </div>
        )}
      </div>

      {fileTools.overlays}
    </>
  )
}

export default WorkingTreeFileList
