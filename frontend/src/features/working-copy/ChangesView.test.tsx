import { useMemo, useState } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  TidyService,
  CommitService,
  ConflictService,
  ConflictStateInfo,
  DiffService,
  FileContent,
  FileDiff,
  HistoryService,
  PlatformService,
  RemoteService,
  SettingsService,
  StashService,
  StatusService,
  type FileStatus,
} from '@current-client-bindings/app'
import { Links } from '@current-client-bindings/core/hostlink'
import { Report } from '@current-client-bindings/core/moved'
import { DialogProvider } from '../../components/chrome/DialogProvider'
import { giveElementsLayout } from '../../test/bindings'
import { CurrentClientRootContext } from '../../lib/currentClientRoot'
import ChangesView from './ChangesView'
import FixupDialog, { type FixupRequest } from './FixupDialog'
import { renderWithDialogs } from '../../test/render'
import { REPO, fileStatus as file, workingTreeFor } from '../../test/factories'

function changesView(workingTree: ReturnType<typeof workingTreeFor>) {
  return (
    <DialogProvider>
      <ChangesView repoPath={REPO} workingTree={workingTree} />
    </DialogProvider>
  )
}

function renderChanges(files: FileStatus[]) {
  const workingTree = workingTreeFor(files)
  render(changesView(workingTree))
  return workingTree
}

beforeEach(() => giveElementsLayout())

describe('ChangesView diff scroll position', () => {
  it('opens the remembered file where it was, and another file at the top', async () => {
    const diffOf = (path: string) => ({
      conflicted: false,
      oldPath: path,
      newPath: path,
      binary: false,
      tooLarge: false,
      sizeBytes: 0,
      hunks: [{ header: `@@ -1 +1 @@ in ${path}`, raw: 'raw-hunk', lines: [] }],
    })
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue(diffOf('a.ts'))
    const onDiffScrollChange = vi.fn()
    const scroller = () => {
      const pane = document.querySelector<HTMLElement>('.diff-pane')!
      return pane.querySelector<HTMLElement>('.diff-side') ?? pane
    }
    renderWithDialogs(
      <ChangesView
        repoPath={REPO}
        workingTree={workingTreeFor([file('a.ts'), file('b.ts')])}
        initialSelectedPath="a.ts"
        initialDiffScrollTop={800}
        onDiffScrollChange={onDiffScrollChange}
      />,
    )

    await screen.findAllByText(/in a\.ts/)
    expect(scroller().scrollTop).toBe(800)

    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue(diffOf('b.ts'))
    await userEvent.click(screen.getByRole('button', { name: 'b.ts' }))
    await screen.findAllByText(/in b\.ts/)

    expect(scroller().scrollTop).toBe(0)
    expect(onDiffScrollChange).toHaveBeenLastCalledWith(0)
  })
})

describe('ChangesView staging', () => {
  it('stages an unstaged file from its checkbox and refreshes status', async () => {
    vi.mocked(StatusService.StageFile).mockResolvedValue()
    const workingTree = renderChanges([file('src/app.ts')])

    await userEvent.click(screen.getByRole('checkbox', { name: 'Stage src/app.ts' }))

    expect(StatusService.StageFile).toHaveBeenCalledWith(REPO, 'src/app.ts')
    expect(workingTree.loadStatus).toHaveBeenCalled()
  })

  it('unstages a staged file from its checkbox', async () => {
    vi.mocked(StatusService.UnstageFile).mockResolvedValue()
    renderChanges([file('src/app.ts', { indexStatus: 'M', worktreeStatus: '.' })])

    await userEvent.click(screen.getByRole('checkbox', { name: 'Unstage src/app.ts' }))

    expect(StatusService.UnstageFile).toHaveBeenCalledWith(REPO, 'src/app.ts')
  })

  describe('marking the row where it lands', () => {
    const staged = (path: string) => file(path, { indexStatus: 'M', worktreeStatus: '.' })
    const both = (path: string) => file(path, { indexStatus: 'M', worktreeStatus: 'M' })
    const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
    // The next status is read when asked for, as the app's is.
    const setUp = (files: FileStatus[]) => {
      let next = files
      let ready = () => sleep(5)
      const Harness = () => {
        const [current, setCurrent] = useState(files)
        const workingTree = useMemo(
          () => ({ ...workingTreeFor(current), loadStatus: () => void ready().then(() => setCurrent([...next])) }),
          [current],
        )
        return <ChangesView repoPath={REPO} workingTree={workingTree} />
      }
      const Shown = () => {
        const [active, setActive] = useState(true)
        const root = useMemo(() => ({ element: null, active }), [active])
        return (
          <CurrentClientRootContext.Provider value={root}>
            <button onClick={() => setActive(!active)}>Other view</button>
            <Harness />
          </CurrentClientRootContext.Provider>
        )
      }
      renderWithDialogs(<Shown />)
      vi.mocked(StatusService.StageFile).mockResolvedValue()
      vi.mocked(StatusService.UnstageFile).mockResolvedValue()
      vi.mocked(StatusService.StageFiles).mockResolvedValue()
      return (files: FileStatus[], when = () => sleep(5)) => {
        next = files
        ready = when
      }
    }
    const marked = () =>
      [...document.querySelectorAll('.file-row-landed')].map((row) =>
        within(row as HTMLElement)
          .getByRole('checkbox')
          .getAttribute('aria-label'),
      )
    const toggle = (name: string) => userEvent.click(screen.getByRole('checkbox', { name }))

    it('marks one file staged or unstaged, only the latest, and clears it', async () => {
      const status = setUp([file('a.ts'), file('b.ts')])
      status([staged('a.ts'), file('b.ts')])
      await toggle('Stage a.ts')
      await waitFor(() => expect(marked()).toEqual(['Unstage a.ts']))

      // Edited again meanwhile, so it's in both groups.
      status([staged('a.ts'), both('b.ts')])
      await toggle('Stage b.ts')
      await waitFor(() => expect(marked()).toEqual(['Unstage b.ts']))

      status([file('a.ts'), staged('b.ts')])
      await toggle('Unstage a.ts')
      await waitFor(() => expect(marked()).toEqual(['Stage a.ts']))
      await waitFor(() => expect(marked()).toEqual([]))
      // A later status doesn't bring it back.
      status([{ ...file('a.ts'), workAdded: 7 }, staged('b.ts')])
      await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
      expect(await screen.findByText('+7')).toBeInTheDocument()
      expect(marked()).toEqual([])
    })

    it('marks nothing for several files, or for one staged elsewhere', async () => {
      const status = setUp([file('a.ts'), file('b.ts'), file('c.ts')])
      status([staged('a.ts'), file('b.ts'), file('c.ts')])
      await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
      expect(await screen.findByRole('checkbox', { name: 'Unstage a.ts' })).toBeInTheDocument()
      expect(marked()).toEqual([])

      status([staged('a.ts'), staged('b.ts'), staged('c.ts')])
      await userEvent.click(screen.getByRole('button', { name: 'Stage all' }))
      expect(await screen.findByRole('checkbox', { name: 'Unstage c.ts' })).toBeInTheDocument()
      expect(marked()).toEqual([])
    })

    it('gives every row its own height once the groups change', async () => {
      const status = setUp([staged('a.ts'), file('b.ts'), file('c.ts')])
      status([staged('a.ts'), staged('b.ts'), file('c.ts')])
      await toggle('Stage b.ts')
      await screen.findByRole('checkbox', { name: 'Unstage b.ts' })
      const top = (row: Element) => Number(/translateY\((\d+)px\)/.exec((row as HTMLElement).style.transform)![1])
      const tops = [...document.querySelectorAll('.changes-section-header, .file-row')].map(top)
      // Two headers of 24 px and three files of 34 px, in the new order.
      expect(tops).toEqual([0, 24, 54, 84, 108])
    })

    it('waits for a slow status to show the row', async () => {
      const status = setUp([file('a.ts')])
      status([staged('a.ts')], () => sleep(700))
      await toggle('Stage a.ts')
      await waitFor(() => expect(marked()).toEqual(['Unstage a.ts']), { timeout: 2000 })
    })

    it('marks nothing on coming back to Changes', async () => {
      const status = setUp([file('a.ts'), file('b.ts')])
      let answer = () => {}
      status([staged('a.ts'), file('b.ts')], () => new Promise((resolve) => (answer = resolve)))
      await toggle('Stage a.ts')
      await userEvent.click(screen.getByRole('button', { name: 'Other view' }))
      answer()
      await screen.findByRole('checkbox', { name: 'Unstage a.ts' })
      await userEvent.click(screen.getByRole('button', { name: 'Other view' }))
      status([staged('a.ts'), file('b.ts')])
      await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
      expect(marked()).toEqual([])
    })

    it('marks the row of a rename when its second half is staged', async () => {
      const status = setUp([
        file('new.ts', { indexStatus: 'A', worktreeStatus: '.' }),
        file('old.ts', { worktreeStatus: 'D' }),
      ])
      status([file('new.ts', { indexStatus: 'R', worktreeStatus: '.', origPath: 'old.ts' })])
      await toggle('Stage old.ts')
      await waitFor(() => expect(marked()).toEqual(['Unstage old.ts → new.ts']))
    })

    it('marks nothing for a file that failed to stage, however it is staged later', async () => {
      const status = setUp([file('a.ts')])
      vi.mocked(StatusService.StageFile).mockRejectedValue(new Error('index.lock exists'))
      await toggle('Stage a.ts')
      await screen.findByText(/index\.lock exists/)
      status([staged('a.ts')])
      await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
      await screen.findByRole('checkbox', { name: 'Unstage a.ts' })
      expect(marked()).toEqual([])
    })

    it('marks nothing when the rest are staged right after one', async () => {
      const status = setUp([file('a.ts'), file('b.ts')])
      status([staged('a.ts'), staged('b.ts')])
      fireEvent.click(screen.getByRole('checkbox', { name: 'Stage a.ts' }))
      fireEvent.click(screen.getByRole('button', { name: 'Stage all' }))
      expect(await screen.findByRole('checkbox', { name: 'Unstage b.ts' })).toBeInTheDocument()
      expect(marked()).toEqual([])
    })

    it('marks nothing when a hunk is staged of a file in both groups', async () => {
      const line = { kind: 'added', oldLine: 0, newLine: 1, content: 'x', moved: false, inOurs: false, inTheirs: false }
      vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue(
        new FileDiff({ hunks: [{ header: '@@ -1 +1 @@', raw: 'raw', lines: [line] }] }),
      )
      vi.mocked(DiffService.StageHunk).mockResolvedValue()
      const status = setUp([both('a.ts')])
      status([{ ...both('a.ts'), indexAdded: 7 }])
      await userEvent.click(
        screen
          .getByRole('checkbox', { name: 'Stage a.ts' })
          .closest('.file-row')!
          .querySelector('button.file-row-path')!,
      )
      await userEvent.click(await screen.findByRole('button', { name: /^Stage hunk/ }))
      expect(await screen.findByText('+7')).toBeInTheDocument()
      expect(marked()).toEqual([])
    })
  })

  describe('Space', () => {
    const selectFile = async () => {
      vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue({
        conflicted: false,
        oldPath: 'src/app.ts',
        newPath: 'src/app.ts',
        binary: false,
        tooLarge: false,
        sizeBytes: 0,
        hunks: [],
      })
      vi.mocked(StatusService.StageFile).mockResolvedValue()
      renderChanges([file('src/app.ts')])
      const path = document.querySelector<HTMLElement>('.file-row-path')!
      await userEvent.click(path)
      return path
    }

    it('stages the selected file from its row', async () => {
      const path = await selectFile()

      fireEvent.keyDown(path, { code: 'Space' })

      expect(StatusService.StageFile).toHaveBeenCalledWith(REPO, 'src/app.ts')
    })

    it('stages the selected file when no control has focus', async () => {
      await selectFile()

      fireEvent.keyDown(document.body, { code: 'Space' })

      expect(StatusService.StageFile).toHaveBeenCalledWith(REPO, 'src/app.ts')
    })

    it('leaves the file alone when another control has focus', async () => {
      await selectFile()

      fireEvent.keyDown(screen.getByRole('button', { name: 'Refresh' }), { code: 'Space' })
      fireEvent.keyDown(screen.getByRole('checkbox', { name: 'Stage src/app.ts' }), { code: 'Space' })

      expect(StatusService.StageFile).not.toHaveBeenCalled()
    })
  })

  it('stages a single hunk from the open diff', async () => {
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue({
      conflicted: false,
      oldPath: 'src/app.ts',
      newPath: 'src/app.ts',
      binary: false,
      tooLarge: false,
      sizeBytes: 0,
      hunks: [{ header: '@@ -1 +1 @@', raw: 'raw-hunk', lines: [] }],
    })
    vi.mocked(DiffService.StageHunk).mockResolvedValue()
    renderChanges([file('src/app.ts')])

    await userEvent.click(screen.getByRole('button', { name: 'src/app.ts' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Stage hunk' }))

    expect(DiffService.GetWorkingTreeDiff).toHaveBeenCalledWith(REPO, 'src/app.ts', false, false)
    expect(DiffService.StageHunk).toHaveBeenCalledWith(REPO, 'src/app.ts', 'raw-hunk')
  })

  it('stages just the selected lines of a hunk', async () => {
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue({
      conflicted: false,
      oldPath: 'src/app.ts',
      newPath: 'src/app.ts',
      binary: false,
      tooLarge: false,
      sizeBytes: 0,
      hunks: [
        {
          header: '@@ -1,1 +1,2 @@',
          raw: 'raw-hunk',
          lines: [
            { kind: 'added', oldLine: 0, newLine: 1, content: 'keep', moved: false, inOurs: false, inTheirs: false },
            { kind: 'added', oldLine: 0, newLine: 2, content: 'later', moved: false, inOurs: false, inTheirs: false },
          ],
        },
      ],
    })
    vi.mocked(DiffService.StageLines).mockResolvedValue()
    renderChanges([file('src/app.ts')])

    await userEvent.click(screen.getByRole('button', { name: 'src/app.ts' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Select added line 1' }))
    await userEvent.click(screen.getByRole('button', { name: 'Stage 1 line' }))

    expect(DiffService.StageLines).toHaveBeenCalledWith(REPO, 'src/app.ts', 'raw-hunk', { added: [1], removed: [] })
    expect(DiffService.StageHunk).not.toHaveBeenCalled()
  })

  it('reloads the open diff when the status refreshes', async () => {
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue({
      conflicted: false,
      oldPath: 'src/app.ts',
      newPath: 'src/app.ts',
      binary: false,
      tooLarge: false,
      sizeBytes: 0,
      hunks: [{ header: '@@ -1 +1 @@', raw: 'raw-hunk', lines: [] }],
    })
    const { rerender } = render(changesView(workingTreeFor([file('src/app.ts')])))

    await userEvent.click(screen.getByRole('button', { name: 'src/app.ts' }))
    await screen.findByRole('button', { name: 'Stage hunk' })
    expect(DiffService.GetWorkingTreeDiff).toHaveBeenCalledTimes(1)

    rerender(changesView(workingTreeFor([file('src/app.ts')])))
    expect(DiffService.GetWorkingTreeDiff).toHaveBeenCalledTimes(2)
  })

  it('shows a changed image from the index and the working tree, and reloads it with the status', async () => {
    // A new diff each time, as from the backend; the images reload when it changes.
    vi.mocked(DiffService.GetWorkingTreeDiff).mockImplementation(
      () => Promise.resolve(new FileDiff({ binary: true })) as never,
    )
    vi.mocked(DiffService.GetFileContent).mockResolvedValue(new FileContent({ found: true, data: btoa('png') }))
    const { rerender } = render(changesView(workingTreeFor([file('logo.png', { workBinary: true })])))

    await userEvent.click(screen.getByRole('button', { name: 'logo.png' }))

    expect(await screen.findByRole('img', { name: 'After' })).toBeInTheDocument()
    expect(DiffService.GetFileContent).toHaveBeenCalledWith(REPO, 'logo.png', { kind: 'index', rev: '' })
    expect(DiffService.GetFileContent).toHaveBeenCalledWith(REPO, 'logo.png', { kind: 'worktree', rev: '' })
    expect(DiffService.GetFileContent).toHaveBeenCalledTimes(2)

    rerender(changesView(workingTreeFor([file('logo.png', { workBinary: true })])))
    await vi.waitFor(() => expect(DiffService.GetFileContent).toHaveBeenCalledTimes(4))
  })

  it('shows why an action failed', async () => {
    vi.mocked(StatusService.StageFile).mockRejectedValue(new Error('Index is locked.'))
    renderChanges([file('src/app.ts')])

    await userEvent.click(screen.getByRole('checkbox', { name: 'Stage src/app.ts' }))

    expect(await screen.findByText('Could not update changes: Index is locked.')).toBeInTheDocument()
  })
})

describe('ChangesView untracked files', () => {
  it('shows a new file as added, without hunk actions', async () => {
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue(
      new FileDiff({
        newPath: 'notes.md',
        hunks: [
          {
            header: '@@ -0,0 +1 @@',
            raw: 'raw',
            lines: [
              { kind: 'added', oldLine: 0, newLine: 1, content: 'hello', moved: false, inOurs: false, inTheirs: false },
            ],
          },
        ],
      }),
    )
    renderChanges([file('notes.md', { worktreeStatus: '?', workAdded: 0, workRemoved: 0 })])

    await userEvent.click(screen.getByRole('button', { name: 'notes.md' }))

    expect(await screen.findByText('Untracked')).toBeInTheDocument()
    expect(DiffService.GetWorkingTreeDiff).toHaveBeenCalledWith(REPO, 'notes.md', false, false)
    expect(screen.queryByRole('button', { name: 'Stage hunk' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument()
  })

  it('names a folder when deleting a nested repository', async () => {
    renderChanges([file('vendor/tool/', { indexStatus: '?', worktreeStatus: '?' })])

    await userEvent.click(screen.getByRole('button', { name: 'Discard vendor/tool/' }))

    expect(await screen.findByRole('alertdialog', { name: 'Delete folder' })).toHaveTextContent(
      'Delete vendor/tool/ and everything in it?',
    )
  })
})

describe('ChangesView file menu', () => {
  it("opens from a file row's More actions button", async () => {
    vi.mocked(StatusService.StageFile).mockResolvedValue()
    renderChanges([file('src/app.ts')])
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'More actions for src/app.ts' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Stage' }))

    expect(StatusService.StageFile).toHaveBeenCalledWith(REPO, 'src/app.ts')
  })
})

describe('ChangesView discard', () => {
  it('discards only after confirming', async () => {
    vi.mocked(StatusService.DiscardFile).mockResolvedValue()
    renderChanges([file('src/app.ts')])

    await userEvent.click(screen.getByRole('button', { name: 'Discard src/app.ts' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Discard changes' })
    expect(StatusService.DiscardFile).not.toHaveBeenCalled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))
    expect(StatusService.DiscardFile).toHaveBeenCalledWith(REPO, 'src/app.ts')
  })

  it('does nothing when the confirmation is cancelled', async () => {
    renderChanges([file('src/app.ts')])

    await userEvent.click(screen.getByRole('button', { name: 'Discard src/app.ts' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))

    expect(StatusService.DiscardFile).not.toHaveBeenCalled()
  })
})

describe('ChangesView multi-select', () => {
  const files = [file('src/a.ts'), file('src/b.ts'), file('src/c.ts')]

  it('shift-click selects a range for a bulk stage', async () => {
    vi.mocked(StatusService.StageFiles).mockResolvedValue()
    renderChanges(files)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    await user.keyboard('{Shift>}')
    await user.click(screen.getByRole('button', { name: 'src/c.ts' }))
    await user.keyboard('{/Shift}')
    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'src/b.ts' }) })
    await user.click(screen.getByRole('menuitem', { name: 'Stage 3 files' }))

    expect(StatusService.StageFiles).toHaveBeenCalledWith(REPO, ['src/a.ts', 'src/b.ts', 'src/c.ts'])
  })

  it('ctrl-click adds a single file to the selection', async () => {
    vi.mocked(StatusService.StageFiles).mockResolvedValue()
    renderChanges(files)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    await user.keyboard('{Control>}')
    await user.click(screen.getByRole('button', { name: 'src/c.ts' }))
    await user.keyboard('{/Control}')
    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'src/a.ts' }) })
    await user.click(screen.getByRole('menuitem', { name: 'Stage 2 files' }))

    expect(StatusService.StageFiles).toHaveBeenCalledWith(REPO, ['src/a.ts', 'src/c.ts'])
  })

  it("toggles once on macOS's ctrl-click, whatever events WebKit sends for it", async () => {
    vi.mocked(StatusService.StageFiles).mockResolvedValue()
    renderChanges(files)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    const c = screen.getByRole('button', { name: 'src/c.ts' })
    fireEvent.mouseDown(c, { ctrlKey: true, button: 0 })
    fireEvent.contextMenu(c, { ctrlKey: true, button: 0 })
    fireEvent.click(c, { ctrlKey: true, button: 0 })
    expect(screen.queryByRole('menuitem', { name: 'Stage' })).not.toBeInTheDocument()

    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'src/a.ts' }) })
    await user.click(screen.getByRole('menuitem', { name: 'Stage 2 files' }))

    expect(StatusService.StageFiles).toHaveBeenCalledWith(REPO, ['src/a.ts', 'src/c.ts'])
  })
})

describe('ChangesView stashing', () => {
  function renderWithBranchChanged(files: FileStatus[]) {
    const onBranchChanged = vi.fn()
    renderWithDialogs(
      <ChangesView repoPath={REPO} workingTree={workingTreeFor(files)} onBranchChanged={onBranchChanged} />,
    )
    return onBranchChanged
  }

  it('shift-click selects across staged and unstaged files to stash them together', async () => {
    vi.mocked(StashService.StashSave).mockResolvedValue()
    renderWithBranchChanged([
      file('staged.txt', { indexStatus: 'A', worktreeStatus: '.' }),
      file('notes.md'),
      file('untracked.txt', { worktreeStatus: '?' }),
    ])
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'staged.txt' }))
    await user.keyboard('{Shift>}')
    await user.click(screen.getByRole('button', { name: 'untracked.txt' }))
    await user.keyboard('{/Shift}')
    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'notes.md' }) })

    expect(screen.queryByRole('button', { name: /^(Stage|Unstage) 3 files$/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: 'Stash 3 files' }))

    expect(StashService.StashSave).toHaveBeenCalledWith(REPO, {
      message: '',
      includeUntracked: true,
      keepIndex: false,
      paths: ['staged.txt', 'notes.md', 'untracked.txt'],
    })
  })

  it('stashes just the selected files, including untracked ones', async () => {
    vi.mocked(StashService.StashSave).mockResolvedValue()
    const onBranchChanged = renderWithBranchChanged([
      file('src/a.ts'),
      file('src/b.ts'),
      file('notes.md', { worktreeStatus: '?' }),
    ])
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: 'src/a.ts' }))
    await user.keyboard('{Control>}')
    await user.click(screen.getByRole('button', { name: 'notes.md' }))
    await user.keyboard('{/Control}')
    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'src/a.ts' }) })
    await user.click(screen.getByRole('menuitem', { name: 'Stash 2 files' }))

    expect(StashService.StashSave).toHaveBeenCalledWith(REPO, {
      message: '',
      includeUntracked: true,
      keepIndex: false,
      paths: expect.arrayContaining(['src/a.ts', 'notes.md']),
    })
    await vi.waitFor(() => expect(onBranchChanged).toHaveBeenCalled())
  })

  it('stashes one tracked file without untracked files', async () => {
    vi.mocked(StashService.StashSave).mockResolvedValue()
    renderWithBranchChanged([file('src/a.ts'), file('src/b.ts')])
    const user = userEvent.setup()

    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'src/b.ts' }) })
    await user.click(screen.getByRole('menuitem', { name: 'Stash' }))

    expect(StashService.StashSave).toHaveBeenCalledWith(REPO, {
      message: '',
      includeUntracked: false,
      keepIndex: false,
      paths: ['src/b.ts'],
    })
  })
})

describe('ChangesView untracked files', () => {
  it('ignores one file by its name, and an extension as a pattern', async () => {
    vi.mocked(StatusService.AddFileToGitignore).mockResolvedValue()
    vi.mocked(StatusService.AddToGitignore).mockResolvedValue()
    renderChanges([file('src/[id].tsx', { indexStatus: '?', worktreeStatus: '?' })])
    const choose = async (name: string) => {
      await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'src/[id].tsx' }) })
      await userEvent.click(screen.getByRole('menuitem', { name }))
    }

    await choose('Add to .gitignore')
    expect(StatusService.AddFileToGitignore).toHaveBeenCalledWith(REPO, 'src/[id].tsx')
    expect(StatusService.AddToGitignore).not.toHaveBeenCalled()

    await choose('Add *.tsx to .gitignore')
    expect(StatusService.AddToGitignore).toHaveBeenCalledWith(REPO, '*.tsx')
  })
})

describe('ChangesView Open on host', () => {
  beforeEach(() => {
    vi.mocked(RemoteService.HostLinks).mockResolvedValue(new Links({ blob: 'https://github.com/o/r/blob/' }))
    vi.mocked(HistoryService.GetHistory).mockResolvedValue([{ sha: 'abc123', subject: 'Last' } as never])
    vi.mocked(PlatformService.OpenWebPage).mockResolvedValue()
  })

  const menuFor = async (name: string) => {
    await userEvent.pointer({ keys: '[MouseRight]', target: await screen.findByRole('button', { name }) })
    return screen.getByRole('menu')
  }

  it('opens a tracked file as HEAD has it on the host', async () => {
    renderChanges([
      file('src/a.ts'),
      file('src/new.ts', { indexStatus: 'R', worktreeStatus: '.', origPath: 'src/old.ts' }),
    ])
    await screen.findByRole('button', { name: 'src/a.ts' })
    await vi.waitFor(() => expect(HistoryService.GetHistory).toHaveBeenCalled())

    await userEvent.click(within(await menuFor('src/a.ts')).getByRole('menuitem', { name: 'Open on host' }))
    expect(PlatformService.OpenWebPage).toHaveBeenCalledWith('https://github.com/o/r/blob/abc123/src/a.ts')

    await userEvent.click(
      within(await menuFor('src/old.ts → src/new.ts')).getByRole('menuitem', { name: 'Open on host' }),
    )
    expect(PlatformService.OpenWebPage).toHaveBeenLastCalledWith('https://github.com/o/r/blob/abc123/src/old.ts')
  })

  it('offers nothing on the host for a file HEAD doesn’t have', async () => {
    renderChanges([
      file('notes.txt', { worktreeStatus: '?' }),
      file('src/added.ts', { indexStatus: 'A', worktreeStatus: '.' }),
      file('src/intent.ts', { worktreeStatus: 'A' }),
      file('src/copy.ts', { indexStatus: 'C', worktreeStatus: '.', origPath: 'src/a.ts' }),
      file('src/theirs.ts', { indexStatus: 'U', worktreeStatus: 'A', conflicted: true }),
    ])
    await vi.waitFor(() => expect(HistoryService.GetHistory).toHaveBeenCalled())

    expect(within(await menuFor('notes.txt')).queryByRole('menuitem', { name: 'Open on host' })).toBeNull()
    for (const name of ['src/added.ts', 'src/intent.ts', 'src/a.ts → src/copy.ts', 'src/theirs.ts']) {
      await userEvent.keyboard('{Escape}')
      expect(within(await menuFor(name)).queryByRole('menuitem', { name: 'Open on host' })).toBeNull()
    }
  })
})

describe('ChangesView submodules and Git LFS', () => {
  it('labels a submodule entry', () => {
    renderChanges([
      file('vendor/lib', { submodule: { commitChanged: true, modified: false, untracked: false } }),
      file('src/app.ts'),
    ])

    expect(screen.getAllByText('submodule')).toHaveLength(1)
  })

  it('labels a file stored in Git LFS', () => {
    renderChanges([file('art/cover.psd', { lfs: true }), file('src/app.ts')])

    expect(screen.getAllByText('LFS')).toHaveLength(1)
  })
})

describe('ChangesView expanded diff', () => {
  const textDiff = new FileDiff({ hunks: [{ header: '@@ -1 +1 @@', raw: 'raw', lines: [] }] })

  function renderExpandable(diffExpanded: boolean) {
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue(textDiff)
    const onDiffExpandedChange = vi.fn()
    renderWithDialogs(
      <ChangesView
        repoPath={REPO}
        workingTree={workingTreeFor([file('src/app.ts')])}
        diffExpanded={diffExpanded}
        onDiffExpandedChange={onDiffExpandedChange}
      />,
    )
    return onDiffExpandedChange
  }

  it('expands the diff from its header', async () => {
    const onDiffExpandedChange = renderExpandable(false)

    await userEvent.click(screen.getByRole('button', { name: 'src/app.ts' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Expand diff' }))

    expect(onDiffExpandedChange).toHaveBeenCalledWith(true)
  })

  it('hides the file list while expanded, and brings it back from the header', async () => {
    const onDiffExpandedChange = renderExpandable(true)

    // The first file opens by itself, so the expanded diff takes the whole view.
    const show = await screen.findByRole('button', { name: 'Show file list' })
    expect(screen.queryByRole('button', { name: 'src/app.ts' })).not.toBeInTheDocument()
    expect(screen.queryByRole('separator', { name: 'Resize file list' })).not.toBeInTheDocument()
    await userEvent.click(show)
    expect(onDiffExpandedChange).toHaveBeenCalledWith(false)
  })
})

describe('ChangesView file groups', () => {
  it('folds a group from its header and remembers the choice for the repository', async () => {
    vi.mocked(SettingsService.SetSidebarSection).mockResolvedValue()
    renderChanges([file('src/app.ts'), file('src/lib.ts', { indexStatus: 'M', worktreeStatus: '.' })])

    const unstaged = screen.getByRole('button', { name: 'Unstaged, 1' })
    expect(unstaged).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Staged, 1' })).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(unstaged)

    expect(screen.getByRole('button', { name: 'Unstaged, 1' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: 'src/app.ts' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'src/lib.ts' })).toBeInTheDocument()
    expect(SettingsService.SetSidebarSection).toHaveBeenCalledWith(REPO, 'files-unstaged', false)
  })

  it('starts an empty group closed', () => {
    renderChanges([file('src/app.ts')])

    expect(screen.getByRole('button', { name: 'Staged, 0' })).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('ChangesView conflicts', () => {
  const conflictedFile = () => file('src/app.ts', { indexStatus: 'U', worktreeStatus: 'U', conflicted: true })

  it('groups files as Conflicted and Resolved during a merge, with Mark resolved beside the whole-file actions', async () => {
    vi.mocked(ConflictService.GetConflictSides).mockResolvedValue({ ours: 'main', theirs: 'feature' })
    const workingTree = workingTreeFor([
      conflictedFile(),
      file('src/done.ts', { indexStatus: 'M', worktreeStatus: '.' }),
    ])
    renderWithDialogs(
      <ChangesView
        repoPath={REPO}
        workingTree={workingTree}
        conflict={
          new ConflictStateInfo({
            operation: 'merge',
            conflictedPaths: ['src/app.ts'],
            ours: 'main',
            theirs: 'feature',
          })
        }
      />,
    )

    expect(screen.getByRole('button', { name: 'Conflicted, 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resolved, 1' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Staged/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '1 file still conflicted' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'src/app.ts' }))
    const actions = document.querySelector('.changes-conflict-actions')!
    expect([...actions.querySelectorAll('button')].pop()).toHaveTextContent('Mark resolved')
  })

  it('offers Side by side and File for a conflicted file, with the columns named by branch', async () => {
    vi.mocked(ConflictService.GetConflictSides).mockResolvedValue({ ours: 'main', theirs: 'feature' })
    vi.mocked(ConflictService.GetConflictFile).mockResolvedValue({ version: 'v1', parts: [], whole: true })
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue(
      new FileDiff({
        conflicted: true,
        hunks: [
          {
            header: '@@@ -1 -1 +1,5 @@@',
            raw: '',
            lines: [
              {
                kind: 'conflict-marker',
                oldLine: 0,
                newLine: 1,
                content: '<<<<<<< HEAD',
                moved: false,
                inOurs: false,
                inTheirs: false,
              },
              {
                kind: 'conflict-ours',
                oldLine: 1,
                newLine: 2,
                content: 'OURS',
                moved: false,
                inOurs: true,
                inTheirs: false,
              },
              {
                kind: 'conflict-marker',
                oldLine: 0,
                newLine: 3,
                content: '=======',
                moved: false,
                inOurs: false,
                inTheirs: false,
              },
              {
                kind: 'conflict-theirs',
                oldLine: 0,
                newLine: 4,
                content: 'THEIRS',
                moved: false,
                inOurs: false,
                inTheirs: true,
              },
              {
                kind: 'conflict-marker',
                oldLine: 0,
                newLine: 5,
                content: '>>>>>>> feature',
                moved: false,
                inOurs: false,
                inTheirs: false,
              },
            ],
          },
        ],
      }),
    )
    const workingTree = workingTreeFor([conflictedFile()])
    renderWithDialogs(
      <ChangesView
        repoPath={REPO}
        workingTree={workingTree}
        conflict={
          new ConflictStateInfo({
            operation: 'merge',
            conflictedPaths: ['src/app.ts'],
            ours: 'main',
            theirs: 'feature',
          })
        }
      />,
    )

    await userEvent.click(screen.getByRole('button', { name: 'src/app.ts' }))
    expect(await screen.findByText('main (current branch)')).toBeInTheDocument()
    expect(screen.getByText('feature (incoming)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Split$/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Resolve$/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^File$/ }))
    expect(screen.getByText('=======')).toBeInTheDocument()
    expect(screen.getByText('Block 1 of 1')).toBeInTheDocument()
  })

  it('lists a conflicted file once, in its own section', () => {
    renderChanges([conflictedFile(), file('src/other.ts')])

    expect(screen.getByText('Conflicted')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'src/app.ts' })).toHaveLength(1)
    expect(screen.getByRole('checkbox', { name: 'Mark src/app.ts resolved' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Discard src/app.ts' })).not.toBeInTheDocument()
  })

  it('marks a conflicted file resolved by staging it', async () => {
    vi.mocked(ConflictService.ConflictMarkerLine).mockResolvedValue(0)
    vi.mocked(StatusService.StageFile).mockResolvedValue()
    renderChanges([conflictedFile()])

    await userEvent.click(screen.getByRole('checkbox', { name: 'Mark src/app.ts resolved' }))

    await vi.waitFor(() => expect(StatusService.StageFile).toHaveBeenCalledWith(REPO, 'src/app.ts'))
  })

  const sides = () =>
    vi.mocked(ConflictService.GetConflictSides).mockResolvedValue({ ours: 'main', theirs: 'feature-x' })

  it('keeps one side of a conflicted file, named by branch, after confirming', async () => {
    sides()
    vi.mocked(ConflictService.KeepSide).mockResolvedValue()
    const workingTree = renderChanges([conflictedFile()])

    await userEvent.click(await screen.findByRole('button', { name: 'Use one side' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Use feature-x for the whole file' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Use feature-x for the whole file')
    expect(dialog).toHaveTextContent('Resolve src/app.ts this way? Changes to it from main are discarded.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve' }))

    expect(ConflictService.KeepSide).toHaveBeenCalledWith(REPO, 'src/app.ts', 'theirs')
    await vi.waitFor(() => expect(workingTree.loadStatus).toHaveBeenCalled())
  })

  it('offers to keep a file deleted when one side deleted it', async () => {
    sides()
    vi.mocked(ConflictService.GetConflictFile).mockResolvedValue({ version: 'v1', parts: [], whole: true })
    renderChanges([file('src/app.ts', { indexStatus: 'D', worktreeStatus: 'U', conflicted: true })])

    await userEvent.click(await screen.findByRole('button', { name: 'Keep it deleted, as in main' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Keep it deleted, as in main')
    expect(dialog).toHaveTextContent('Resolve src/app.ts this way? Changes to it from feature-x are discarded.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Use feature-x for the whole file' })).toBeInTheDocument()
  })

  it('offers to remove a file that only the other side added', async () => {
    sides()
    vi.mocked(ConflictService.GetConflictFile).mockResolvedValue({ version: 'v1', parts: [], whole: true })
    renderChanges([file('src/app.ts', { indexStatus: 'A', worktreeStatus: 'U', conflicted: true })])

    expect(await screen.findByRole('button', { name: 'Remove it, as in feature-x' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Use main for the whole file' })).toBeInTheDocument()
  })

  it('opens the file in the editor at its first conflict marker', async () => {
    sides()
    vi.mocked(ConflictService.ConflictMarkerLine).mockResolvedValue(12)
    vi.mocked(PlatformService.OpenFileInEditor).mockResolvedValue()
    renderChanges([conflictedFile()])

    await userEvent.click(await screen.findByRole('button', { name: 'Open in editor' }))

    await vi.waitFor(() => expect(PlatformService.OpenFileInEditor).toHaveBeenCalledWith(REPO, 'src/app.ts', 12))
  })

  it('warns before marking a file resolved that still has conflict markers', async () => {
    vi.mocked(ConflictService.ConflictMarkerLine).mockResolvedValue(3)
    vi.mocked(StatusService.StageFile).mockResolvedValue()
    renderChanges([conflictedFile()])

    await userEvent.click(screen.getByRole('checkbox', { name: 'Mark src/app.ts resolved' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('src/app.ts still has conflict markers, from line 3.')
    expect(StatusService.StageFile).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark resolved' }))

    expect(StatusService.StageFile).toHaveBeenCalledWith(REPO, 'src/app.ts')
  })

  it('has no conflicted section when nothing is conflicted', () => {
    renderChanges([file('src/app.ts')])

    expect(screen.queryByText('Conflicted')).not.toBeInTheDocument()
  })
})

describe('ChangesView first file', () => {
  it('opens the first file, and the next one when it is staged', async () => {
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue({ hunks: [] } as unknown as FileDiff)
    const files = [file('src/a.ts'), file('src/b.ts')]
    const { rerender } = render(changesView(workingTreeFor(files)))

    await vi.waitFor(() => expect(DiffService.GetWorkingTreeDiff).toHaveBeenCalledWith(REPO, 'src/a.ts', false, false))

    rerender(changesView(workingTreeFor([file('src/a.ts', { indexStatus: 'M', worktreeStatus: '.' }), files[1]])))

    await vi.waitFor(() =>
      expect(DiffService.GetWorkingTreeDiff).toHaveBeenLastCalledWith(REPO, 'src/b.ts', false, false),
    )
  })

  it('opens nothing in a clean working tree', () => {
    renderChanges([])
    expect(document.querySelector('.changes-clean')).toBeInTheDocument()
    expect(DiffService.GetWorkingTreeDiff).not.toHaveBeenCalled()
  })
})

describe('ChangesView moved code', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })

  const diffOf = (kind: 'added' | 'removed', at: number) =>
    new FileDiff({
      hunks: [
        {
          header: `@@ ${kind} ${at} @@`,
          raw: `raw-${at}`,
          lines: [0, 1].map((i) => ({
            kind,
            oldLine: kind === 'removed' ? at + i : 0,
            newLine: kind === 'added' ? at + i : 0,
            content: `line ${i}`,
            moved: false,
            inOurs: false,
            inTheirs: false,
          })),
        },
      ],
    })
  const report = (from: number) =>
    new Report({
      moved: 2,
      blocks: [
        {
          from: { path: 'a.ts', origPath: '', line: from },
          to: { path: 'b.ts', origPath: '', line: 7 },
          runs: [{ from, to: 7, lines: 2 }],
          moved: 2,
          changed: 0,
        },
      ],
    })
  const link = (name: string) => screen.findByRole('button', { name })

  it('shows the diff first, then marks the moves, opens the other end and stages the same hunk', async () => {
    vi.mocked(DiffService.GetWorkingTreeDiff).mockImplementation(((_repo: string, path: string) =>
      Promise.resolve(path === 'a.ts' ? diffOf('removed', 3) : diffOf('added', 7))) as never)
    let found: (moves: Report) => void = () => {}
    vi.mocked(DiffService.GetUncommittedMoves).mockImplementation(
      (() => new Promise((resolve) => (found = resolve))) as never,
    )
    renderChanges([file('a.ts'), file('b.ts')])
    await userEvent.click(screen.getByRole('button', { name: 'a.ts' }))
    expect((await screen.findAllByText('line 0')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /^Moved/ })).not.toBeInTheDocument()

    await act(async () => found(report(3)))
    await userEvent.click(await link('Moved to b.ts, line 7'))
    expect(await link('Moved from a.ts, old line 3')).toBeInTheDocument()
    // The link followed is gone, and focus with it unless the diff takes it.
    expect(document.body).not.toHaveFocus()
    // Reading them costs a snapshot of the working tree, so another file isn't a reason to.
    expect(DiffService.GetUncommittedMoves).toHaveBeenCalledTimes(1)

    vi.mocked(DiffService.StageHunk).mockResolvedValue()
    await userEvent.click(screen.getByRole('button', { name: 'Stage hunk' }))
    expect(DiffService.StageHunk).toHaveBeenCalledWith(REPO, 'b.ts', 'raw-7')
  })

  it('takes the marks off a diff whose lines have shifted until the moves are read again', async () => {
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue(diffOf('removed', 3))
    vi.mocked(DiffService.GetUncommittedMoves).mockResolvedValue(report(3))
    const { rerender } = render(changesView(workingTreeFor([file('a.ts')])))
    await link('Moved to b.ts, line 7')

    let found: (moves: Report) => void = () => {}
    vi.mocked(DiffService.GetUncommittedMoves).mockImplementation(
      (() => new Promise((resolve) => (found = resolve))) as never,
    )
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue(diffOf('removed', 3))
    rerender(changesView(workingTreeFor([file('a.ts')])))
    await act(async () => {})
    expect(await link('Moved to b.ts, line 7')).toBeInTheDocument()

    // The same hunk header over other lines.
    const edited = diffOf('removed', 3)
    edited.hunks[0].raw = 'edited'
    edited.hunks[0].lines[0].content = 'edited'
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue(edited)
    rerender(changesView(workingTreeFor([file('a.ts')])))
    await screen.findAllByText('edited')
    expect(screen.queryByRole('button', { name: /^Moved/ })).not.toBeInTheDocument()
    await act(async () => found(report(3)))
    expect(await link('Moved to b.ts, line 7')).toBeInTheDocument()

    // With no file open there's nothing to mark, so another edit isn't a reason to read them.
    rerender(changesView(workingTreeFor([])))
    await act(async () => {})
    expect(screen.queryByText('edited')).not.toBeInTheDocument()
    const reads = vi.mocked(DiffService.GetUncommittedMoves).mock.calls.length
    rerender(changesView(workingTreeFor([])))
    await act(async () => {})
    expect(DiffService.GetUncommittedMoves).toHaveBeenCalledTimes(reads)
  })
})

describe('ChangesView fixups', () => {
  const hunk = (start: number) => ({
    header: `@@ -${start},1 +${start},1 @@`,
    raw: `hunk ${start}`,
    lines: [
      { kind: 'removed', oldLine: start, newLine: 0, content: 'was', moved: false, inOurs: false, inTheirs: false },
      { kind: 'added', oldLine: 0, newLine: start, content: 'is', moved: false, inOurs: false, inTheirs: false },
    ],
  })
  const target = (path: string, line: number, sha: string, subject: string) => ({
    path,
    id: `${path}-${line}`,
    raw: `hunk ${line}`,
    line,
    added: 1,
    removed: 1,
    sha,
    subject,
  })
  const TEN = 'aaaaaaa1111'
  const HUNDRED = 'bbbbbbb2222'
  const onCommitted = vi.fn()
  const onTidyUp = vi.fn()
  // As the app has them: the dialog outlasts the view, which starts over when HEAD moves.
  function Harness({ files }: { files: FileStatus[] }) {
    const [request, setRequest] = useState<FixupRequest | null>(null)
    return (
      <>
        <ChangesView
          repoPath={REPO}
          workingTree={workingTreeFor(files)}
          initialSelectedPath="a.ts"
          onCommitted={onCommitted}
          onTidyUp={onTidyUp}
          onFixUpHunks={setRequest}
        />
        {request && (
          <FixupDialog {...request} repoPath={REPO} onFixedUp={onCommitted} onClose={() => setRequest(null)} />
        )}
      </>
    )
  }
  const untrackedFile = file('new.ts', { indexStatus: '?', worktreeStatus: '?' })
  const show = (files = [file('a.ts'), file('b.ts'), untrackedFile]) => renderWithDialogs(<Harness files={files} />)
  const plan = (commits: { suggested: string }[], hasMerges = false) =>
    vi.mocked(TidyService.Plan).mockResolvedValue({ hasMerges, commits } as never)

  beforeEach(() => {
    vi.mocked(DiffService.GetWorkingTreeDiff).mockResolvedValue(new FileDiff({ hunks: [hunk(10), hunk(100)] } as never))
    vi.mocked(CommitService.FixupHunks).mockResolvedValue()
    vi.mocked(HistoryService.GetHistory).mockResolvedValue([{ sha: 'c1', subject: 'last' }] as never)
    plan([{ suggested: '' }])
  })

  it('names the commit once the diff is up, and commits just that hunk to it', async () => {
    let found: (targets: unknown) => void = () => {}
    vi.mocked(CommitService.GetFixupTargets).mockReturnValue(new Promise((resolve) => (found = resolve)) as never)
    show()
    expect(await screen.findAllByRole('button', { name: 'Stage hunk' })).toHaveLength(2)
    expect(CommitService.GetFixupTargets).toHaveBeenCalledWith(REPO, ['a.ts'], false)

    // The second is for a hunk that has changed since.
    await act(async () => found([target('a.ts', 10, TEN, 'feat: ten'), target('a.ts', 99, HUNDRED, 'feat: hundred')]))
    expect(screen.getByText('feat: ten')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Fixup into/ }))
    expect(CommitService.FixupHunks).toHaveBeenCalledWith(REPO, false, [{ path: 'a.ts', id: 'a.ts-10', sha: TEN }])
    expect(onCommitted).toHaveBeenCalledWith('Fixup of aaaaaaa committed')
  })

  it('takes one hunk at a time, and can be tried again after an error', async () => {
    vi.mocked(CommitService.GetFixupTargets).mockResolvedValue([
      target('a.ts', 10, TEN, 'feat: ten'),
      target('a.ts', 100, HUNDRED, 'feat: hundred'),
    ])
    let refuse: (err: Error) => void = () => {}
    vi.mocked(CommitService.FixupHunks).mockReturnValue(new Promise((_, reject) => (refuse = reject)) as never)
    show()
    const [first, second] = await screen.findAllByRole('button', { name: /^Fixup into/ })
    await userEvent.dblClick(first)
    await userEvent.click(second)
    expect(CommitService.FixupHunks).toHaveBeenCalledTimes(1)
    await act(async () => refuse(new Error('refused by a hook')))
    expect(screen.getByText('Could not update changes: refused by a hook')).toBeInTheDocument()
    expect(second).toBeEnabled()
  })

  it('offers a whole hunk, and not lines picked from it', async () => {
    vi.mocked(CommitService.GetFixupTargets).mockResolvedValue([target('a.ts', 10, TEN, 'feat: ten')])
    show()
    await screen.findByRole('button', { name: 'Fixup into aaaaaaa' })
    await userEvent.click(screen.getAllByText('10')[0])
    expect(screen.getByRole('button', { name: 'Stage 1 line' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Fixup into/ })).not.toBeInTheDocument()
  })

  it('fixes up several at once, without the ones left out, and keeps the dialog on an error', async () => {
    let moved = 0
    const at = (path: string, line: number, sha: string, subject: string) => ({
      ...target(path, line + moved, sha, subject),
      raw: `@@ -${line + moved} @@\n-line ${line}`,
    })
    vi.mocked(CommitService.GetFixupTargets).mockImplementation(((_repo: string, paths: string[]) =>
      Promise.resolve(
        [
          at('a.ts', 10, TEN, 'feat: ten'),
          at('a.ts', 100, HUNDRED, 'feat: hundred'),
          at('b.ts', 7, TEN, 'feat: ten'),
        ].filter(({ path }) => paths.includes(path)),
      )) as never)
    show()
    await userEvent.click(await screen.findByRole('button', { name: 'Fix up hunks…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Fix up hunks' })
    const ten = await within(dialog).findByRole('region', { name: 'aaaaaaa feat: ten' })
    expect(within(ten).getAllByRole('checkbox')).toHaveLength(2)
    await userEvent.click(within(ten).getByRole('checkbox', { name: /b\.ts/ }))

    vi.mocked(CommitService.FixupHunks).mockRejectedValueOnce(new Error('refused by a hook'))
    const reads = vi.mocked(CommitService.GetFixupTargets).mock.calls.length
    moved = 1
    await userEvent.click(within(dialog).getByRole('button', { name: 'Fix up 2 hunks' }))
    expect(await within(dialog).findByText('refused by a hook')).toBeInTheDocument()
    // The hunks are read again, since some may have gone in and moved the others.
    expect(vi.mocked(CommitService.GetFixupTargets).mock.calls.slice(reads)).toEqual([[REPO, ['a.ts', 'b.ts'], false]])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Fix up 2 hunks' }))
    expect(CommitService.FixupHunks).toHaveBeenLastCalledWith(REPO, false, [
      { path: 'a.ts', id: 'a.ts-11', sha: TEN },
      { path: 'a.ts', id: 'a.ts-101', sha: HUNDRED },
    ])
    // Undo takes back one commit, so there's no result to undo for two.
    await waitFor(() => expect(onCommitted).toHaveBeenCalledWith(undefined))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it.each([
    { hasMerges: false, offered: 1 },
    { hasMerges: true, offered: 0 },
  ])(
    'offers both on a branch Tidy up history can rewrite (a merge on it: $hasMerges)',
    async ({ hasMerges, offered }) => {
      vi.mocked(CommitService.GetFixupTargets).mockResolvedValue([])
      plan([{ suggested: '' }, { suggested: 'fixup' }, { suggested: 'fixup' }], hasMerges)
      show()
      await screen.findAllByRole('button', { name: 'Stage hunk' })
      await act(async () => {})
      expect(TidyService.Plan).toHaveBeenCalled()
      expect(screen.queryAllByRole('button', { name: 'Fix up hunks…' })).toHaveLength(offered)
      const tidy = screen.queryAllByRole('button', { name: 'Tidy up history…' })
      expect(tidy).toHaveLength(offered)
      if (!offered) return
      expect(screen.getByText('2 fixups to fold in')).toBeInTheDocument()
      await userEvent.click(tidy[0])
      expect(onTidyUp).toHaveBeenCalled()
    },
  )

  it.each([
    { what: 'only new files', files: [untrackedFile], request: null },
    { what: 'only staged ones', files: [file('b.ts', { indexStatus: 'M', worktreeStatus: '.' })], request: true },
  ])('reads what there is to fix up: $what', async ({ files, request }) => {
    vi.mocked(CommitService.GetFixupTargets).mockResolvedValue([])
    show(files)
    await vi.waitFor(() => expect(TidyService.Plan).toHaveBeenCalled())
    await act(async () => {})
    const button = screen.queryByRole('button', { name: 'Fix up hunks…' })
    if (request === null) {
      expect(button).not.toBeInTheDocument()
      return
    }
    await userEvent.click(button!)
    expect(CommitService.GetFixupTargets).toHaveBeenLastCalledWith(REPO, ['b.ts'], request)
  })
})
