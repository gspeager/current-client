import { plural } from '../../lib/plural'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import type { OverviewDayInfo, OverviewMarkerInfo } from '@current-client-bindings/app'
import { useLaneColors } from '../../lib/laneColor'
import './OverviewStrip.scss'

const HEIGHT = 64
// The dates have the row above it.
const PLOT_TOP = 16
const PLOT_BOTTOM = 49
const MIN_POINT_SPACING = 12
const PAGE_DAYS = 10
// Where a ref's short tick sits. Any other marker is a full-height line.
const MARKER_ROW_TOP: Record<string, number> = { branch: 52, tag: 58, stash: 58 }
const MARKER_ROW_TICK = { width: 3, height: 4 }
const MIN_WINDOW_WIDTH = 4

interface OverviewStripProps {
  days: OverviewDayInfo[]
  markers: OverviewMarkerInfo[]
  // The dates of the rows on screen.
  visible: { newest: number; oldest: number } | null
  onJump: (row: number) => void
}

const DAY_MS = 24 * 60 * 60 * 1000

const dayText = (day: OverviewDayInfo) =>
  new Date(Date.parse(day.date)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

// Busy days would flatten the rest on a linear scale.
function activityLine(days: OverviewDayInfo[], x: (ms: number) => number, width: number, spacing: number): string {
  const counts = new Array<number>(Math.max(1, Math.ceil(width / spacing))).fill(0)
  for (const day of days) {
    const index = Math.floor(x(Date.parse(day.date) + DAY_MS / 2) / spacing)
    counts[Math.min(counts.length - 1, Math.max(0, index))] += day.commits
  }
  const peak = Math.sqrt(Math.max(...counts, 1))
  const y = (count: number) => (PLOT_BOTTOM - (Math.sqrt(count) / peak) * (PLOT_BOTTOM - PLOT_TOP)).toFixed(1)
  const points = counts.map((count, i) => ({ x: (i + 0.5) * spacing, y: y(count) }))
  const curves = points.slice(1).map((point, i) => {
    const middle = (points[i].x + point.x) / 2
    return `C${middle} ${points[i].y} ${middle} ${point.y} ${point.x} ${point.y}`
  })
  return `M0 ${points[0].y} L${points[0].x} ${points[0].y} ${curves.join(' ')} L${width} ${points[points.length - 1].y}`
}

function OverviewStrip({ days, markers, visible, onJump }: OverviewStripProps) {
  const { branchColor } = useLaneColors()
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<{ x: number; text: string } | null>(null)

  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => setWidth(element.offsetWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const { start, end } = useMemo(
    () => ({ start: Date.parse(days[0].date), end: Date.parse(days[days.length - 1].date) + DAY_MS }),
    [days],
  )
  const x = useCallback((ms: number) => ((ms - start) / (end - start)) * width, [start, end, width])
  const spacing = Math.max(MIN_POINT_SPACING, (DAY_MS / (end - start)) * width)
  const line = useMemo(() => (width > 0 ? activityLine(days, x, width, spacing) : ''), [days, x, width, spacing])

  const color = useCallback(
    (marker: OverviewMarkerInfo): string => {
      switch (marker.kind) {
        case 'head':
          return 'var(--accent-mark)'
        case 'branch':
          return branchColor(marker.name, false)
        case 'tag':
          return 'var(--person-5)'
        default:
          return 'var(--warning)'
      }
    },
    [branchColor],
  )

  const dayAt = (clientX: number, left: number) => {
    const at = start + ((clientX - left) / (width || 1)) * (end - start)
    let nearest = days[0]
    for (const day of days) {
      const middle = (ms: number) => Math.abs(ms + DAY_MS / 2 - at)
      if (middle(Date.parse(day.date)) < middle(Date.parse(nearest.date))) nearest = day
    }
    return nearest
  }

  // The keyboard's day, until focus leaves; otherwise the newest on screen.
  const [cursor, setCursor] = useState<number | null>(null)
  const dayLabel = (day: OverviewDayInfo) => `${dayText(day)}: ${plural(day.commits, 'commit')}`
  const onScreen = visible ? days.filter((day) => Date.parse(day.date) <= visible.newest).length - 1 : days.length - 1
  const current = Math.min(cursor ?? Math.max(0, onScreen), days.length - 1)
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') return onJump(days[current].firstRow)
    const next = {
      ArrowLeft: current - 1,
      ArrowDown: current - 1,
      ArrowRight: current + 1,
      ArrowUp: current + 1,
      PageDown: current - PAGE_DAYS,
      PageUp: current + PAGE_DAYS,
      Home: 0,
      End: days.length - 1,
    }[e.key]
    if (next === undefined) return
    e.preventDefault()
    const at = Math.min(days.length - 1, Math.max(0, next))
    setCursor(at)
    setHover({ x: x(Date.parse(days[at].date)), text: `${dayLabel(days[at])}. Enter to go there` })
  }

  const jump = (e: MouseEvent<HTMLDivElement>) => {
    onJump(dayAt(e.clientX, e.currentTarget.getBoundingClientRect().left).firstRow)
  }

  // Rows are in graph order, which dates needn't follow.
  const windowLeft = visible ? x(Math.max(Math.min(visible.oldest, visible.newest), start)) : 0
  const windowRight = visible ? x(Math.min(Math.max(visible.oldest, visible.newest), end)) : 0
  const windowWidth = Math.max(MIN_WINDOW_WIDTH, windowRight - windowLeft)

  // One tick per pixel and color, however many refs share it. Last wins, so HEAD,
  // listed first, is drawn again on top.
  const ticks = useMemo(() => {
    const byPixel = new Map<string, OverviewMarkerInfo>()
    for (const marker of markers) {
      const ms = Date.parse(marker.date)
      if (ms >= start && ms <= end) byPixel.set(`${Math.round(x(ms))}-${color(marker)}`, marker)
    }
    return [...byPixel.values()].sort((a, b) => Number(a.kind === 'head') - Number(b.kind === 'head'))
  }, [markers, x, color, start, end])

  return (
    <div
      ref={box}
      className="overview-strip"
      role="slider"
      tabIndex={0}
      aria-label="Commit activity"
      aria-valuemin={0}
      aria-valuemax={days.length - 1}
      aria-valuenow={current}
      aria-valuetext={dayLabel(days[current])}
      onClick={jump}
      onKeyDown={onKeyDown}
      onBlur={() => {
        setCursor(null)
        setHover(null)
      }}
      onMouseLeave={() => setHover(null)}
      onMouseMove={(e) => {
        const left = e.currentTarget.getBoundingClientRect().left
        const at = e.clientX - left
        const names = ticks.filter((t) => Math.abs(x(Date.parse(t.date)) + 1.5 - at) <= 3).map((t) => t.name)
        const day = [dayLabel(dayAt(e.clientX, left)), ...names.slice(0, 3)].join(' · ')
        setHover({ x: at, text: `${day}. Click to go there` })
      }}
    >
      <svg width={width} height={HEIGHT} aria-hidden="true">
        {visible && (
          <rect
            className="overview-strip-window"
            data-testid="overview-window"
            x={Math.min(windowLeft, width - windowWidth)}
            y={PLOT_TOP}
            width={windowWidth}
            height={HEIGHT - PLOT_TOP}
          />
        )}
        <path className="overview-strip-line" data-testid="overview-line" d={line} />
        {ticks.map((marker, index) => {
          const rowTop = MARKER_ROW_TOP[marker.kind]
          return (
            <rect
              key={`${marker.kind}-${marker.name}-${index}`}
              data-marker={marker.kind}
              x={x(Date.parse(marker.date))}
              y={rowTop ?? PLOT_TOP}
              width={rowTop === undefined ? 1 : MARKER_ROW_TICK.width}
              height={rowTop === undefined ? HEIGHT - PLOT_TOP : MARKER_ROW_TICK.height}
              fill={color(marker)}
            />
          )
        })}
      </svg>
      <span className="overview-strip-date">Commit activity from {dayText(days[0])}</span>
      <span className="overview-strip-date overview-strip-date-end">{dayText(days[days.length - 1])}</span>
      {hover && (
        <span className="overview-strip-tip" style={{ left: Math.min(hover.x, width - 220) }}>
          {hover.text}
        </span>
      )}
    </div>
  )
}

export default OverviewStrip
