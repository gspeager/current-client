import clsx from 'clsx'
import { useMemo, useState } from 'react'
import { OverlapService } from '@current-client-bindings/app'
import DialogError from '../../components/chrome/DialogError'
import LoadingLine from '../../components/chrome/LoadingLine'
import Modal from '../../components/chrome/Modal'
import Checkbox from '../../components/forms/Checkbox'
import ConflictGrid, { type GridCell } from '../../components/git/ConflictGrid'
import { plural } from '../../lib/plural'
import { useAsyncData } from '../../lib/useAsyncData'
import CompareModal from '../history/CompareModal'
import '../../components/chrome/dialog.scss'
import './ConflictGridDialog.scss'

interface ConflictGridDialogProps {
  repoPath: string
  refreshKey?: unknown
  onClose: () => void
}

// More branches than this and the dialog is wider.
const WIDE_FROM = 8

const pairKey = (a: number, b: number) => `${Math.min(a, b)},${Math.max(a, b)}`

function ConflictGridDialog({ repoPath, refreshKey, onClose }: ConflictGridDialogProps) {
  const {
    data: grid,
    error,
    loading,
    reload,
  } = useAsyncData(() => OverlapService.Grid(repoPath), [repoPath], { refreshKey })
  const [conflictsOnly, setConflictsOnly] = useState(false)
  // By name, which a refresh that reorders the branches doesn't change.
  const [selected, setSelected] = useState<[string, string] | null>(null)
  const [comparing, setComparing] = useState<{ from: string; to: string; path?: string } | null>(null)

  const { cells, names, shown } = useMemo(() => {
    const cells = new Map<string, GridCell>()
    const conflicting = new Set<number>()
    for (const [a, b] of grid?.unchecked ?? []) cells.set(pairKey(a, b), 'unchecked')
    for (const { a, b, files } of grid?.conflicts ?? []) {
      cells.set(pairKey(a, b), { files })
      conflicting.add(a).add(b)
    }
    const names = (grid?.branches ?? []).map((b) => b.name)
    const shown = names.map((_, i) => i).filter((i) => !conflictsOnly || conflicting.has(i))
    return { cells, names, shown }
  }, [grid, conflictsOnly])

  const cellAt = (a: number, b: number): GridCell => cells.get(pairKey(a, b)) ?? 'clean'
  const [from, to] = (selected ?? []).map((name) => shown.findIndex((i) => names[i] === name))
  const opened = selected && from >= 0 && to >= 0 ? cellAt(shown[from], shown[to]) : null

  const hasGrid = !!grid?.supported && names.length >= 2

  const leftOut = grid
    ? [
        grid.older > 0 && `${plural(grid.older, 'older branch', 'older branches')}`,
        grid.unrelated.length > 0 && `${grid.unrelated.join(', ')} (no shared history)`,
      ].filter(Boolean)
    : []

  const late = grid
    ? [
        grid.unchecked.length > 0 && plural(grid.unchecked.length, 'pair'),
        grid.maybeMerged > 0 && `whether ${plural(grid.maybeMerged, 'branch is', 'branches are')} merged`,
      ].filter(Boolean)
    : []

  return (
    <Modal
      title="Conflict grid"
      onClose={onClose}
      placement="top"
      className={clsx(
        'dialog-panel',
        (grid ? hasGrid : loading) && 'conflict-grid-panel',
        names.length > WIDE_FROM && 'conflict-grid-panel-wide',
      )}
    >
      <div className="dialog-body conflict-grid-body" aria-busy={!grid && loading}>
        <DialogError>{error}</DialogError>
        {!grid && loading && <LoadingLine className="dialog-message">Checking each pair of branches…</LoadingLine>}
        {grid && !grid.supported && <p className="dialog-message">Predicting conflicts needs Git 2.38 or newer.</p>}
        {grid?.partial && (
          <p className="dialog-message">Not available in a partial clone, where merging fetches what was left out.</p>
        )}
        {grid?.supported && !grid.partial && names.length < 2 && (
          <p className="dialog-message">Fewer than two unmerged local branches.</p>
        )}
        {hasGrid && (
          <>
            <div className="conflict-grid-options">
              <Checkbox checked={conflictsOnly} onChange={setConflictsOnly} label="Only branches with a conflict" />
              <p className="dialog-note">
                Committed work only, newest first, without merged branches.
                {leftOut.length > 0 && ` Left out: ${leftOut.join('; ')}.`}
              </p>
            </div>
            {shown.length < 2 ? (
              <p className="dialog-message">No branches would conflict.</p>
            ) : (
              <ConflictGrid
                label="Conflicts between branches"
                names={shown.map((i) => names[i])}
                cell={(a, b) => cellAt(shown[a], shown[b])}
                selected={opened ? [from, to] : null}
                onSelect={(a, b) => setSelected([names[shown[a]], names[shown[b]]])}
                clean="merge without conflicts."
                onCompare={(a, b, path) => setComparing({ from: names[shown[a]], to: names[shown[b]], path })}
              />
            )}
            {late.length > 0 && (
              <p className="dialog-note" role="status">
                {late.join(', ')} not checked in time.{' '}
                <button
                  type="button"
                  className="dialog-button"
                  aria-disabled={loading}
                  onClick={() => !loading && reload()}
                >
                  {loading ? 'Checking…' : 'Check more'}
                </button>
              </p>
            )}
          </>
        )}
      </div>
      {comparing && (
        <CompareModal
          repoPath={repoPath}
          initialFromRef={comparing.from}
          initialToRef={comparing.to}
          initialPath={comparing.path}
          onClose={() => setComparing(null)}
        />
      )}
    </Modal>
  )
}

export default ConflictGridDialog
