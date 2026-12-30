import clsx from 'clsx'
import { useRef, useState, type CSSProperties } from 'react'
import { Check, UnfoldVertical } from 'lucide-react'
import type { ConflictFileInfo, ConflictPartInfo } from '@current-client-bindings/app'
import Kbd from '../../components/controls/Kbd'
import { useCurrentClientRoot } from '../../lib/currentClientRoot'
import { plural } from '../../lib/plural'
import { toggled } from '../../lib/sets'
import { isTypingTarget, matchesShortcut } from '../../lib/shortcuts'
import { useWindowKeydown } from '../../lib/useWindowKeydown'
import { useDiffWrap } from '../diff/diffWrap'
import StepFooter from '../diff/StepFooter'
import { resultOf, type Choice, type Take } from './drafts'
import Lines from './Lines'
import './ConflictResolver.scss'

// Fixed, so the two sides never share a color as two branches' lanes can.
export const OURS_COLOR = 'var(--accent-mark)'
export const THEIRS_COLOR = 'var(--person-2)'

interface ConflictResolverProps {
  file: ConflictFileInfo
  choices: Record<number, Choice>
  // The branches' names.
  ours: string
  theirs: string
  disabled?: boolean
  onChoose: (part: number, choice: Choice | null) => void
}

// Lines shown beside a conflict where the text around it is folded.
const CONTEXT = 3
const FOLDED_FROM = 2 * CONTEXT + 3

const linesOf = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'))

// A field shows text without its last line ending, which would look like a line more.
function Field({
  label,
  text,
  ends,
  placeholder,
  disabled,
  onChange,
}: {
  label: string
  text: string
  ends: boolean
  placeholder?: string
  disabled?: boolean
  onChange: (text: string) => void
}) {
  const shown = ends ? text.replace(/\n$/, '') : text
  const change = (value: string) => {
    // The first Enter in an empty field makes the one line it already shows.
    if (value === '' || (ends && text === '' && value === '\n')) onChange(value)
    else onChange((ends && text === '\n' && value !== '\n' ? '\n' : '') + value + (ends ? '\n' : ''))
  }
  return (
    <div className="conflict-field">
      <pre aria-hidden="true">{shown + ' '}</pre>
      <textarea
        aria-label={label}
        value={shown}
        placeholder={text === '\n' ? 'One blank line' : placeholder}
        readOnly={disabled}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        rows={1}
        onChange={(e) => change(e.target.value)}
      />
    </div>
  )
}

function ConflictResolver({ file, choices, ours, theirs, disabled = false, onChoose }: ConflictResolverProps) {
  const { element } = useCurrentClientRoot()
  const root = useRef<HTMLDivElement>(null)
  const { wrap } = useDiffWrap()
  const [current, setCurrent] = useState(0)
  const [opened, setOpened] = useState<Set<number>>(new Set())
  const [based, setBased] = useState<Set<number>>(new Set())
  const conflicts = file.parts.flatMap((part, i) => (part.conflict ? [i] : []))
  const left = conflicts.filter((i) => !choices[i]).length
  const at = Math.min(current, conflicts.length - 1)

  const take = (part: number, take: Take) => !disabled && onChoose(part, { take, text: choices[part]?.text ?? '' })

  const step = (by: number) => {
    const next = Math.min(conflicts.length - 1, Math.max(0, at + by))
    setCurrent(next)
    const section = root.current?.querySelector<HTMLElement>(`[data-conflict="${next}"]`)
    section?.focus({ preventScroll: true })
    section?.scrollIntoView?.({ block: 'nearest' })
  }

  useWindowKeydown((e) => {
    if (conflicts.length === 0 || (element ?? document).querySelector('[role="dialog"], [role="alertdialog"]')) return
    const typing = isTypingTarget(e.target)
    const inside = !!root.current?.contains(document.activeElement)
    if (typing && !inside) return
    const forward = matchesShortcut(e, 'F7') || matchesShortcut(e, 'alt+ArrowDown')
    if (forward || matchesShortcut(e, 'shift+F7') || matchesShortcut(e, 'alt+ArrowUp')) {
      e.preventDefault()
      step(forward ? 1 : -1)
      return
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey || !inside) return
    const taken = ({ 1: 'ours', 2: 'theirs', 3: 'ours-theirs' } as Record<string, Take>)[e.key]
    if (taken) take(conflicts[at], taken)
  })

  // Whether a part ends in a line ending, which only the file's last one may not.
  const ends = (part: ConflictPartInfo, i: number) =>
    i < file.parts.length - 1 || [part.text, part.ours, part.theirs].some((text) => text.endsWith('\n'))

  const renderText = (part: ConflictPartInfo, i: number) => {
    const text = resultOf(part, choices[i]) ?? ''
    const lines = linesOf(text)
    const before = i === 0 ? 0 : CONTEXT
    const after = i === file.parts.length - 1 ? 0 : CONTEXT
    if (
      file.parts.length === 1 ||
      lines.length < FOLDED_FROM ||
      opened.has(i) ||
      choices[i] ||
      part.markers.length > 0
    ) {
      return (
        <div key={i} className="conflict-text">
          <Field
            label={conflicts.length === 0 ? 'The file' : `Text ${i === 0 ? 'before the first' : 'after a'} conflict`}
            text={text}
            ends={ends(part, i)}
            disabled={disabled}
            onChange={(text) => onChoose(i, text === part.text ? null : { take: 'text', text })}
          />
        </div>
      )
    }
    return (
      <div key={i} className="conflict-text">
        {before > 0 && <pre className="conflict-lines">{lines.slice(0, before).join('\n')}</pre>}
        <button
          type="button"
          className="conflict-fold"
          title="Show them, to read or edit"
          onClick={() => setOpened((prev) => toggled(prev, i))}
        >
          <UnfoldVertical size={12} strokeWidth={1.75} aria-hidden="true" />
          {plural(lines.length - before - after, 'line')} without a conflict
        </button>
        {after > 0 && <pre className="conflict-lines">{lines.slice(-after).join('\n')}</pre>}
      </div>
    )
  }

  const renderConflict = (part: ConflictPartInfo, i: number) => {
    const n = conflicts.indexOf(i)
    const choice = choices[i]
    const result = resultOf(part, choice)
    const isCurrent = n === at
    const takeButton = (value: Take, label: string, title?: string, key?: string) => (
      <button
        type="button"
        className="conflict-use"
        aria-pressed={choice?.take === value}
        disabled={disabled}
        title={title}
        onClick={() => take(i, value)}
      >
        <span>{label}</span>
        {isCurrent && key && <Kbd>{key}</Kbd>}
      </button>
    )
    const side = (which: 'ours' | 'theirs', name: string, key: string) => (
      <div
        className={`conflict-column conflict-column-${which}`}
        style={{ '--side': which === 'ours' ? OURS_COLOR : THEIRS_COLOR } as CSSProperties}
        role="group"
        aria-label={name}
      >
        <div className="conflict-column-actions">{takeButton(which, `Use ${name}`, `Use ${name}`, key)}</div>
        <Lines text={part[which]} />
      </div>
    )
    return (
      <section
        key={i}
        className={clsx('conflict-part', isCurrent && 'conflict-part-current')}
        aria-label={`Conflict ${n + 1} of ${conflicts.length}`}
        data-conflict={n}
        tabIndex={-1}
        onFocus={() => setCurrent(n)}
        onMouseDown={() => setCurrent(n)}
      >
        <div className="conflict-part-bar">
          <span>
            Conflict {n + 1} of {conflicts.length}
          </span>
          {choice && (
            <span className="conflict-part-settled">
              <Check size={12} strokeWidth={2} aria-hidden="true" /> Settled
            </span>
          )}
          <button
            type="button"
            className="conflict-base-toggle"
            aria-expanded={based.has(i)}
            disabled={!part.hasBase}
            title={part.hasBase ? 'What both sides started from' : 'What both sides started from isn’t known here'}
            onClick={() => setBased((prev) => toggled(prev, i))}
          >
            {based.has(i) ? 'Hide base' : 'Show base'}
          </button>
        </div>
        {part.proposal && !choice && (
          <div className="conflict-proposal">
            <span>
              Suggested: {part.proposal.take === 'ours' ? `use ${ours}` : 'use both'}. {part.proposal.reason}
              {part.proposal.sure ? '.' : '. The order may matter.'}
            </span>
            <button
              type="button"
              className="conflict-use"
              disabled={disabled}
              onClick={() => take(i, part.proposal?.take as Take)}
            >
              Accept
            </button>
          </div>
        )}
        {based.has(i) && (
          <div className="conflict-base" role="group" aria-label="Base">
            <Lines text={part.base} />
          </div>
        )}
        <div className="conflict-columns">
          {side('ours', ours, '1')}
          <div className="conflict-column conflict-column-result">
            <div className="conflict-column-actions">
              {takeButton('ours-theirs', 'Use both', `${ours}, then ${theirs}`, '3')}
              {takeButton('theirs-ours', 'Use both, incoming first', `${theirs}, then ${ours}`)}
              {choice?.text &&
                choice.take !== 'text' &&
                takeButton('text', 'Typed text', 'Back to what was typed here')}
              {choice && (
                <button type="button" className="conflict-use" disabled={disabled} onClick={() => onChoose(i, null)}>
                  Reset
                </button>
              )}
            </div>
            <Field
              label={`Result of conflict ${n + 1}`}
              text={result ?? ''}
              ends={ends(part, i)}
              placeholder={choice ? 'Nothing is kept' : 'Choose a side, or type'}
              disabled={disabled}
              onChange={(text) => onChoose(i, { take: 'text', text })}
            />
          </div>
          {side('theirs', theirs, '2')}
        </div>
      </section>
    )
  }

  const header = (label: string, branch?: string, color?: string) => (
    <span className="conflict-header" title={branch ? `${label}: ${branch}` : undefined}>
      <span className="conflict-header-dot" style={color ? { background: color } : undefined} />
      <span className="conflict-header-side">{label}</span>
      {branch && <span className="conflict-header-branch">{branch}</span>}
    </span>
  )

  return (
    <div className="conflict-resolver" ref={root}>
      <div className={clsx('conflict-scroll', wrap && 'conflict-scroll-wrapped')}>
        {conflicts.length > 0 && (
          <div className="conflict-headers">
            {header('Current', ours, OURS_COLOR)}
            {header('Result')}
            {header('Incoming', theirs, THEIRS_COLOR)}
          </div>
        )}
        {file.parts.map((part, i) => (part.conflict ? renderConflict(part, i) : renderText(part, i)))}
      </div>
      {conflicts.length > 0 && (
        <StepFooter
          what="conflict"
          current={at}
          total={conflicts.length}
          onStep={step}
          note={left === 0 ? 'All settled' : undefined}
        />
      )}
    </div>
  )
}

export default ConflictResolver
