import { render, screen, within } from '@testing-library/react'
import type { GraphNode } from '@current-client-bindings/app'
import type { PushPreview } from '@current-client-bindings/core/git'
import PushGraph from './PushGraph'

const commit = (sha: string, parents: string[], subject: string, otherEmail = false) => ({
  sha,
  parents,
  subject,
  authorName: 'Ada',
  authorEmail: otherEmail ? 'ada@home.example' : 'ada@work.example',
  otherEmail,
})

const node = (sha: string, lane: number, over: Partial<GraphNode> = {}): GraphNode => ({
  sha,
  lane,
  hasChild: false,
  parentLanes: [lane],
  convergingLanes: [],
  passThrough: [],
  ...over,
})

// A force-push after a rebase: two commits go, one leaves, both meet at the base.
const preview = {
  branch: 'feature',
  remoteTip: 'old1',
  commits: [commit('new2', ['new1'], 'Second', true), commit('new1', ['base'], 'First')],
  dropped: [{ commit: commit('old1', ['base'], 'Old first'), replaced: true, others: false }],
  base: [commit('base', ['root'], 'Shared')],
} as unknown as PushPreview

const graph = [
  node('new2', 0),
  node('new1', 0, { hasChild: true }),
  node('old1', 1, { passThrough: [0] }),
  node('base', 0, { hasChild: true, parentLanes: [], convergingLanes: [1] }),
]

describe('PushGraph', () => {
  it('draws what goes in the branch lane, what leaves outlined beside it, and where they meet', () => {
    const { container } = render(
      <PushGraph preview={preview} graph={graph} secretCommits={new Set(['new1'])} destination="origin/feature" />,
    )
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((r) => r.className.split(' ')[1])).toEqual([
      'push-graph-send',
      'push-graph-send',
      'push-graph-drop',
      'push-graph-base',
    ])
    expect(container.querySelectorAll('.commit-graph')).toHaveLength(4)
    expect(within(rows[0]).getByText('feature')).toBeInTheDocument()
    expect(rows[0].querySelector('circle[style*="--primary"]')).not.toBeNull()
    expect(within(rows[0]).getByText('ada@home.example')).toHaveClass('push-graph-other-email')
    expect(rows[1]).toHaveTextContent('Secret')
    expect(within(rows[2]).getByText('origin/feature')).toBeInTheDocument()
    expect(rows[2]).toHaveTextContent('Replaced')
    expect(rows[2].querySelector('circle[stroke-dasharray]')).not.toBeNull()
    expect(rows[3].querySelectorAll('path')).toHaveLength(1)
  })

  it('lists the commits without lanes when the layout is missing', () => {
    const { container } = render(
      <PushGraph preview={preview} graph={[]} secretCommits={new Set()} destination="origin/feature" />,
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(container.querySelector('.commit-graph')).toBeNull()
  })
})
