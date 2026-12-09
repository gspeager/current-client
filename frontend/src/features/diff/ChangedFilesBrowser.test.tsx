import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ChangedFile, FileDiff } from '@current-client-bindings/app'
import ChangedFilesBrowser from './ChangedFilesBrowser'
import { IgnoreWhitespaceContext } from './ignoreWhitespace'

const files = [
  new ChangedFile({ status: 'M', path: 'src/app.ts', added: 2, removed: 1 }),
  new ChangedFile({ status: '?', path: 'logo.png', binary: true }),
]

describe('ChangedFilesBrowser', () => {
  it('opens the first file at once, then the one picked', async () => {
    const loadDiff = vi.fn(() => Promise.resolve(new FileDiff({ newPath: 'logo.png', binary: true })))
    render(<ChangedFilesBrowser files={files} error={null} emptyHint="Nothing here." loadDiff={loadDiff} />)

    expect(await screen.findByText('Binary file changed.')).toBeInTheDocument()
    expect(loadDiff).toHaveBeenCalledWith(files[0], false, false)
    await userEvent.click(screen.getByRole('button', { name: /logo\.png/ }))

    await vi.waitFor(() => expect(loadDiff).toHaveBeenLastCalledWith(files[1], false, false))
  })

  it('starts from Settings’ whitespace choice, which the diff can change', async () => {
    const loadDiff = vi.fn(() => Promise.resolve(new FileDiff({ newPath: 'src/app.ts' })))
    render(
      <IgnoreWhitespaceContext.Provider value>
        <ChangedFilesBrowser files={files} error={null} emptyHint="Nothing here." loadDiff={loadDiff} />
      </IgnoreWhitespaceContext.Provider>,
    )

    await vi.waitFor(() => expect(loadDiff).toHaveBeenCalledWith(files[0], false, true))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ignore whitespace' }))
    await vi.waitFor(() => expect(loadDiff).toHaveBeenLastCalledWith(files[0], false, false))
  })

  it('lets the diff fill the pane under its toolbar', async () => {
    const line = {
      kind: 'added',
      oldLine: 0,
      newLine: 1,
      content: 'run()',
      moved: false,
      inOurs: false,
      inTheirs: false,
    }
    const diff = new FileDiff({ newPath: 'src/app.ts', hunks: [{ header: '@@ -0,0 +1 @@', raw: '', lines: [line] }] })
    const { container } = render(
      <ChangedFilesBrowser
        files={files}
        error={null}
        emptyHint="Nothing here."
        loadDiff={() => Promise.resolve(diff)}
      />,
    )

    await screen.findByText('run()')
    expect(container.querySelector('.changed-files-browser-reading > .diff-view-fill')).not.toBeNull()
  })

  it('shows the empty hint when nothing changed', () => {
    render(<ChangedFilesBrowser files={[]} error={null} emptyHint="Nothing here." loadDiff={vi.fn()} />)

    expect(screen.getByText('Nothing here.')).toBeInTheDocument()
  })
})

describe('ChangedFilesBrowser large files', () => {
  it('loads a held-back file when asked', async () => {
    const files = [new ChangedFile({ status: 'M', path: 'big.txt' })]
    const loadDiff = vi.fn((_file: ChangedFile, force: boolean) =>
      Promise.resolve(
        force ? new FileDiff({ newPath: 'big.txt' }) : new FileDiff({ tooLarge: true, sizeBytes: 3 << 20 }),
      ),
    )
    render(<ChangedFilesBrowser files={files} error={null} emptyHint="" loadDiff={loadDiff} />)

    await userEvent.click(await screen.findByRole('button', { name: 'Load anyway' }))

    expect(loadDiff).toHaveBeenLastCalledWith(files[0], true, false)
  })
})
