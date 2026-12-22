import clsx from 'clsx'
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import type { FileVersionInfo, TagInfo } from '@current-client-bindings/app'
import { HoverCardPanel } from '../../components/chrome/HoverCard'
import { cardPlace } from '../../lib/cardPlace'
import { useCurrentClientRoot } from '../../lib/currentClientRoot'
import { canvasPainter } from '../../lib/picture'
import { shortSha } from '../../lib/text'
import { useCanvas, useElementSize } from '../../lib/useCanvas'
import {
  bubbleAt,
  drawFileTimeline,
  layoutFileTimeline,
  lineWords,
  readFileTimelineColors,
  renameWords,
} from './fileTimelineLayout'
import './FileTimeline.scss'

const day = (date: string) =>
  new Date(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

const describe = (version: FileVersionInfo) =>
  [
    version.subject,
    shortSha(version.sha),
    `by ${version.authorName}`,
    day(version.date),
    lineWords(version),
    renameWords(version),
  ]
    .filter(Boolean)
    .join(', ')

interface FileTimelineProps {
  // The newest first.
  versions: FileVersionInfo[]
  tags: TagInfo[]
  selected: number
  onSelect: (index: number) => void
}

// A file can have thousands of versions, so they're drawn on a canvas, with one
// element over it for the version that's selected.
function FileTimeline({ versions, tags, selected, onSelect }: FileTimelineProps) {
  const box = useRef<HTMLDivElement>(null)
  const { width } = useElementSize(box)
  const { element: root } = useCurrentClientRoot()
  const [pointed, setPointed] = useState<number | null>(null)
  const layout = useMemo(() => layoutFileTimeline(versions, tags, width), [versions, tags, width])
  const canvas = useCanvas(layout, (context, shape, el) =>
    drawFileTimeline(canvasPainter(context), shape, readFileTimelineColors(el)),
  )
  const bubbleOf = (index: number | null) => layout.bubbles.find((bubble) => bubble.index === index)

  const place = layout.order.indexOf(selected)

  const at = (e: MouseEvent) => {
    const bounds = e.currentTarget.getBoundingClientRect()
    return bubbleAt(layout, e.clientX - bounds.left, e.clientY - bounds.top)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const last = versions.length - 1
    const next = { ArrowLeft: place - 1, ArrowRight: place + 1, Home: 0, End: last }[e.key]
    if (next === undefined) return
    e.preventDefault()
    onSelect(layout.order[Math.max(0, Math.min(last, next))])
  }

  const ring = bubbleOf(selected)
  const over = pointed === null ? undefined : bubbleOf(pointed)
  const version = pointed === null ? undefined : versions[pointed]
  return (
    <div
      ref={box}
      className={clsx('file-timeline', over && 'file-timeline-pointing')}
      style={{ height: layout.height }}
      role="listbox"
      aria-label="Timeline"
      aria-orientation="horizontal"
      aria-activedescendant={ring && 'file-timeline-selected'}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onMouseMove={(e) => setPointed(at(e))}
      onMouseLeave={() => setPointed(null)}
      onClick={(e) => {
        const index = at(e)
        if (index !== null) onSelect(index)
      }}
    >
      <canvas
        ref={canvas}
        className="file-timeline-canvas"
        style={{ width: layout.width, height: layout.height }}
        aria-hidden="true"
      />
      {ring && (
        <div
          id="file-timeline-selected"
          className="file-timeline-selected"
          role="option"
          aria-selected="true"
          aria-label={describe(versions[selected])}
          aria-posinset={place + 1}
          aria-setsize={versions.length}
          style={{
            left: ring.x - ring.radius - 2,
            top: ring.y - ring.radius - 2,
            width: 2 * ring.radius + 4,
            height: 2 * ring.radius + 4,
          }}
        />
      )}
      <div className="file-timeline-axis" aria-hidden="true">
        {layout.ticks.map(({ x, label }) => (
          <span key={x} style={{ left: x }}>
            {label}
          </span>
        ))}
      </div>
      {over && version && box.current && (
        <HoverCardPanel {...cardPlace(box.current, over)} root={root}>
          <p className="hover-card-title">{version.subject}</p>
          <p className="hover-card-line hover-card-data">
            {shortSha(version.sha)} · {day(version.date)}
          </p>
          <p className="hover-card-line">{version.authorName}</p>
          <p className="hover-card-line">{lineWords(version)}</p>
          {version.oldPath && (
            <p className="hover-card-line">
              {version.copied ? 'Copied from' : 'Was'} <span className="hover-card-data">{version.oldPath}</span>
            </p>
          )}
        </HoverCardPanel>
      )}
    </div>
  )
}

export default FileTimeline
