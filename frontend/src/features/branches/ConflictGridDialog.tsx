import { useMemo, useState } from 'react'
import { OverlapService } from '@current-client-bindings/app'
import DialogError from '../../components/chrome/DialogError'
import Modal from '../../components/chrome/Modal'
import Checkbox from '../../components/forms/Checkbox'
import ConflictGrid, { OpenedPair, type GridCell } from '../../components/git/ConflictGrid'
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
    <Modal title="Conflict grid" onClose={onClose} className="dialog-panel conflict-grid-panel">
      <div className="dialog-body conflict-grid-body">
        <DialogError>{error}</DialogError>
        {!grid && loading && <p className="dialog-message">Checking each pair of branches…</p>}
        {grid && !grid.supported && <p className="dialog-message">Predicting conflicts needs Git 2.38 or newer.</p>}
        {grid?.partial && (
          <p className="dialog-message">Not available in a partial clone, where merging fetches what was left out.</p>
        )}
        {grid?.supported && !grid.partial && names.length < 2 && (
          <p className="dialog-message">No two unmerged local branches.</p>
        )}
        {grid?.supported && names.length >= 2 && (
          <>
            <Checkbox checked={conflictsOnly} onChange={setConflictsOnly} label="Only branches with a conflict" />
            {shown.length < 2 ? (
              <p className="dialog-message">No branches would conflict.</p>
            ) : (
              <ConflictGrid
                label="Conflicts between branches"
                names={shown.map((i) => names[i])}
                cell={(a, b) => cellAt(shown[a], shown[b])}
                selected={opened ? [from, to] : null}
                onSelect={(a, b) => setSelected([names[shown[a]], names[shown[b]]])}
                opened={
                  selected &&
                  opened && (
                    <OpenedPair
                      names={selected}
                      found={opened}
                      clean="merge without conflicts."
                      onOpenFile={(path) => setComparing({ from: selected[0], to: selected[1], path })}
                    >
                      <button
                        type="button"
                        className="conflict-grid-compare"
                        onClick={() => setComparing({ from: selected[0], to: selected[1] })}
                      >
                        Compare
                      </button>
                    </OpenedPair>
                  )
                }
              />
            )}
            <p className="dialog-note">
              Committed work only, newest first, without merged branches.
              {leftOut.length > 0 && ` Left out: ${leftOut.join('; ')}.`}
            </p>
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
        <div className="dialog-actions">
          <button type="button" className="dialog-button" onClick={onClose}>
            Close
          </button>
        </div>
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
