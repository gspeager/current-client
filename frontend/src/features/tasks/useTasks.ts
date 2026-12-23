import { useCallback, useEffect, useRef, useState } from 'react'
import { Events } from '@wailsio/runtime'
import { TaskService, type TaskInfo } from '@current-client-bindings/app'
import { errorMessage } from '../../lib/errors'
import { useAsyncData } from '../../lib/useAsyncData'
import { useDialogs } from '../../lib/useDialogs'
import { decodeBase64 } from '../../lib/base64'

const OUTPUT_EVENT = 'task:output'
const DONE_EVENT = 'task:done'
// What's kept of a run's output, from the end, in memory only.
const MOST_OUTPUT = 2 << 20
let nextRun = 0

export type RunStatus = 'running' | 'passed' | 'failed' | 'stopped'

interface TaskRun {
  runId: string
  status: RunStatus
  output: string
  exitCode: number
  durationMs: number
}

// Colors and cursor moves, which a captured run has no use for.
const ESCAPES = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g // eslint-disable-line no-control-regex

const UNFINISHED = /(?:\x1b(?:\[[0-9;?]*[ -/]*|\][^\x07\x1b]*)?|\r)$/ // eslint-disable-line no-control-regex

export function useTasks(repoPath: string | null, refreshKey: unknown) {
  const { confirm } = useDialogs()
  const {
    data: list,
    error: listError,
    reload,
  } = useAsyncData(() => (repoPath ? TaskService.List(repoPath) : null), [repoPath], { refreshKey })
  const [runs, setRuns] = useState<Record<string, TaskRun>>({})
  // taskKey is set when it's about starting one task.
  const [error, setError] = useState<{ message: string; taskKey?: string } | null>(null)
  const [ended, setEnded] = useState(0)
  const [warning, setWarning] = useState<{ repo: string; text: string } | null>(null)
  const taskOfRun = useRef(new Map<string, string>())
  // Read when starting one, as a closure kept from before a push can be behind `runs`.
  const running = useRef(new Set<string>())
  const streams = useRef(new Map<string, { decoder: TextDecoder; partial: string }>())
  const checklistRuns = useRef(new Map<string, string>())

  useEffect(() => {
    const offOutput = Events.On(OUTPUT_EVENT, ({ data }: { data: { runId: string; data: string } }) => {
      const taskKey = taskOfRun.current.get(data.runId)
      if (!taskKey) return
      let stream = streams.current.get(data.runId)
      if (!stream) {
        stream = { decoder: new TextDecoder(), partial: '' }
        streams.current.set(data.runId, stream)
      }
      const bytes = decodeBase64(data.data)
      const decoded = stream.partial + stream.decoder.decode(bytes, { stream: true })
      // An escape or line ending cut off by the read waits for the rest of it.
      const cut = decoded.match(UNFINISHED)?.[0] ?? ''
      stream.partial = cut
      const text = decoded
        .slice(0, decoded.length - cut.length)
        .replace(ESCAPES, '')
        .replace(/\r\n/g, '\n')
      setRuns((prev) => {
        const run = prev[taskKey]
        if (!run || run.runId !== data.runId) return prev
        const output = (run.output + text).slice(-MOST_OUTPUT)
        return { ...prev, [taskKey]: { ...run, output } }
      })
    })
    const offDone = Events.On(
      DONE_EVENT,
      ({ data }: { data: { runId: string; exitCode: number; durationMs: number; stopped: boolean } }) => {
        const taskKey = taskOfRun.current.get(data.runId)
        if (!taskKey) return
        streams.current.delete(data.runId)
        taskOfRun.current.delete(data.runId)
        running.current.delete(taskKey)
        setEnded((n) => n + 1)
        const status: RunStatus = data.stopped ? 'stopped' : data.exitCode === 0 ? 'passed' : 'failed'
        setRuns((prev) => {
          const run = prev[taskKey]
          if (!run || run.runId !== data.runId) return prev
          return { ...prev, [taskKey]: { ...run, status, exitCode: data.exitCode, durationMs: data.durationMs } }
        })
        const checklist = checklistRuns.current.get(data.runId)
        if (checklist && status === 'failed') {
          setWarning({
            repo: taskKey.split('\0')[0],
            text: `${checklist} failed after the last commit or push. It didn't stop it.`,
          })
        }
        checklistRuns.current.delete(data.runId)
      },
    )
    return () => {
      offOutput()
      offDone()
    }
  }, [])

  const key = useCallback((id: string, path = repoPath) => `${path}\0${id}`, [repoPath])

  // The run is known before it starts, since a quick one can finish before the
  // call that started it returns.
  const launch = async (task: TaskInfo, path: string, checklist = false) => {
    const taskKey = key(task.id, path)
    if (running.current.has(taskKey)) return
    running.current.add(taskKey)
    setError(null)
    nextRun += 1
    const runId = `run-${Date.now()}-${nextRun}`
    taskOfRun.current.set(runId, taskKey)
    if (checklist) checklistRuns.current.set(runId, task.name)
    setRuns((prev) => ({ ...prev, [taskKey]: { runId, status: 'running', output: '', exitCode: 0, durationMs: 0 } }))
    try {
      await TaskService.Run(path, task.id, runId)
    } catch (err: unknown) {
      setError({ message: errorMessage(err), taskKey })
      taskOfRun.current.delete(runId)
      checklistRuns.current.delete(runId)
      running.current.delete(taskKey)
      setRuns((prev) => {
        const next = { ...prev }
        delete next[taskKey]
        return next
      })
    }
  }

  // Shows the command and folder before its first run, and again if it has changed.
  // The list is read again first, since editing a Makefile moves no ref.
  // path is another worktree's, where the command can differ.
  const run = async (listed: TaskInfo, path = repoPath) => {
    if (!path) return
    const taskKey = key(listed.id, path)
    setError(null)
    const fresh = await TaskService.List(path).catch(() => null)
    const task = fresh ? fresh.tasks.find((item) => item.id === listed.id) : listed
    if (!task) {
      setError({ message: `${listed.command} isn't one of this worktree's tasks.`, taskKey })
      return
    }
    if (!task.approved) {
      const confirmed = await confirm({
        title: 'Run this command?',
        command: task.command,
        message: [
          task.file ? `From ${task.file}, which hasn't been approved as it is now.` : 'Not approved yet.',
          task.note,
        ]
          .filter(Boolean)
          .join('\n'),
        folder: path,
        confirmLabel: 'Run',
      })
      if (!confirmed) return
      try {
        await TaskService.Approve(path, task.id, task.fingerprint)
      } catch (err: unknown) {
        setError({ message: errorMessage(err), taskKey })
        return
      }
      reload()
    }
    await launch(task, path)
  }

  const stop = (taskId: string, path = repoPath) => {
    const current = runs[key(taskId, path)]
    if (current) void TaskService.Stop(current.runId).catch(() => undefined)
  }

  // Alongside a commit or push, never in its way. Anything not yet approved is
  // skipped and named, since nothing runs without having been seen.
  const runChecklist = async (kind: 'commit' | 'push') => {
    if (!repoPath) return
    const fresh = await TaskService.List(repoPath).catch(() => null)
    if (!fresh) return
    const ids = kind === 'commit' ? fresh.beforeCommit : fresh.beforePush
    const chosen = fresh.tasks.filter((task) => ids.includes(task.id))
    const skipped = chosen.filter((task) => !task.approved)
    setWarning(
      skipped.length > 0
        ? { repo: repoPath, text: `Not run, since not approved: ${skipped.map((t) => t.name).join(', ')}.` }
        : null,
    )
    for (const task of chosen) {
      if (task.approved) void launch(task, repoPath, true)
    }
  }

  const setChecklist = async (kind: 'commit' | 'push', id: string, on: boolean) => {
    if (!repoPath || !list) return
    const current = kind === 'commit' ? list.beforeCommit : list.beforePush
    const next = on ? [...current, id] : current.filter((item) => item !== id)
    await TaskService.SetChecklist(repoPath, kind, next).catch((err: unknown) =>
      setError({ message: errorMessage(err) }),
    )
    reload()
  }

  const setOnBoard = async (id: string, on: boolean) => {
    if (!repoPath || !list) return
    const next = on ? [...list.onBoard, id] : list.onBoard.filter((item) => item !== id)
    await TaskService.SetOnBoard(repoPath, next).catch((err: unknown) => setError({ message: errorMessage(err) }))
    reload()
  }

  // A worktree added where another was removed starts without its runs, unless one still goes on.
  const forget = (path: string) => {
    const there = (taskKey?: string) => taskKey?.startsWith(`${path}\0`)
    setRuns((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([taskKey, run]) => run.status === 'running' || !there(taskKey))),
    )
    setError((prev) => (there(prev?.taskKey) ? null : prev))
  }

  const errorOf = (taskId: string, path = repoPath) => (error?.taskKey === key(taskId, path) ? error.message : null)

  const runOf = (taskId: string, path = repoPath): TaskRun | undefined => runs[key(taskId, path)]

  return {
    list,
    error: error?.message ?? listError,
    warning: warning?.repo === repoPath ? warning.text : null,
    dismissWarning: () => setWarning(null),
    run,
    stop,
    runOf,
    // How many runs have ended, in any worktree.
    ended,
    runChecklist,
    setChecklist,
    setOnBoard,
    forget,
    errorOf,
    reload,
  }
}
