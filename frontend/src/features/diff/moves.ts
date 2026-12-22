import { useEffect, useState } from 'react'
import type { FileDiff } from '@current-client-bindings/app'
import type { Block, Place, Report } from '@current-client-bindings/core/moved'
import { plural } from '../../lib/plural'
import { useAsyncData } from '../../lib/useAsyncData'
import { lineKey } from './DiffPane'

// The other end of a moved block, and where to open it.
export interface MoveEnd {
  way: 'from' | 'to'
  path: string
  origPath: string
  // The line after the change, or before it for the end a block left; the other is 0.
  line: number
  oldLine: number
}

export type OpenMove = (end: MoveEnd) => void

// Every moved line of a file by its lineKey, the first shown of each block with the
// block's other end.
export type MovedLines = ReadonlyMap<string, MoveEnd | null>

export function movedLines(blocks: Block[], path: string, diff: FileDiff): MovedLines {
  const shown = new Set(diff.hunks.flatMap((hunk) => hunk.lines.map(lineKey)))
  const moved = new Map<string, MoveEnd | null>()
  const mark = (block: Block, side: '+' | '-', end: MoveEnd) => {
    let other: MoveEnd | null = end
    for (const run of block.runs) {
      const first = side === '+' ? run.to : run.from
      for (let line = first; line < first + run.lines; line++) {
        const key = `${side}${line}`
        if (!shown.has(key)) continue
        moved.set(key, other)
        other = null
      }
    }
  }
  const end = ({ path, origPath }: Place) => ({ path, origPath })
  for (const block of blocks) {
    if (block.to.path === path) mark(block, '+', { way: 'from', ...end(block.from), line: 0, oldLine: block.from.line })
    // A list without renames has the old name as a file of its own.
    if (block.from.path === path || block.from.origPath === path) {
      mark(block, '-', { way: 'to', ...end(block.to), line: block.to.line, oldLine: 0 })
    }
  }
  return moved
}

export function movedText({ moved, changed }: { moved: number; changed: number }): string {
  return `${plural(moved, 'line')} moved${changed ? `, ${changed.toLocaleString()} changed` : ''}`
}

// What moved out of or into each file. A block that stays in its file counts once.
export function movedByFile(blocks: Block[]): Map<string, string> {
  const totals = new Map<string, { moved: number; changed: number }>()
  for (const { from, to, moved, changed } of blocks) {
    for (const path of new Set([from.path, to.path])) {
      const total = totals.get(path) ?? { moved: 0, changed: 0 }
      totals.set(path, { moved: total.moved + moved, changed: total.changed + changed })
    }
  }
  return new Map([...totals].map(([path, total]) => [path, movedText(total)]))
}

const textOf = (diff: FileDiff) => diff.hunks.map((hunk) => hunk.raw).join('\n')

interface Live {
  // Changes with the working tree, and so with what a read would find.
  version: unknown
  // The version the diff was read for.
  diffVersion: unknown
}

// The blocks a change moves, read once its diff is up. what names the change, null
// when nothing is open, and live is for one that can still change.
export function useMoves(
  diff: FileDiff | null,
  what: string | null,
  load: () => Promise<Report>,
  live?: Live,
): Block[] | null {
  const [ready, setReady] = useState<string | null>(null)
  useEffect(() => {
    if (diff) setReady(what)
  }, [diff, what])
  const version = live?.version
  const { data } = useAsyncData(
    () => (what !== null && ready === what ? load().then(({ blocks }) => ({ blocks, version })) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what names what load reads, and ready says its diff is up
    [ready, what],
    { refreshKey: version, cancelSuperseded: true },
  )
  // Lines counted before an edit would mark the wrong ones after it. A diff that
  // still reads the same keeps its marks until the next read is done.
  const [checked, setChecked] = useState<{ blocks: Block[]; text: string } | null>(null)
  if (!data || !diff) return null
  if (!live) return data.blocks
  const text = textOf(diff)
  const known = checked?.blocks === data.blocks && checked.text === text
  if (!known && data.version !== live.diffVersion) return null
  if (!known) setChecked({ blocks: data.blocks, text })
  return data.blocks
}
