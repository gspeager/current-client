import { useEffect, useState } from 'react'
import { ConflictService } from '@current-client-bindings/app'
import { useAction } from '../../lib/useAction'
import { useAsyncData } from '../../lib/useAsyncData'
import {
  conflictsLeft,
  hasMarkersLeft,
  saveConflictDraft,
  setConflictDraft,
  useConflictDraft,
  type Choice,
} from './drafts'

// A conflicted file and what has been chosen for it. Nothing is written until save.
export function useConflictFile(repoPath: string, path: string | null, refreshKey: unknown) {
  const {
    data: read,
    error: readError,
    reload,
  } = useAsyncData(() => (path ? ConflictService.GetConflictFile(repoPath, path) : null), [repoPath, path], {
    refreshKey,
  })
  const draft = useConflictDraft(repoPath, path)
  const { run, error: lastError } = useAction()
  const [saved, setSaved] = useState(path)
  const saveError = saved === path ? lastError : null
  const file = draft?.file ?? read
  const choices = draft?.choices ?? {}

  const busy = !!draft?.saving || draft?.savedFrom !== undefined

  const settled = draft?.savedFrom !== undefined && draft.savedFrom !== read
  useEffect(() => {
    if (settled && path) setConflictDraft(repoPath, path, null)
  }, [settled, repoPath, path])

  const choose = (part: number, choice: Choice | null) => {
    if (!file || !path || busy) return
    const next = { ...choices }
    if (choice) next[part] = choice
    else delete next[part]
    setConflictDraft(repoPath, path, Object.keys(next).length ? { file, choices: next } : null)
  }

  const save = () => {
    setSaved(path)
    return run(async () => {
      if (!path || !draft) return
      await saveConflictDraft(repoPath, path).finally(reload)
      setConflictDraft(repoPath, path, { ...draft, savedFrom: read })
    })
  }

  return {
    file,
    choices,
    markersLeft: !!file && hasMarkersLeft({ file, choices }),
    left: file ? conflictsLeft({ file, choices }) : 0,
    total: file?.parts.filter((part) => part.conflict).length ?? 0,
    dirty: draft !== null && draft.savedFrom === undefined,
    // Something else wrote the file since the first choice was made.
    outdated:
      !!draft && !!read && !draft.saving && draft.savedFrom === undefined && read.version !== draft.file.version,
    busy,
    error: draft ? saveError : (saveError ?? readError),
    choose,
    save,
    startOver: () => path && setConflictDraft(repoPath, path, null),
  }
}

export type ConflictFile = ReturnType<typeof useConflictFile>
