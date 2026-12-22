import type { TaskInfo } from '@current-client-bindings/app'
import type { useTasks } from '../tasks/useTasks'

interface SetupNoteProps {
  task: TaskInfo
  path: string
  tasks: Pick<ReturnType<typeof useTasks>, 'run' | 'stop' | 'runOf' | 'errorOf'>
}

function SetupNote({ task, path, tasks }: SetupNoteProps) {
  const run = tasks.runOf(task.id, path)
  const error = tasks.errorOf(task.id, path)
  const state = {
    running: 'is running',
    passed: 'passed',
    failed: `failed, exit ${run?.exitCode}. Its output is in Tasks there.`,
    stopped: 'stopped',
    none: 'not run',
  }[run?.status ?? 'none']
  return (
    <>
      <p className="worktrees-panel-created">
        <span title={task.command}>
          {task.name} {state}
        </span>
        {run?.status === 'running' ? (
          <button type="button" onClick={() => tasks.stop(task.id, path)}>
            Stop
          </button>
        ) : (
          run?.status !== 'passed' && (
            <button type="button" onClick={() => void tasks.run(task, path)}>
              Run
            </button>
          )
        )}
      </p>
      {error && <p className="worktrees-panel-error">{error}</p>}
    </>
  )
}

export default SetupNote
