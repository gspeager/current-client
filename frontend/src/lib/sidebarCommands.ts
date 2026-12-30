import { createContext, useContext, useEffect, type Context } from 'react'
import { useEventCallback } from 'usehooks-ts'

// Something elsewhere in the app, such as the palette, asking a sidebar
// section to open one of its forms or dialogs.
export type SidebarCommand =
  | 'filter-branches'
  | 'new-branch'
  | 'clean-up'
  | 'branch-review'
  | 'conflict-grid'
  | 'tidy-up'
  | 'restack'
  | 'new-tag'
  | 'publish-release'
  | 'new-stash'
  | 'show-stash'
  | 'new-worktree'
  | 'new-remote'

// The same, for Changes.
export type ChangesCommand =
  'write-message' | 'stage-all' | 'unstage-all' | 'amend' | 'commit-and-push' | 'open-in-editor'

// The sidebar reveals the command's section first. A collapsed sidebar draws
// no sections, so a command asked then waits for its handler to register.
function createCommands<Command extends string>() {
  const handlers = new Map<Command, () => void>()
  let reveal: ((command: Command) => void) | null = null
  let pending: Command | null = null
  return {
    run(command: Command) {
      reveal?.(command)
      const handler = handlers.get(command)
      pending = handler ? null : command
      handler?.()
    },
    onReveal(show: (command: Command) => void) {
      reveal = show
      return () => {
        if (reveal === show) reveal = null
      }
    },
    register(command: Command, handler: () => void) {
      handlers.set(command, handler)
      if (pending === command) {
        pending = null
        handler()
      }
      return () => {
        if (handlers.get(command) === handler) handlers.delete(command)
      }
    },
  }
}

type Commands<Command extends string> = ReturnType<typeof createCommands<Command>>

export type SidebarCommands = Commands<SidebarCommand>
export const createSidebarCommands = () => createCommands<SidebarCommand>()
export const createChangesCommands = () => createCommands<ChangesCommand>()

export const SidebarCommandsContext = createContext<SidebarCommands | null>(null)
export const ChangesCommandsContext = createContext<Commands<ChangesCommand> | null>(null)

function useCommand<Command extends string>(
  context: Context<Commands<Command> | null>,
  command: Command,
  handler: () => void,
  ready = true,
) {
  const commands = useContext(context)
  const run = useEventCallback(handler)
  useEffect(() => (ready ? commands?.register(command, run) : undefined), [commands, command, run, ready])
}

// ready false holds a waiting command until what the handler reads has loaded.
export const useSidebarCommand = (command: SidebarCommand, handler: () => void, ready?: boolean) =>
  useCommand(SidebarCommandsContext, command, handler, ready)

export const useChangesCommand = (command: ChangesCommand, handler: () => void, ready?: boolean) =>
  useCommand(ChangesCommandsContext, command, handler, ready)
