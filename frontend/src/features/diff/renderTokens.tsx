import type { Key, ReactNode } from 'react'
import { tokenizeLine } from './syntaxHighlight'

export function renderTokens(text: string, language: string | null, keyPrefix: Key): ReactNode[] {
  return tokenizeLine(text, language).map((span, i) =>
    span.role ? (
      <span key={`${keyPrefix}-${i}`} className={`token-${span.role}`}>
        {span.text}
      </span>
    ) : (
      span.text
    ),
  )
}
