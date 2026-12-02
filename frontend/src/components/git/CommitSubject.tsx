import type { ReactNode } from 'react'
import type { Links } from '@current-client-bindings/core/hostlink'
import { parsePrefix } from '../../lib/conventionalCommit'
import type { ReferenceCards } from '../../lib/useReferenceCards'
import ReferenceText from './ReferenceText'
import './CommitSubject.scss'

interface CommitSubjectProps {
  subject: string
  // Dims a conventional commit's type, in a repository that follows them.
  conventional?: boolean
  links: Links | null
  cards?: ReferenceCards
  render?: (segment: string) => ReactNode
}

function CommitSubject({ subject, conventional = false, links, cards, render = (s) => s }: CommitSubjectProps) {
  const prefix = (conventional && parsePrefix(subject)?.prefix) || ''
  return (
    <>
      {prefix && <span className="commit-subject-type">{render(prefix)}</span>}
      <ReferenceText text={subject.slice(prefix.length)} links={links} cards={cards} render={render} />
    </>
  )
}

export default CommitSubject
