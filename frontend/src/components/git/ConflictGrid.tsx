import clsx from 'clsx'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import ScrollCue from '../chrome/ScrollCue'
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
  // How a clean pair is said, after the two names.
  clean: string
  // Given where two names can be compared, as a whole or at one file.
  onCompare?: (a: number, b: number, path?: string) => void
}

// Past this many, a column is headed by its number alone.
const NAMED_COLUMNS = 8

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

function pairsOf(names: string[], cell: ConflictGridProps['cell']) {
  const conflicts: { a: number; b: number; files: string[] }[] = []
  let unchecked = 0
  for (let a = 0; a < names.length; a++) {
    for (let b = a + 1; b < names.length; b++) {
      const found = cell(a, b)
      if (found === 'unchecked') unchecked++
      else if (found !== 'clean') conflicts.push({ a, b, files: found.files })
    }
  }
  return { conflicts, unchecked, pairs: (names.length * (names.length - 1)) / 2 }
}

const NBSP = '\u00a0'

const lastSegment = (name: string) => name.slice(name.lastIndexOf('/') + 1)

// The characters on a line of a column's name.
const COLUMN_WIDTH = 12

// A name too long for one line is broken after a hyphen where both halves fit, and
// is cut on one line where they don't.
export function columnLines(name: string): string[] {
  if (name.length <= COLUMN_WIDTH) return [name]
  const cut = name.lastIndexOf('-', COLUMN_WIDTH - 1) + 1
  return cut > 0 && name.length - cut <= COLUMN_WIDTH ? [name.slice(0, cut), name.slice(cut)] : [name]
}

// Every name against every other. Both halves are filled, so a row can be read across.
function ConflictGrid({ label, names, cell, selected, onSelect, clean, onCompare }: ConflictGridProps) {
  const table = useRef<HTMLTableElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState<[number, number]>([0, 1])
  const [hovered, setHovered] = useState<[number, number] | null>(null)
  const [focusInside, setFocusInside] = useState(false)
  const at: [number, number] = focused.every((i) => i < names.length) ? focused : [0, 1]
  // The pair whose names are lit: under the pointer, else under the keyboard, else the open one.
  const traced = hovered ?? (focusInside ? at : selected)
  const { conflicts, unchecked, pairs } = pairsOf(names, cell)
  const isSelected = (a: number, b: number) => !!selected && a !== b && selected.includes(a) && selected.includes(b)
  const opened = selected && cell(...selected)
  const selectedKey = selected?.join()
  const compare = selected && onCompare && (
    <button type="button" className="conflict-grid-compare" onClick={() => onCompare(...selected)}>
      Compare
    </button>
  )

  const namesKey = names.join('\0')
  useEffect(() => {
    const open = list.current?.querySelector('.conflict-pair-open')
    if (open) open.scrollIntoView?.({ block: 'nearest' })
    else list.current?.scrollTo?.({ top: 0 })
  }, [selectedKey, namesKey])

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
          {conflicts.length} of {plural(pairs, 'pair')} would conflict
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
                    {names.length <= NAMED_COLUMNS &&
                      columnLines(lastSegment(name)).map((line) => (
                        <span key={line} className="conflict-grid-column-name">
                          {line}
                        </span>
                      ))}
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
                    return (
                      <td
                        key={other}
                        role="gridcell"
                        data-cell={`${a},${b}`}
                        tabIndex={at[0] === a && at[1] === b ? 0 : -1}
                        aria-selected={isSelected(a, b)}
                        aria-label={`${name} and ${other}, ${inWords(found)}`}
                        className={clsx(
                          typeof found !== 'string' && 'conflict-grid-conflict',
                          traced && (traced[0] === a || traced[1] === b) && 'conflict-grid-band',
                        )}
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
            <span className="conflict-grid-mark conflict-grid-conflict">n</span> files would conflict
          </span>
          {unchecked > 0 && (
            <span>
              <span className="conflict-grid-mark">{MARK.unchecked}</span> not checked
            </span>
          )}
        </p>
      </div>
      <div className="conflict-grid-pair">
        {selected && typeof opened === 'string' && (
          <section className="conflict-grid-opened" aria-label="Opened pair">
            <p className="conflict-grid-sentence">
              <span className="conflict-grid-ref">{names[selected[0]]}</span> and{' '}
              <span className="conflict-grid-ref">{names[selected[1]]}</span>{' '}
              {opened === 'clean' ? clean : 'aren’t checked yet.'}
            </p>
            {compare}
          </section>
        )}
        {conflicts.length === 0 ? (
          <p className="conflict-grid-hint">No pairs would conflict.</p>
        ) : (
          <div ref={list} className="conflict-pairs-scroll">
            <ul className="conflict-pairs" aria-label="Pairs that would conflict">
              {conflicts.map(({ a, b, files }) => {
                const open = isSelected(a, b)
                return (
                  <li key={`${names[a]} ${names[b]}`} className={clsx('conflict-pair', open && 'conflict-pair-open')}>
                    <button
                      type="button"
                      className="conflict-pair-row"
                      aria-expanded={open}
                      onClick={() => onSelect(a, b)}
                    >
                      <span className="conflict-pair-names">
                        {names[a]} <span className="conflict-pair-times">×</span>
                        {NBSP}
                        {names[b]}
                      </span>
                      <span className="conflict-pair-count">{plural(files.length, 'file')}</span>
                      {!open && <span className="conflict-pair-files">{files.join(', ')}</span>}
                    </button>
                    {open && (
                      <div className="conflict-pair-detail">
                        <ul className="changed-file-list">
                          {files.map((path) => (
                            <li key={path}>
                              {onCompare ? (
                                <button
                                  type="button"
                                  className="changed-file"
                                  title={path}
                                  onClick={() => selected && onCompare(...selected, path)}
                                >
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
                        {compare}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
            <ScrollCue />
          </div>
        )}
      </div>
    </div>
  )
}

export default ConflictGrid
