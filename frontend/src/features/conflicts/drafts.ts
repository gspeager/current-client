import { useSyncExternalStore } from 'react'
import { ConflictService, type ConflictFileInfo, type ConflictPartInfo } from '@current-client-bindings/app'

export type Take = 'ours' | 'theirs' | 'ours-theirs' | 'theirs-ours' | 'text'

export interface Choice {
  take: Take
  // What was typed. It stays when a side is taken instead, to go back to.
  text: string
}

// What was chosen and typed for a file, with the file it was for. It lives outside
// the view, which starts over whenever a ref moves.
export interface ConflictDraft {
  file: ConflictFileInfo
  choices: Record<number, Choice>
  // Being written to the file, or written and to be read again with the next status, so
  // it can't be changed.
  saving?: 'writing' | 'written'
  // Set once it's in the file, to what was read before, until the file is read again.
  savedFrom?: ConflictFileInfo | null
}

const drafts = new Map<string, ConflictDraft>()
const listeners = new Set<() => void>()
const keyOf = (repoPath: string, path: string) => `${repoPath}\0${path}`

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const conflictDraft = (repoPath: string, path: string) => drafts.get(keyOf(repoPath, path)) ?? null

// What was chosen and isn't in the file yet.
export const unsavedDraft = (repoPath: string, path: string) => {
  const draft = conflictDraft(repoPath, path)
  return draft?.savedFrom === undefined && draft?.saving !== 'written' ? draft : null
}

export function setConflictDraft(repoPath: string, path: string, draft: ConflictDraft | null) {
  if (draft) drafts.set(keyOf(repoPath, path), draft)
  else drafts.delete(keyOf(repoPath, path))
  listeners.forEach((listener) => listener())
}

export const useConflictDraft = (repoPath: string, path: string | null) =>
  useSyncExternalStore(subscribe, () => (path === null ? null : conflictDraft(repoPath, path)))

// Drops what was for files that are no longer in conflict, and what's written.
export function keepConflictDrafts(repoPath: string, conflicted: string[]) {
  for (const [key, { saving }] of drafts) {
    const [repo, path] = key.split('\0')
    if (repo === repoPath && (saving === 'written' || !conflicted.includes(path))) setConflictDraft(repo, path, null)
  }
}

const saves = new Map<string, Promise<void>>()

// The draft stays, not to be changed, until the caller drops it. A second save waits for
// the first.
export function saveConflictDraft(repoPath: string, path: string): Promise<void> {
  const key = keyOf(repoPath, path)
  const save = saves.get(key) ?? writeDraft(repoPath, path).finally(() => saves.delete(key))
  saves.set(key, save)
  return save
}

async function writeDraft(repoPath: string, path: string) {
  const draft = conflictDraft(repoPath, path)
  if (!draft) return
  const choices = Object.entries(draft.choices).map(([part, { take, text }]) => ({
    part: Number(part),
    take,
    text,
  }))
  setConflictDraft(repoPath, path, { ...draft, saving: 'writing' })
  try {
    await ConflictService.SaveConflictFile(repoPath, path, draft.file.version, choices)
  } catch (err) {
    if (conflictDraft(repoPath, path)) setConflictDraft(repoPath, path, draft)
    throw err
  }
}

export const conflictsLeft = ({ file, choices }: Pick<ConflictDraft, 'file' | 'choices'>) =>
  file.parts.filter((part, i) => part.conflict && !choices[i]).length

// Lines that look like conflict markers and came from neither side, such as those of a
// conflict that was changed by hand.
export const hasMarkersLeft = ({ file, choices }: Pick<ConflictDraft, 'file' | 'choices'>) =>
  file.parts.some(
    (part, i) =>
      part.markers.length > 0 &&
      resultOf(part, choices[i])
        ?.split('\n')
        .some((line) => part.markers.includes(line)),
  )

const joined = (first: string, second: string) =>
  first && second && !first.endsWith('\n') ? `${first}\n${second}` : first + second

// What the file gets for a part, or null for a conflict still to be settled.
export function resultOf(part: ConflictPartInfo, choice?: Choice): string | null {
  switch (choice?.take) {
    case undefined:
      return part.conflict ? null : part.text
    case 'ours':
      return part.ours
    case 'theirs':
      return part.theirs
    case 'ours-theirs':
      return joined(part.ours, part.theirs)
    case 'theirs-ours':
      return joined(part.theirs, part.ours)
    case 'text':
      return choice.text
  }
}
