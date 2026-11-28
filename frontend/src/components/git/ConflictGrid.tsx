import clsx from 'clsx'
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { plural } from '../../lib/plural'
import PathText from './PathText'
import './ChangedFileRow.scss'
import './ConflictGrid.scss'

export type GridCell = 'clean' | 'unchecked' | { files: string[] }

interface ConflictGridProps {
  label: string
  names: string[]
  cell: (a: number, b: number) => GridCell
  selected: [number, number] | null
  onSelect: (a: number, b: number) => void
  // The pair that's open, drawn beside the grid.
  opened?: ReactNode
}

const STEPS: Record<string, [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
}

function inWords(cell: GridCell): string {
  if (cell === 'clean') return 'no conflicts'
  return cell === 'unchecked' ? 'not checked' : `${plural(cell.files.length, 'file')} would conflict`
}

const MARK = { clean: '·', unchecked: '?' }

function count(names: string[], cell: ConflictGridProps['cell']) {
  let conflicts = 0
  let unchecked = 0
  for (let a = 0; a < names.length; a++) {
    for (let b = a + 1; b < names.length; b++) {
      const found = cell(a, b)
      if (found === 'unchecked') unchecked++
      else if (found !== 'clean') conflicts++
    }
  }
  return { conflicts, unchecked, pairs: (names.length * (names.length - 1)) / 2 }
}

interface OpenedPairProps {
  names: [string, string]
  found: GridCell
  // How a clean pair is said, after the two names.
  clean: string
  onOpenFile?: (path: string) => void
  children?: ReactNode
}

export function OpenedPair({ names, found, clean, onOpenFile, children }: OpenedPairProps) {
  return (
    <section className="conflict-grid-opened" aria-label="Opened pair">
      <p className="conflict-grid-sentence">
        <span className="conflict-grid-ref">{names[0]}</span> and <span className="conflict-grid-ref">{names[1]}</span>
        {found === 'clean' && ` ${clean}`}
        {found === 'unchecked' && ' aren’t checked yet.'}
        {typeof found !== 'string' && `: ${plural(found.files.length, 'file')} would conflict.`}
      </p>
      {typeof found !== 'string' && (
        <ul className="changed-file-list">
          {found.files.map((path) => (
            <li key={path}>
              {onOpenFile ? (
                <button type="button" className="changed-file" title={path} onClick={() => onOpenFile(path)}>
                  <PathText path={path} className="changed-file-path" />
                </button>
              ) : (
                <span className="changed-file conflict-grid-file">
                  <PathText path={path} className="changed-file-path" />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {children}
    </section>
  )
}

// Every name against every other. Both halves are filled, so a row can be read across.
function ConflictGrid({ label, names, cell, selected, onSelect, opened }: ConflictGridProps) {
  const table = useRef<HTMLTableElement>(null)
  const [focused, setFocused] = useState<[number, number]>([0, 1])
  const [hovered, setHovered] = useState<[number, number] | null>(null)
  const [focusInside, setFocusInside] = useState(false)
  const at: [number, number] = focused.every((i) => i < names.length) ? focused : [0, 1]
  // The pair whose names are lit: under the pointer, else under the keyboard, else the open one.
  const traced = hovered ?? (focusInside ? at : selected)
  const { conflicts, unchecked, pairs } = count(names, cell)

  const onKeyDown = (e: KeyboardEvent) => {
    const step = STEPS[e.key]
    let next: [number, number]
    if (step) {
      next = [at[0] + step[0], at[1] + step[1]]
      // Nothing to compare with itself.
      if (next[0] === next[1]) next = [next[0] + step[0], next[1] + step[1]]
    } else if (e.key === 'Home') next = [at[0], at[0] === 0 ? 1 : 0]
    else if (e.key === 'End') next = [at[0], names.length - (at[0] === names.length - 1 ? 2 : 1)]
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(...at)
      return
    } else return
    e.preventDefault()
    table.current?.querySelector<HTMLElement>(`[data-cell="${next.join(',')}"]`)?.focus()
  }

  return (
    <div className="conflict-grid">
      <div className="conflict-grid-main">
        <p className="conflict-grid-total">
          {conflicts} of {plural(pairs, 'pair')} would conflict
        </p>
        <div className="conflict-grid-table">
          <table
            ref={table}
            role="grid"
            aria-label={label}
            onKeyDown={onKeyDown}
            onFocus={() => setFocusInside(true)}
            onBlur={() => setFocusInside(false)}
            onMouseLeave={() => setHovered(null)}
          >
            <thead>
              <tr>
                <td />
                {names.map((name, i) => (
                  <th
                    key={name}
                    scope="col"
                    title={name}
                    aria-label={name}
                    className={clsx(traced?.[1] === i && 'conflict-grid-traced')}
                  >
                    {i + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {names.map((name, a) => (
                <tr key={name}>
                  <th
                    scope="row"
                    title={name}
                    aria-label={name}
                    className={clsx(traced?.includes(a) && 'conflict-grid-traced')}
                  >
                    <span className="conflict-grid-number">{a + 1}</span>
                    <span className="conflict-grid-name">{name}</span>
                  </th>
                  {names.map((other, b) => {
                    if (a === b) return <td key={other} className="conflict-grid-self" aria-hidden="true" />
                    const found = cell(a, b)
                    const isSelected = selected?.[0] === a && selected[1] === b
                    return (
                      <td
                        key={other}
                        role="gridcell"
                        data-cell={`${a},${b}`}
                        tabIndex={at[0] === a && at[1] === b ? 0 : -1}
                        aria-selected={isSelected}
                        aria-label={`${name} and ${other}, ${inWords(found)}`}
                        className={typeof found === 'string' ? undefined : 'conflict-grid-conflict'}
                        onFocus={() => setFocused([a, b])}
                        onMouseEnter={() => setHovered([a, b])}
                        onClick={() => onSelect(a, b)}
                      >
                        {typeof found === 'string' ? MARK[found] : found.files.length}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="conflict-grid-legend">
          <span>
            <span className="conflict-grid-mark">{MARK.clean}</span> merges cleanly
          </span>
          <span>
            <span className="conflict-grid-mark conflict-grid-conflict">2</span> files would conflict
          </span>
          {unchecked > 0 && (
            <span>
              <span className="conflict-grid-mark">{MARK.unchecked}</span> not checked
            </span>
          )}
        </p>
      </div>
      <div className="conflict-grid-pair">
        {opened ?? <p className="conflict-grid-hint">Open a pair to list its files.</p>}
      </div>
    </div>
  )
}

export default ConflictGrid
