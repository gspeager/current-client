import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Events } from '@wailsio/runtime'
import { RepositoryService, type OpenRequestInfo } from '@current-client-bindings/app'
import { DialogProvider } from '../../components/chrome/DialogProvider'
import { useOpenRequests } from './useOpenRequests'
import { renderWithDialogs } from '../../test/render'

vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Events: { On: vi.fn(() => () => {}) },
}))

const onOpened = vi.fn()

function Harness({ repo }: { repo: Parameters<typeof useOpenRequests>[0] }) {
  useOpenRequests(repo, onOpened)
  return null
}

function renderWith(restored = true) {
  const repo = { restored, openFromOutside: vi.fn().mockResolvedValue(undefined) }
  const view = renderWithDialogs(<Harness repo={repo} />)
  return { repo, ...view }
}

const take = () => vi.mocked(RepositoryService.TakeOpenRequests)

describe('useOpenRequests', () => {
  it('waits for tabs to be restored, then opens a path straight away', async () => {
    take().mockResolvedValue([
      { path: '/repos/a', confirm: false, problem: '', view: '', target: '' } as OpenRequestInfo,
    ])
    const repo = { restored: false, openFromOutside: vi.fn().mockResolvedValue(undefined) }
    const { rerender } = renderWithDialogs(<Harness repo={repo} />)
    expect(take()).not.toHaveBeenCalled()

    const ready = { ...repo, restored: true }
    rerender(
      <DialogProvider>
        <Harness repo={ready} />
      </DialogProvider>,
    )
    await vi.waitFor(() => expect(ready.openFromOutside).toHaveBeenCalledWith('/repos/a'))
  })

  it('hands on where a command goes once its repository is open, by the path it opened as', async () => {
    const request = {
      path: '/repos/a',
      confirm: false,
      problem: '',
      view: 'blame',
      target: 'src/a.ts',
    } as OpenRequestInfo
    take().mockResolvedValue([request])
    const { repo } = renderWith()
    repo.openFromOutside.mockResolvedValue('/real/a')
    await vi.waitFor(() => expect(onOpened).toHaveBeenCalledExactlyOnceWith({ ...request, path: '/real/a' }))
  })

  it('shows the full path and asks before opening what a link names', async () => {
    const user = userEvent.setup()
    take().mockResolvedValue([
      { path: '/downloads/evil', confirm: true, problem: '', view: '', target: '' } as OpenRequestInfo,
    ])
    const { repo } = renderWith()

    const dialog = await screen.findByRole('alertdialog', { name: 'Open repository from a link' })
    expect(within(dialog).getByText(/\/downloads\/evil/)).toBeInTheDocument()
    expect(repo.openFromOutside).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: 'Open' }))
    await vi.waitFor(() => expect(repo.openFromOutside).toHaveBeenCalledWith('/downloads/evil'))
  })

  it('opens nothing when the question is declined', async () => {
    const user = userEvent.setup()
    take().mockResolvedValue([
      { path: '/downloads/evil', confirm: true, problem: '', view: '', target: '' } as OpenRequestInfo,
    ])
    const { repo } = renderWith()

    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await act(async () => {})
    expect(repo.openFromOutside).not.toHaveBeenCalled()
  })

  it('says why a link is no use, with a repository open', async () => {
    take().mockResolvedValue([
      {
        path: '',
        confirm: false,
        problem: "This link isn't one Current Client can open.",
        view: '',
        target: '',
      } as OpenRequestInfo,
    ])
    const { repo } = renderWith()
    const dialog = await screen.findByRole('alertdialog', { name: 'Could not open' })
    expect(within(dialog).getByText("This link isn't one Current Client can open.")).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(repo.openFromOutside).not.toHaveBeenCalled()
  })

  it('opens a second command after a slow first one', async () => {
    const asked = (path: string) => ({ path, confirm: false, problem: '', view: '', target: '' }) as OpenRequestInfo
    take()
      .mockResolvedValueOnce([asked('/repos/slow')])
      .mockResolvedValueOnce([asked('/repos/second')])
    const { repo } = renderWith()
    let finish = () => {}
    repo.openFromOutside.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
    const paths = () => repo.openFromOutside.mock.calls.map(([path]) => path)
    await vi.waitFor(() => expect(paths()).toEqual(['/repos/slow']))
    act(() => vi.mocked(Events.On).mock.lastCall![1]({} as never))
    await act(async () => {})
    expect(paths()).toEqual(['/repos/slow'])
    finish()
    await vi.waitFor(() => expect(paths()).toEqual(['/repos/slow', '/repos/second']))
  })

  it('says when a path is not a repository', async () => {
    take().mockResolvedValue([
      { path: '/not/a/repo', confirm: false, problem: '', view: '', target: '' } as OpenRequestInfo,
    ])
    const { repo } = renderWith()
    repo.openFromOutside.mockRejectedValue(new Error("This folder isn't a Git repository."))
    const dialog = await screen.findByRole('alertdialog', { name: 'Could not open' })
    expect(within(dialog).getByText("This folder isn't a Git repository.")).toBeInTheDocument()
  })
})
