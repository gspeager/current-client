import { Fragment } from 'react'
import { renderTokens } from '../diff/renderTokens'
import { linesOf, markedLines, spacesShown } from './sideWords'
import './Lines.scss'

interface LinesProps {
  text: string
  language?: string | null
  // What the lines are compared with, to mark the words that differ.
  other?: string
  // The first line's number, to number them.
  line?: number
}

function Lines({ text, language = null, other, line }: LinesProps) {
  if (text === '' || text === '\n') return <p className="conflict-none">{text ? 'One blank line' : 'No lines'}</p>
  const lines = other ? markedLines(text, other) : linesOf(text).map((line) => [{ text: line, changed: false }])
  return (
    <pre className="conflict-lines">
      {lines.map((spans, n) => (
        <span key={n} className="conflict-line" data-line={line && line + n}>
          {spans.map((span, i) =>
            span.changed ? (
              <mark key={i} className="conflict-word">
                {span.text.trim() === '' ? spacesShown(span.text) : renderTokens(span.text, language, i)}
              </mark>
            ) : (
              <Fragment key={i}>{renderTokens(span.text, language, i)}</Fragment>
            ),
          )}
          {n < lines.length - 1 && '\n'}
        </span>
      ))}
    </pre>
  )
}

export default Lines
