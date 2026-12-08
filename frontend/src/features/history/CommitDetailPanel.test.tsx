import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ChangedFile, CommitInfo, HistoryService } from '@current-client-bindings/app'
import { Copy } from 'lucide-react'
import { Links } from '@current-client-bindings/core/hostlink'
import CommitDetailPanel from './CommitDetailPanel'
import type { CommitAction } from './useCommitActions'
import { renderWithDialogs } from '../../test/render'
import { REPO } from '../../test/factories'

const commit = new CommitInfo({
  sha: 'abc1234def5678',
  parentShas: ['0001112223334'],
  authorName: 'Ada Lovelace',
  authorEmail: 'ada@example.com',
  date: '2026-10-01T10:00:00Z',
  subject: 'feat: a change with a long description',
  body: 'A paragraph.\n\n'.repeat(80),
})

const ACTIONS: CommitAction[] = [
  'Check out',
  'Branch here',
  'Cherry-pick',
  'Revert',
  'Reset to here…',
  'Export patch…',
  'Copy SHA',
].map((label) => ({ id: label, label, icon: Copy, run: vi.fn() }))

function renderPanel() {
  vi.mocked(HistoryService.GetChangedFiles).mockResolvedValue([
    new ChangedFile({ status: 'M', path: 'src/app.ts', added: 3, removed: 1 }),
    new ChangedFile({ status: 'A', path: 'src/new.ts', added: 10 }),
  ])
  return renderWithDialogs(
    <CommitDetailPanel repoPath={REPO} commit={commit} colorError={null} onColorChange={vi.fn()} actions={ACTIONS} />,
  )
}

describe('CommitDetailPanel', () => {
  it("checks the shown commit's signature itself", async () => {
    vi.mocked(HistoryService.CommitSignature).mockResolvedValue('verified')
    renderPanel()

    expect(await screen.findByText('Verified')).toBeInTheDocument()
    expect(HistoryService.CommitSignature).toHaveBeenCalledWith(REPO, commit.sha)
  })

  it('shows no badge for an unsigned commit', async () => {
    vi.mocked(HistoryService.CommitSignature).mockResolvedValue('none')
    renderPanel()

    await act(async () => {})
    expect(HistoryService.CommitSignature).toHaveBeenCalled()
    expect(screen.queryByText('Verified')).toBeNull()
    expect(screen.queryByText('Unverified')).toBeNull()
  })

  it('shows the first two actions as buttons and the rest under More, in order', async () => {
    renderPanel()

    const footer = document.querySelector('.commit-detail-actions')!
    expect([...footer.querySelectorAll(':scope > button')].map((b) => b.textContent)).toEqual([
      'Check out',
      'Branch here',
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Branch here' }))
    expect(ACTIONS[1].run).toHaveBeenCalled()

    const more = footer.querySelector<HTMLDetailsElement>('.commit-detail-more')!
    expect(more.open).toBe(false)
    await userEvent.click(screen.getByText('More'))
    expect(more.open).toBe(true)
    const menu = more.querySelector('.commit-detail-more-menu')!
    expect([...menu.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Cherry-pick',
      'Revert',
      'Reset to here…',
      'Export patch…',
      'Copy SHA',
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Reset to here…' }))
    expect(ACTIONS[4].run).toHaveBeenCalled()
    expect(more.open).toBe(false)
  })

  it('counts the changes and names the branches the commit is on', async () => {
    vi.mocked(HistoryService.BranchesContaining).mockResolvedValue(['feature', 'main'])
    renderPanel()

    expect(await screen.findByText('2 files', { selector: '.commit-detail-section-count' })).toBeInTheDocument()
    expect((await screen.findByText('On branches')).nextElementSibling).toHaveTextContent('feature, main')
  })

  it('scrolls a long description instead of squeezing out the changed files', async () => {
    renderPanel()

    const fileList = (await screen.findByRole('button', { name: /src\/app\.ts/ })).closest('ul')!
    // With overflow set, a shrinkable flex item could be squashed to nothing.
    expect(getComputedStyle(fileList).flexShrink).toBe('0')
    expect(getComputedStyle(screen.getByText(/A paragraph\./)).flexShrink).toBe('0')
  })

  it('hands a clicked file to History and marks the one that is open', async () => {
    const onOpenFile = vi.fn()
    vi.mocked(HistoryService.GetChangedFiles).mockResolvedValue([
      new ChangedFile({ status: 'M', path: 'src/app.ts', added: 3, removed: 1 }),
      new ChangedFile({ status: 'A', path: 'src/new.ts', added: 10 }),
    ])
    renderWithDialogs(
      <CommitDetailPanel
        repoPath={REPO}
        commit={commit}
        colorError={null}
        onColorChange={vi.fn()}
        actions={ACTIONS}
        openedPath="src/new.ts"
        onOpenFile={onOpenFile}
      />,
    )

    await userEvent.click(await screen.findByRole('button', { name: /src\/app\.ts/ }))
    expect(onOpenFile).toHaveBeenCalledWith('src/app.ts')
    expect(screen.getByRole('button', { name: /src\/new\.ts/ }).closest('.changed-file')).toHaveClass(
      'changed-file-selected',
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('offers Open on host for a file the commit has, not one it deletes', async () => {
    vi.mocked(HistoryService.GetChangedFiles).mockResolvedValue([
      new ChangedFile({ status: 'M', path: 'src/app.ts', added: 3, removed: 1 }),
      new ChangedFile({ status: 'D', path: 'src/old.ts', removed: 4 }),
    ])
    renderWithDialogs(
      <CommitDetailPanel
        repoPath={REPO}
        commit={commit}
        colorError={null}
        onColorChange={vi.fn()}
        actions={ACTIONS}
        hostLinks={new Links({ blob: 'https://github.com/o/r/blob/' })}
      />,
    )

    await userEvent.pointer({
      keys: '[MouseRight]',
      target: await screen.findByRole('button', { name: /src\/app\.ts/ }),
    })
    expect(screen.getByRole('menuitem', { name: 'Open on host' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: /src\/old\.ts/ }) })
    expect(screen.queryByRole('menuitem', { name: 'Open on host' })).not.toBeInTheDocument()
  })

  it("says a merge's files are compared with its first parent", async () => {
    vi.mocked(HistoryService.GetChangedFiles).mockResolvedValue([new ChangedFile({ status: 'A', path: 'feature.ts' })])
    const merge = new CommitInfo({ ...commit, parentShas: ['aaaaaaa1111', 'bbbbbbb2222'], body: '' })
    renderWithDialogs(
      <CommitDetailPanel repoPath={REPO} commit={merge} colorError={null} onColorChange={vi.fn()} actions={ACTIONS} />,
    )

    expect(await screen.findByRole('button', { name: /feature\.ts/ })).toBeInTheDocument()
    expect(screen.getByText('Compared with the first parent, aaaaaaa.')).toBeInTheDocument()
  })
})
