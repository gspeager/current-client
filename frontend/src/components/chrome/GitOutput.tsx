import clsx from 'clsx'
import { ChevronRight } from 'lucide-react'
import { gitFailureFor, type GitFailure } from '../../lib/errors'
import { useDismissibleDetails } from '../../lib/useDismissibleDetails'
import './GitOutput.scss'

interface GitOutputProps {
  message: string | null | undefined
  // A popover opens over what's below instead of pushing it down.
  popover?: boolean
  // Where there's no room for the failure's sentence: this stands for it, and the sentence opens with the output.
  summary?: string
}

// Closed under a failure's sentence: the git command that failed and what it said.
function GitOutput({ message, popover = false, summary }: GitOutputProps) {
  // Only a popover closes on Escape or a click outside: it covers what's under it.
  const dismissible = useDismissibleDetails()
  const failure = gitFailureFor(message)
  if (!failure && !summary) return null
  const text = failure && gitOutputText(failure)
  return (
    <details ref={popover ? dismissible : undefined} className={clsx('git-output', popover && 'git-output-popover')}>
      <summary className={clsx(summary && 'git-output-failed')}>
        <ChevronRight size={14} strokeWidth={1.5} aria-hidden="true" />
        {summary ?? 'Show Git output'}
      </summary>
      <div className="git-output-body">
        {summary && <p className="git-output-message">{message}</p>}
        {text && (
          <>
            <pre className="git-output-text">{text}</pre>
            <button type="button" className="git-output-copy" onClick={() => void navigator.clipboard.writeText(text)}>
              Copy
            </button>
          </>
        )}
      </div>
    </details>
  )
}

export function gitOutputText({ command, exitCode, output }: GitFailure): string {
  return [command + (exitCode ? `\nexit ${exitCode}` : ''), output].filter(Boolean).join('\n\n')
}

export default GitOutput
