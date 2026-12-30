import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import SegmentedControl from './SegmentedControl'
import Tab from './Tab'
import { useSlidingMarker } from './useSlidingMarker'

const OPTIONS = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
]
const LEFT: Record<string, number> = { A: 0, B: 100 }

// Where each marker starts from, as it's laid out on the way.
let starts: string[]

beforeEach(() => {
  starts = []
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.style.transform.startsWith('translateX')) starts.push(this.style.transform)
    const label = this.parentElement?.textContent ?? ''
    return { left: LEFT[label], width: label === 'A' ? 50 : 100 } as DOMRect
  })
})

afterEach(() => vi.restoreAllMocks())

function Switch() {
  const [value, setValue] = useState('a')
  return (
    <>
      <SegmentedControl label="Letters" value={value} onChange={setValue} options={OPTIONS} />
      <button onClick={() => setValue((v) => (v === 'a' ? 'b' : 'a'))}>elsewhere</button>
    </>
  )
}

function Tabs({ active, scope }: { active: string; scope: string }) {
  const marker = useSlidingMarker<HTMLDivElement>(active, { scope })
  return (
    <div ref={marker}>
      {OPTIONS.map((o) => (
        <Tab key={o.value} active={o.value === active} onClick={() => {}}>
          {o.label}
        </Tab>
      ))}
    </div>
  )
}

describe('useSlidingMarker', () => {
  it('slides from the last option to the one picked, and is left where it belongs', async () => {
    const { container } = render(<Switch />)
    expect(starts).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'B' }))
    expect(starts).toEqual(['translateX(-100px) scaleX(0.5)'])
    expect(container.querySelector<HTMLElement>('.sliding-marker-active')!.style.transform).toBe('')
  })

  it('moves at once when an option changes without being picked', async () => {
    render(<Switch />)
    await userEvent.click(screen.getByRole('button', { name: 'elsewhere' }))
    expect(screen.getByRole('button', { name: 'B' })).toHaveAttribute('aria-pressed', 'true')
    expect(starts).toEqual([])

    await userEvent.click(screen.getByRole('button', { name: 'A' }))
    expect(starts).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'elsewhere' }))
    await userEvent.click(screen.getByRole('button', { name: 'elsewhere' }))
    expect(screen.getByRole('button', { name: 'A' })).toHaveAttribute('aria-pressed', 'true')
    expect(starts).toHaveLength(1)
  })

  it('slides between the tabs of one repository, not into another one', () => {
    const { rerender } = render(<Tabs active="a" scope="/one" />)
    rerender(<Tabs active="b" scope="/two" />)
    expect(starts).toEqual([])
    rerender(<Tabs active="a" scope="/two" />)
    expect(starts).toEqual(['translateX(100px) scaleX(2)'])
  })
})
