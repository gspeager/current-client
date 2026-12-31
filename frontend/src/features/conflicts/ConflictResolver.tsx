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
import { renderTokens } from '../diff/renderTokens'
import StepFooter from '../diff/StepFooter'
import { languageForPath } from '../diff/syntaxHighlight'
import { resultOf, type Choice, type Take } from './drafts'
import Lines from './Lines'
import { linesOf } from './sideWords'
import './ConflictResolver.scss'

// Fixed, so the two sides never share a color as two branches' lanes can.
export const OURS_COLOR = 'var(--accent-mark)'
export const THEIRS_COLOR = 'var(--person-2)'

interface ConflictResolverProps {
  path: string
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
// Longer text than this is typed into without syntax colors.
const COLORED_UP_TO = 20000
// And longer than this without line numbers.
const NUMBERED_UP_TO = 200000

// A field shows text without its last line ending, which would look like a line more.
// The colored text is behind a field whose own is transparent.
function Field({
  label,
  text,
  ends,
  language,
  line,
  placeholder,
  disabled,
  onChange,
}: {
  label: string
  text: string
  ends: boolean
  language: string | null
  // The first line's number, to number them.
  line?: number
  placeholder?: string
  disabled?: boolean
  onChange: (text: string) => void
}) {
  const colored = useRef<HTMLPreElement>(null)
  const numbers = useRef<HTMLDivElement>(null)
  const shown = ends ? text.replace(/\n$/, '') : text
  const numbered = line !== undefined && shown.length <= NUMBERED_UP_TO
  const change = (value: string) => {
    // The first Enter in an empty field makes the one line it already shows.
    if (value === '' || (ends && text === '' && value === '\n')) onChange(value)
    else onChange((ends && text === '\n' && value !== '\n' ? '\n' : '') + value + (ends ? '\n' : ''))
  }
  return (
    <div className="conflict-field">
      {numbered && (
        <div ref={numbers} className="conflict-numbers" aria-hidden="true">
          {shown.split('\n').map((text, n) => (
            <span key={n} className="conflict-line" data-line={line + n}>
              {text}
            </span>
          ))}
        </div>
      )}
      <pre ref={colored} aria-hidden="true">
        {renderTokens(shown, shown.length > COLORED_UP_TO ? null : language, 'field')}{' '}
      </pre>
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
        onScroll={(e) => {
          for (const { current } of [colored, numbers]) if (current) current.scrollLeft = e.currentTarget.scrollLeft
        }}
      />
    </div>
  )
}

function ConflictResolver({ path, file, choices, ours, theirs, disabled = false, onChoose }: ConflictResolverProps) {
  const language = languageForPath(path)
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
    const taken = ({ 1: 'ours', 2: 'theirs', 3: 'ours-theirs', 4: 'theirs-ours' } as Record<string, Take>)[e.key]
    if (taken) take(conflicts[at], taken)
    const proposal = file.parts[conflicts[at]].proposal
    if (e.key.toLowerCase() === 'a' && proposal && !choices[conflicts[at]]) take(conflicts[at], proposal.take as Take)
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
            language={language}
            line={part.line}
            disabled={disabled}
            onChange={(text) => onChoose(i, text === part.text ? null : { take: 'text', text })}
          />
        </div>
      )
    }
    return (
      <div key={i} className="conflict-text">
        {before > 0 && <Lines text={lines.slice(0, before).join('\n')} language={language} line={part.line} />}
        <button
          type="button"
          className="conflict-fold"
          title="Show them, to read or edit"
          onClick={() => setOpened((prev) => toggled(prev, i))}
        >
          <UnfoldVertical size={12} strokeWidth={1.75} aria-hidden="true" />
          {plural(lines.length - before - after, 'line')} without a conflict
        </button>
        {after > 0 && (
          <Lines text={lines.slice(-after).join('\n')} language={language} line={part.line + lines.length - after} />
        )}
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
        className={clsx('conflict-use', value === 'theirs-ours' && 'conflict-use-quiet')}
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
        <Lines
          text={part[which]}
          other={part[which === 'ours' ? 'theirs' : 'ours']}
          language={language}
          line={which === 'ours' ? part.line : part.theirsLine}
        />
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
          <span className="conflict-part-name">
            Conflict {n + 1} of {conflicts.length}
          </span>
          {choice && (
            <span className="conflict-part-settled">
              <Check size={12} strokeWidth={2} aria-hidden="true" /> Settled
            </span>
          )}
          {part.proposal && !choice && (
            <>
              <span className="conflict-proposal">
                Suggested: {part.proposal.take === 'ours' ? `use ${ours}` : 'use both'}. {part.proposal.reason}
                {part.proposal.sure ? '.' : '. The order may matter.'}
              </span>
              <button
                type="button"
                className={clsx('conflict-use', isCurrent && 'conflict-accept')}
                disabled={disabled}
                onClick={() => take(i, part.proposal?.take as Take)}
              >
                <span>Accept</span>
                {isCurrent && <Kbd>A</Kbd>}
              </button>
            </>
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
        {based.has(i) && (
          <div className="conflict-base" role="group" aria-label="Base">
            <Lines text={part.base} language={language} />
          </div>
        )}
        <div className="conflict-columns">
          {side('ours', ours, '1')}
          {side('theirs', theirs, '2')}
          <div className="conflict-column conflict-column-result">
            <div className="conflict-column-actions">
              <span className="conflict-result-label">Result</span>
              {takeButton('ours-theirs', 'Use both', `Use both: ${ours}, then ${theirs}`, '3')}
              {takeButton('theirs-ours', 'Incoming first', `Use both: ${theirs}, then ${ours}`, '4')}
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
              language={language}
              placeholder={choice ? 'Nothing is kept' : 'Choose a side, or type'}
              disabled={disabled}
              onChange={(text) => onChoose(i, { take: 'text', text })}
            />
          </div>
        </div>
      </section>
    )
  }

  const header = (label: string, branch?: string, color?: string) => (
    <span
      className={clsx('conflict-header', color ? 'conflict-header-tinted' : 'conflict-header-result')}
      style={{ '--side': color } as CSSProperties}
      title={branch ? `${label}: ${branch}` : undefined}
    >
      <span className="conflict-header-side">{label}</span>
      {branch && <span className="conflict-header-branch">{branch}</span>}
    </span>
  )

  const lastLine = Math.max(
    1,
    ...file.parts.flatMap((part) => [
      part.line + linesOf(part.conflict ? part.ours : part.text).length,
      part.theirsLine + linesOf(part.theirs).length,
    ]),
  )

  return (
    <div className="conflict-resolver" ref={root}>
      <div
        className={clsx('conflict-scroll', wrap && 'conflict-scroll-wrapped')}
        style={{ '--conflict-digits': String(lastLine).length } as CSSProperties}
      >
        {conflicts.length > 0 && (
          <div className="conflict-headers">
            {header('Current', ours, OURS_COLOR)}
            {header('Incoming', theirs, THEIRS_COLOR)}
            {header('Result')}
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
