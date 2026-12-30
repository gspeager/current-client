import { Fragment } from 'react'
import { renderTokens } from '../diff/renderTokens'
import { linesOf, markedLines, spacesShown } from './sideWords'
import './Lines.scss'

interface LinesProps {
  text: string
  language?: string | null
  // What the lines are compared with, to mark the words that differ.
  other?: string
}

function Lines({ text, language = null, other }: LinesProps) {
  if (text === '' || text === '\n') return <p className="conflict-none">{text ? 'One blank line' : 'No lines'}</p>
  const lines = other ? markedLines(text, other) : linesOf(text).map((line) => [{ text: line, changed: false }])
  return (
    <pre className="conflict-lines">
      {lines.map((spans, n) => (
        <Fragment key={n}>
          {n > 0 && '\n'}
          {spans.map((span, i) =>
            span.changed ? (
              <mark key={i} className="conflict-word">
                {span.text.trim() === '' ? spacesShown(span.text) : renderTokens(span.text, language, i)}
              </mark>
            ) : (
              <Fragment key={i}>{renderTokens(span.text, language, i)}</Fragment>
            ),
          )}
        </Fragment>
      ))}
    </pre>
  )
}

export default Lines
