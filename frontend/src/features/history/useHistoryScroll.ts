import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Virtualizer } from '@tanstack/react-virtual'
import type { CommitInfo } from '@current-client-bindings/app'

interface HistoryScrollOptions {
  virtualizer: Virtualizer<HTMLDivElement, Element>
  // The rows shown, after the search and Hide merges. One without a commit is a
  // working tree's.
  rows: { commit?: CommitInfo }[]
  commits: CommitInfo[]
  loading: boolean
  done: boolean
  loadMore: () => void
  loadThrough: (index: number) => void
  initialSelectedSha: string | null
}

// Loading further as the list nears its end, scrolling to the commit History
// opened on, and jumping to a row of the full history; returns the jump.
export function useHistoryScroll({
  virtualizer,
  rows,
  commits,
  loading,
  done,
  loadMore,
  loadThrough,
  initialSelectedSha,
}: HistoryScrollOptions) {
  const virtualItems = virtualizer.getVirtualItems()
  useEffect(() => {
    const last = virtualItems[virtualItems.length - 1]
    if (last && last.index >= commits.length - 20) loadMore()
  }, [virtualItems, commits.length, done, loadMore])

  // A working tree's row that comes, goes or moves above what's on screen doesn't move it.
  const before = useRef({ rows, commits })
  useLayoutEffect(() => {
    const was = before.current
    before.current = { rows, commits }
    const scroller = virtualizer.scrollElement
    const trees = (list: typeof rows) => list.filter((row) => !row.commit).length
    const sameCommits = was.commits === commits && was.rows.length - trees(was.rows) === rows.length - trees(rows)
    if (was.rows === rows || !scroller?.scrollTop || !sameCommits) return
    const rowHeight = virtualizer.options.estimateSize(0)
    const top = was.rows.slice(Math.floor(scroller.scrollTop / rowHeight)).find((row) => row.commit)?.commit
    const at = (list: typeof rows) => list.findIndex((row) => row.commit === top)
    // Another search can list as many commits, without this one.
    if (top && at(rows) >= 0) scroller.scrollTop += (at(rows) - at(was.rows)) * rowHeight
  })

  // initialLoadThrough guarantees the commit is loaded, not visible.
  const scrolledToInitial = useRef(false)
  useEffect(() => {
    if (scrolledToInitial.current || !initialSelectedSha) return
    const index = rows.findIndex((r) => r.commit?.sha === initialSelectedSha)
    if (index === -1) return
    scrolledToInitial.current = true
    virtualizer.scrollToIndex(index, { align: 'center' })
  }, [rows, initialSelectedSha, virtualizer])

  // A jump waits for its row to load. A row the search or Hide merges has
  // taken out lands on the next one still shown.
  const [jumpRow, setJumpRow] = useState<number | null>(null)
  useEffect(() => {
    if (jumpRow === null) return
    if (jumpRow >= commits.length && !done) {
      loadThrough(jumpRow)
      return
    }
    setJumpRow(null)
    const positions = new Map(commits.map((commit, index) => [commit.sha, index]))
    const shown = rows.findIndex((row) => row.commit && (positions.get(row.commit.sha) ?? 0) >= jumpRow)
    const target = shown === -1 ? rows.length - 1 : shown
    if (target >= 0) virtualizer.scrollToIndex(target, { align: 'start' })
  }, [jumpRow, commits, rows, done, loading, loadThrough, virtualizer])

  return setJumpRow
}
