import { render, screen, within } from '@testing-library/react'
import type { GraphNode } from '@current-client-bindings/app'
import type { PushPreview } from '@current-client-bindings/core/git'
import PushGraph from './PushGraph'

const commit = (sha: string, parents: string[], subject: string, otherEmail = '') => ({
  sha,
  parents,
  subject,
  authorName: 'Ada',
  authorEmail: 'ada@work.example',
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
  remoteBranch: 'feature',
  head: 'new2',
  remoteTip: 'old1',
  commitCount: 2,
  commits: [commit('new2', ['new1'], 'Second', 'ada@laptop.example'), commit('new1', ['base'], 'First')],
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
    expect(rows[0].querySelector('circle[style*="--accent-mark"]')).not.toBeNull()
    expect(within(rows[0]).getByText('ada@laptop.example')).toHaveClass('push-graph-other-email')
    expect(rows[1]).toHaveTextContent('Secret')
    expect(within(rows[2]).getByTitle('origin/feature')).toHaveStyle({ '--lane': 'var(--accent-mark)' })
    expect(rows[2]).toHaveTextContent('Replaced')
    expect(rows[2].querySelector('circle[stroke-dasharray]')?.getAttribute('style')).toContain('--accent-mark')
    expect(rows[3].querySelectorAll('path')).toHaveLength(1)
    expect(rows[3]).toHaveTextContent('Already on remote')
  })

  it('rings HEAD where nothing is sent, and notes sent commits past the list', () => {
    const back = { ...preview, head: 'base', commits: [], commitCount: 0 } as unknown as PushPreview
    const { container, rerender } = render(
      <PushGraph preview={back} graph={graph.slice(2)} secretCommits={new Set()} destination="origin/feature" />,
    )
    expect(within(container.querySelector('.push-graph-base') as HTMLElement).getByText('feature')).toBeInTheDocument()

    rerender(
      <PushGraph
        preview={{ ...preview, commitCount: 9 } as PushPreview}
        graph={graph}
        secretCommits={new Set()}
        destination="origin/feature"
      />,
    )
    const items = screen.getAllByRole('listitem')
    expect(items[2]).toHaveTextContent('7 more to send')
    expect(items[3]).toHaveClass('push-graph-drop')
  })

  it('lists the commits without lanes when the layout is missing', () => {
    const { container } = render(
      <PushGraph preview={preview} graph={[]} secretCommits={new Set()} destination="origin/feature" />,
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(container.querySelector('.commit-graph')).toBeNull()
  })
})
