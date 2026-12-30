import { System } from '@wailsio/runtime'

interface Shortcut {
  keys: string
  // Other keys that do the same, for people used to another editor's.
  also?: string[]
  label: string
}

// Every app-wide shortcut, so the sheet, tooltips and keycaps agree.
export const SHORTCUT_GROUPS: { name: string; shortcuts: Shortcut[] }[] = [
  {
    name: 'Go to',
    shortcuts: [
      { keys: 'mod+K', also: ['mod+P', 'mod+shift+P'], label: 'Go to anything' },
      { keys: 'mod+shift+F', label: 'Search in files' },
      { keys: 'mod+1…8', label: 'Switch view' },
      { keys: 'F6', label: 'Next pane' },
      { keys: 'mod+B', label: 'Collapse sidebar' },
      { keys: 'mod+shift+J', label: 'Filter branches' },
      { keys: 'ctrl+`', label: 'Terminal panel' },
      { keys: '?', label: 'Keyboard shortcuts' },
    ],
  },
  {
    name: 'Sync',
    shortcuts: [
      { keys: 'mod+shift+T', label: 'Fetch' },
      { keys: 'mod+shift+L', label: 'Pull' },
      { keys: 'mod+shift+K', label: 'Push' },
      { keys: 'mod+shift+Z', label: 'Undo last operation' },
    ],
  },
  {
    name: 'Code map',
    shortcuts: [
      { keys: '← ↑ ↓ →', label: 'Next file that way' },
      { keys: 'PageUp PageDown', label: 'Previous or next file' },
      { keys: 'Enter', label: 'Open the file' },
      { keys: 'shift+Enter', label: 'Open its folder' },
      { keys: 'Backspace', label: 'Back out of the folder' },
    ],
  },
  {
    name: 'Lists',
    shortcuts: [
      { keys: '↑ ↓', label: 'Move between rows, and the sidebar’s sections' },
      { keys: 'Home End', label: 'First or last row' },
      { keys: 'shift+↑ ↓', label: 'Select several commits, in History' },
      { keys: '← →', label: 'Controls in a row' },
      { keys: 'shift+F10', label: 'Open a row’s menu' },
    ],
  },
  {
    name: 'Commit',
    shortcuts: [
      { keys: 'mod+shift+B', label: 'New branch' },
      { keys: 'mod+shift+S', label: 'Stash changes' },
      { keys: 'mod+G', label: 'Write the commit message' },
      { keys: 'mod+Enter', label: 'Commit staged files' },
      { keys: 'mod+shift+Enter', label: 'Commit and push' },
      { keys: 'mod+shift+M', label: 'Amend last commit' },
      { keys: 'mod+shift+A', label: 'Stage all' },
      { keys: 'mod+shift+U', label: 'Unstage all' },
      { keys: 'mod+shift+E', label: 'Open the file in the editor' },
      { keys: 'Space', label: 'Stage or unstage the selected file' },
      { keys: 'F7', also: ['alt+↓'], label: 'Next hunk or conflict' },
      { keys: 'shift+F7', also: ['alt+↑'], label: 'Previous hunk or conflict' },
      { keys: 'Click a line number', label: 'Select lines to stage, in the diff' },
      { keys: 'S', label: 'Stage the hunk or the selected lines' },
      { keys: 'U', label: 'Unstage the hunk or the selected lines' },
      { keys: 'D', label: 'Discard the hunk or the selected lines' },
    ],
  },
  {
    name: 'Conflicts',
    shortcuts: [
      { keys: 'A', label: 'Accept the suggestion' },
      { keys: '1', label: 'Use the current branch’s side' },
      { keys: '2', label: 'Use the incoming side' },
      { keys: '3', label: 'Use both sides' },
      { keys: '4', label: 'Use both, incoming first' },
    ],
  },
]

const MAC_KEYS: Record<string, string> = { mod: '⌘', shift: '⇧', ctrl: '⌃', alt: '⌥', Enter: '↩' }
const OTHER_KEYS: Record<string, string> = { mod: 'Ctrl', shift: 'Shift', ctrl: 'Ctrl', alt: 'Alt', Enter: 'Enter' }

export function shortcutLabel(keys: string): string {
  const mac = System.IsMac()
  const names = mac ? MAC_KEYS : OTHER_KEYS
  return keys
    .split('+')
    .map((part) => names[part] ?? part)
    .join(mac ? '' : ' ')
}

export function ariaShortcut(keys: string): string {
  return keys.replace('mod', System.IsMac() ? 'Meta' : 'Control')
}

export function withShortcut(text: string, keys: string): string {
  return `${text} (${shortcutLabel(keys)})`
}

export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el?.matches?.('input, textarea, select, [contenteditable], .xterm-helper-textarea')
}

// Ctrl+B, Ctrl+K and Ctrl+P move the cursor or delete in a Mac text field, so
// only Command takes those keys there.
export function commandOnMac(e: { metaKey: boolean }): boolean {
  return !System.IsMac() || e.metaKey
}

// Whether a key event is one of the keys strings above, such as "mod+shift+K"
// or "alt+ArrowDown": the same modifiers, no others. mod is Command or Ctrl.
export function matchesShortcut(
  e: KeyboardEvent | { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean },
  keys: string,
): boolean {
  const parts = keys.split('+')
  const key = parts.pop() ?? ''
  const mods = new Set(parts)
  const mod = mods.has('mod') ? e.metaKey || e.ctrlKey : !e.metaKey && (mods.has('ctrl') ? e.ctrlKey : !e.ctrlKey)
  return (
    mod && e.shiftKey === mods.has('shift') && e.altKey === mods.has('alt') && e.key.toLowerCase() === key.toLowerCase()
  )
}
