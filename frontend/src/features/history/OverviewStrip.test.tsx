import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { giveElementsLayout } from '../../test/bindings'
import OverviewStrip from './OverviewStrip'

const iso = (date: string) => new Date(`${date}T00:00:00`).toISOString()

const days = [
  { date: iso('2026-01-01'), commits: 2, firstRow: 8 },
  { date: iso('2026-01-11'), commits: 5, firstRow: 3 },
  { date: iso('2026-01-20'), commits: 1, firstRow: 0 },
]

beforeEach(() => {
  giveElementsLayout(1000)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0 } as DOMRect)
})

const strip = () => screen.getByRole('slider', { name: 'Commit activity' })

describe('OverviewStrip', () => {
  it('jumps to the newest commit on the nearest day with commits', () => {
    const onJump = vi.fn()
    render(<OverviewStrip days={days} markers={[]} visible={null} onJump={onJump} />)

    fireEvent.click(strip(), { clientX: 10 })
    expect(onJump).toHaveBeenLastCalledWith(8)

    // Between the first two days, nearer the second.
    fireEvent.click(strip(), { clientX: 420 })
    expect(onJump).toHaveBeenLastCalledWith(3)

    fireEvent.click(strip(), { clientX: 999 })
    expect(onJump).toHaveBeenLastCalledWith(0)
  })

  it('colors each kind of marker, with HEAD alone in the accent', () => {
    const markers = [
      { kind: 'head', name: 'HEAD', date: iso('2026-01-20') },
      { kind: 'branch', name: 'main', date: iso('2026-01-20') },
      { kind: 'tag', name: 'v1', date: iso('2026-01-11') },
      { kind: 'stash', name: 'stash', date: iso('2026-01-05') },
      { kind: 'match', name: 'found', date: iso('2026-01-11') },
      { kind: 'tag', name: 'older', date: iso('2020-01-01') },
    ]
    const { container } = render(<OverviewStrip days={days} markers={markers} visible={null} onJump={vi.fn()} />)
    const fills = (kind: string) =>
      [...container.querySelectorAll(`[data-marker="${kind}"]`)].map((tick) => tick.getAttribute('fill'))

    expect(fills('head')).toEqual(['var(--accent-mark)'])
    expect(fills('branch')[0]).not.toContain('--accent-mark')
    expect(fills('stash')).toEqual(['var(--warning)'])
    expect(fills('match')).toEqual(['var(--warning)'])
    // A marker outside the listed range isn't drawn.
    expect(fills('tag')).toEqual(['var(--person-5)'])
  })

  it('moves by day from the keyboard and goes there on Enter', async () => {
    const onJump = vi.fn()
    render(<OverviewStrip days={days} markers={[]} visible={null} onJump={onJump} />)
    await userEvent.tab()
    await userEvent.keyboard('{ArrowLeft}')
    expect(strip()).toHaveAttribute('aria-valuetext', expect.stringContaining('5 commits'))
    expect(onJump).not.toHaveBeenCalled()
    await userEvent.keyboard('{Home}{Enter}')
    expect(onJump).toHaveBeenCalledWith(8)
  })

  it('draws a line that peaks on the busiest day and falls to the bottom between days', () => {
    render(<OverviewStrip days={days} markers={[]} visible={null} onJump={vi.fn()} />)
    const path = screen.getByTestId('overview-line').getAttribute('d')!
    const points = [...path.matchAll(/([\d.]+) ([\d.]+)(?= C| L|$)/g)].map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
    }))
    // Twenty days over 1000px: 50px each.
    const near = (day: number) => points.find((p) => Math.abs(p.x - (day * 50 - 25)) < 3)?.y

    expect(near(11)).toBe(16)
    expect(near(5)).toBe(49)
    expect(near(1)).toBeGreaterThan(16)
    expect(near(1)).toBeLessThan(49)
  })

  it('names the refs under the pointer', () => {
    const markers = [{ kind: 'tag', name: 'v1', date: iso('2026-01-11') }]
    const { container } = render(<OverviewStrip days={days} markers={markers} visible={null} onJump={vi.fn()} />)
    const tick = Number(container.querySelector('[data-marker="tag"]')?.getAttribute('x'))
    fireEvent.mouseMove(strip(), { clientX: tick })
    expect(screen.getByText(/v1/)).toBeInTheDocument()
    fireEvent.mouseMove(strip(), { clientX: tick + 100 })
    expect(screen.queryByText(/v1/)).not.toBeInTheDocument()
  })

  it('keeps refs in short rows under the line, and HEAD and matches full height', () => {
    const markers = [
      { kind: 'head', name: 'HEAD', date: iso('2026-01-20') },
      { kind: 'match', name: 'found', date: iso('2026-01-11') },
      { kind: 'branch', name: 'main', date: iso('2026-01-20') },
      { kind: 'tag', name: 'v1', date: iso('2026-01-11') },
      { kind: 'stash', name: 'stash', date: iso('2026-01-05') },
    ]
    const { container } = render(<OverviewStrip days={days} markers={markers} visible={null} onJump={vi.fn()} />)
    const box = (kind: string) => {
      const tick = container.querySelector(`[data-marker="${kind}"]`)
      return { y: Number(tick?.getAttribute('y')), height: Number(tick?.getAttribute('height')) }
    }

    expect(box('head')).toEqual({ y: 16, height: 48 })
    expect(box('match')).toEqual({ y: 16, height: 48 })
    expect(box('branch')).toEqual({ y: 52, height: 4 })
    expect(box('tag')).toEqual({ y: 58, height: 4 })
    expect(box('stash')).toEqual({ y: 58, height: 4 })
  })

  it('draws markers over the range band, so it never hides them', () => {
    const at = Date.parse(iso('2026-01-11'))
    const { container } = render(
      <OverviewStrip
        days={days}
        markers={[{ kind: 'match', name: 'found', date: iso('2026-01-11') }]}
        visible={{ newest: at, oldest: at }}
        onJump={vi.fn()}
      />,
    )
    const band = screen.getByTestId('overview-window')
    const match = container.querySelector('[data-marker="match"]')!
    expect(band.compareDocumentPosition(match) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(Number(band.getAttribute('width'))).toBe(4)
  })

  it('draws one tick per pixel and color, however many refs share it', () => {
    const markers = Array.from({ length: 500 }, (_, i) => ({ kind: 'tag', name: `v${i}`, date: iso('2026-01-11') }))
    const { container } = render(<OverviewStrip days={days} markers={markers} visible={null} onJump={vi.fn()} />)
    expect(container.querySelectorAll('[data-marker="tag"]')).toHaveLength(1)
  })

  it('shows where the rows on screen fall, and follows them', () => {
    const at = (date: string) => Date.parse(iso(date))
    const { rerender } = render(
      <OverviewStrip
        days={days}
        markers={[]}
        visible={{ newest: at('2026-01-20'), oldest: at('2026-01-19') }}
        onJump={vi.fn()}
      />,
    )
    const left = () => Number(screen.getByTestId('overview-window').getAttribute('x'))
    const recent = left()

    rerender(
      <OverviewStrip
        days={days}
        markers={[]}
        visible={{ newest: at('2026-01-05'), oldest: at('2026-01-02') }}
        onJump={vi.fn()}
      />,
    )
    expect(left()).toBeLessThan(recent)
  })
})
