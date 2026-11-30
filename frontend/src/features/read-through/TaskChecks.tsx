import type { TaskListInfo, TaskResultInfo } from '@current-client-bindings/app'
import TaskResultMark from '../tasks/TaskResultMark'
import OverviewHeading from './OverviewHeading'

interface TaskChecksProps {
  list: TaskListInfo
  results: Partial<Record<string, TaskResultInfo>>
}

// The last result of each of the worktree's tasks, and whether it ran on the code as
// it is, with the checklist's tasks that haven't run. Running them stays in Tasks,
// where commands are approved.
function TaskChecks({ list, results }: TaskChecksProps) {
  const ran = list.tasks.filter((task) => results[task.id])
  const checklist = new Set([...list.beforeCommit, ...list.beforePush])
  const notRun = list.tasks.filter((task) => checklist.has(task.id) && !results[task.id])
  if (ran.length === 0 && notRun.length === 0) return null
  return (
    <section className="read-through-notes" aria-label="Tasks">
      <OverviewHeading>Tasks</OverviewHeading>
      <ul className="read-through-note-list">
        {ran.map((task) => (
          <li key={task.id} className="read-through-task">
            <span className="read-through-task-name" title={task.command}>
              {task.name}
            </span>
            <TaskResultMark result={results[task.id]!} when />
          </li>
        ))}
        {notRun.map((task) => (
          <li key={task.id} className="read-through-task">
            <span className="read-through-task-name" title={task.command}>
              {task.name}
            </span>
            <span className="read-through-task-not-run">Not run here</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default TaskChecks
