import clsx from 'clsx'
import type { TaskResultInfo } from '@current-client-bindings/app'
import { CIIcon } from '../../components/git/CIIcon'
import { relativeTime } from '../../lib/relativeTime'
import { describeResult, explainResult, STATE_LABEL } from './taskResult'
import './TaskResultMark.scss'

// Whether it passed, and what's wrong with the result if it isn't on the code as it is.
// The whole sentence is in the tooltip.
function TaskResultMark({ result, when = false }: { result: TaskResultInfo; when?: boolean }) {
  return (
    <span
      className={clsx('task-result', !result.passed && 'task-result-failed')}
      title={`${describeResult(result)}. ${explainResult(result)}`}
    >
      <CIIcon status={result.passed ? 'success' : 'failed'} size={12} />
      {result.passed ? 'Passed' : 'Failed'}
      {when && ` · ${relativeTime(new Date(result.at)).replace(/ ago$/, '')}`}
      {result.state !== 'current' && ` · ${STATE_LABEL[result.state]}`}
    </span>
  )
}

export default TaskResultMark
