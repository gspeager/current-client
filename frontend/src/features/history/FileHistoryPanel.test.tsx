import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CommitInfo, DiffService, FileDiff, HistoryService } from '@current-client-bindings/app'
import FileHistoryPanel from './FileHistoryPanel'
import { IgnoreWhitespaceContext } from '../diff/ignoreWhitespace'
import { REPO } from '../../test/factories'

describe('FileHistoryPanel', () => {
  it("lets a commit's diff fill the pane, as in Compare and Stash", async () => {
    vi.mocked(HistoryService.GetFileHistory).mockResolvedValue([
      new CommitInfo({
        sha: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
        parentShas: ['0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e'],
        subject: 'feat: run',
        authorName: 'Ada',
        date: '2026-11-01T10:00:00Z',
      }),
    ])
    const line = {
      kind: 'added',
      oldLine: 0,
      newLine: 1,
      content: 'run()',
      moved: false,
      inOurs: false,
      inTheirs: false,
    }
    vi.mocked(DiffService.GetRefDiff).mockResolvedValue(
      new FileDiff({ newPath: 'src/app.ts', hunks: [{ header: '@@ -0,0 +1 @@', raw: '', lines: [line] }] }),
    )
    const { baseElement } = render(<FileHistoryPanel repoPath={REPO} path="src/app.ts" onClose={vi.fn()} />)

    await userEvent.click(await screen.findByRole('button', { name: /feat: run/ }))

    await screen.findByText('run()')
    expect(baseElement.querySelector('.file-history-diff > .diff-view-fill')).not.toBeNull()
  })

  it('starts from Settings’ whitespace choice, which the panel can change', async () => {
    vi.mocked(HistoryService.GetFileHistory).mockResolvedValue([
      new CommitInfo({ sha: 'a1b2c3d', parentShas: ['0f9e8d7'], subject: 'feat: run', authorName: 'Ada', date: '' }),
    ])
    vi.mocked(DiffService.GetRefDiff).mockResolvedValue(new FileDiff({ newPath: 'src/app.ts' }))
    render(
      <IgnoreWhitespaceContext.Provider value>
        <FileHistoryPanel repoPath={REPO} path="src/app.ts" onClose={vi.fn()} />
      </IgnoreWhitespaceContext.Provider>,
    )

    await userEvent.click(await screen.findByRole('button', { name: /feat: run/ }))
    await vi.waitFor(() =>
      expect(DiffService.GetRefDiff).toHaveBeenCalledWith(REPO, 'src/app.ts', '0f9e8d7', 'a1b2c3d', false, true),
    )
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ignore whitespace' }))
    await vi.waitFor(() =>
      expect(DiffService.GetRefDiff).toHaveBeenLastCalledWith(REPO, 'src/app.ts', '0f9e8d7', 'a1b2c3d', false, false),
    )
  })
})
