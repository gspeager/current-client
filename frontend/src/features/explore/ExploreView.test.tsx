import { cloneElement } from 'react'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BranchService,
  CompareService,
  DiffService,
  ExploreService,
  FileDiff,
  HistoryService,
  MapChangesInfo,
  PlatformService,
  StructureInfo,
  TagService,
  TimelineInfo,
  WorktreeService,
  type MapChangeInfo,
  type MapEditInfo,
} from '@current-client-bindings/app'
import { OpenCommitContext } from '../../lib/openCommit'
import { ReadThroughContext } from '../../lib/readThrough'
import { decodeBase64 } from '../../lib/base64'
import ExploreView from './ExploreView'
import { spanStart } from './timelineLanes'
import { renderWithDialogs } from '../../test/render'

vi.mock('../../lib/pictureFonts', () => ({ PICTURE_FONTS: [] }))

const file = (path: string, lines: number, over = {}) => ({ path, lines, binary: false, kind: '', ...over })

const FILES = [
  file('src/a.ts', 300),
  file('src/deep/b.ts', 100),
  file('src/a.test.ts', 50, { kind: 'test' }),
  file('docs/x.md', 20),
  file('package-lock.json', 7000, { kind: 'lockfile' }),
  file('logo.png', 0, { binary: true }),
]

const change = (path: string, status: string, over: Partial<MapChangeInfo> = {}): MapChangeInfo => ({
  path,
  origPath: '',
  status,
  added: 3,
  removed: 1,
  binary: false,
  kind: '',
  conflict: false,
  ...over,
})

const readThrough = vi.fn()
const openWorkingFile = vi.fn()

const view = () =>
  renderWithDialogs(
    <ReadThroughContext.Provider value={readThrough}>
      <ExploreView
        repoPath="/repo"
        currentBranch="feat"
        repoVersion={0}
        workingVersion={0}
        onOpenWorkingFile={openWorkingFile}
      />
    </ReadThroughContext.Provider>,
  )

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.mocked(ExploreService.Files).mockResolvedValue(FILES)
  vi.mocked(ExploreService.Activity).mockResolvedValue({
    files: { 'src/a.ts': { commits: [1, 4, 9, 12], last: new Date().toISOString() } },
    limit: 0,
  })
  vi.mocked(ExploreService.Changes).mockResolvedValue(new MapChangesInfo({ predicted: true, files: [] }))
  vi.mocked(TagService.ListTags).mockResolvedValue([
    { name: 'v2', sha: 'b', annotated: false, date: '2026-02-01T00:00:00Z' },
    { name: 'v1', sha: 'a', annotated: false, date: '2026-02-01T00:00:00Z' },
  ])
  vi.mocked(BranchService.ListLocal).mockResolvedValue([{ name: 'feat' }, { name: 'main' }] as never)
})

const map = () => screen.findByRole('listbox')
const focusMap = async () => {
  const el = await map()
  act(() => el.focus())
}
const tile = () => document.getElementById('code-map-tile')?.getAttribute('aria-label')
const press = (key: string, over = {}) => fireEvent.keyDown(screen.getByRole('listbox'), { key, ...over })

describe('the code', () => {
  it('leaves lockfiles and binary files out to begin with', async () => {
    view()
    await map()
    expect(screen.getByText('4 files · 470 lines')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Lockfiles' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Binary' }))
    expect(screen.getByText('6 files · 7,470 lines')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Tests' }))
    expect(screen.getByText('5 files · 7,420 lines')).toBeInTheDocument()
  })

  it('names a tile in words, by the keyboard', async () => {
    view()
    await focusMap()
    expect(tile()).toBe('src/a.ts, 300 lines, 4 commits in 90 days, changed just now')
    expect(document.getElementById('code-map-tile')).toHaveAttribute('aria-setsize', '4')
    expect(document.querySelector('.explore-facts')).toHaveTextContent('src/a.ts, 300 lines')
    press('End')
    expect(tile()).toMatch(/^docs\/x\.md, 20 lines, 0 commits in 90 days, changed earlier/)
    press('Home')
    press('ArrowRight')
    expect(tile()).not.toMatch(/^src\/a\.ts/)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Period' }), 'All')
    await focusMap()
    press('Home')
    expect(tile()).toMatch(/300 lines, 12 commits, changed/)
  })

  it("opens a file's history", async () => {
    vi.mocked(HistoryService.GetFileVersions).mockResolvedValue([])
    view()
    await focusMap()
    press('Enter')
    const history = await screen.findByRole('dialog', { name: 'File history' })
    expect(history).toHaveTextContent('src/a.ts')
  })

  it('keeps its place while focus is elsewhere', async () => {
    view()
    await focusMap()
    press('End')
    const last = tile()
    act(() => (document.activeElement as HTMLElement).blur())
    expect(tile()).toBeUndefined()
    await focusMap()
    expect(tile()).toBe(last)
  })

  it('says nothing of commits until they are read', async () => {
    vi.mocked(ExploreService.Activity).mockReturnValue(new Promise(() => undefined) as never)
    view()
    await focusMap()
    expect(tile()).toBe('src/a.ts, 300 lines')
  })

  it('opens a folder to fill the map, and goes back', async () => {
    view()
    await focusMap()
    press('Enter', { shiftKey: true })
    expect(screen.getByText('3 files · 450 lines')).toBeInTheDocument()
    const path = within(screen.getByRole('navigation', { name: 'Folder' }))
    expect(path.getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'src'])
    press('Backspace')
    expect(screen.getByText('4 files · 470 lines')).toBeInTheDocument()
  })

  it('names the folders with colors, and the steps in words', async () => {
    view()
    await map()
    const legend = within(screen.getByLabelText('Legend'))
    expect(legend.getByText('src')).toBeInTheDocument()
    expect(legend.getByText('docs')).toBeInTheDocument()
    expect(legend.getByText('None')).toBeInTheDocument()
    expect(legend.getByText('Commits in 90 days')).toBeInTheDocument()
    // Only the folders that are drawn.
    await focusMap()
    press('Enter', { shiftKey: true })
    expect(legend.getByText('src')).toBeInTheDocument()
    expect(legend.queryByText('docs')).toBeNull()
    press('Backspace')
    await userEvent.click(screen.getByRole('button', { name: 'Age' }))
    expect(legend.getByText('Last 7 days')).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Period' })).toBeNull()
  })

  it('steps through the releases, oldest first', async () => {
    view()
    await map()
    const slider = screen.getByRole('slider', { name: 'Release' })
    expect(slider).toHaveAttribute('aria-valuetext', 'Now')
    vi.mocked(ExploreService.Files).mockResolvedValue([file('src/old.ts', 10)])
    fireEvent.change(slider, { target: { value: '0' } })
    expect(slider).toHaveAttribute('aria-valuetext', 'v1')
    await waitFor(() => expect(ExploreService.Files).toHaveBeenLastCalledWith('/repo', 'refs/tags/v1'))
    expect(await screen.findByText('1 file · 10 lines')).toBeInTheDocument()
    await focusMap()
    expect(tile()).toBe('src/old.ts, 10 lines at v1')
    act(() => (document.activeElement as HTMLElement).blur())
    expect(screen.getByText('Brightness is off at a release.')).toBeInTheDocument()
    fireEvent.change(slider, { target: { value: '2' } })
    expect(await screen.findByText('4 files · 470 lines')).toBeInTheDocument()
  })

  it('says how far back commits are counted', async () => {
    vi.mocked(ExploreService.Activity).mockResolvedValue({ files: {}, limit: 20000 })
    view()
    expect(await screen.findByText('Commits are counted over the last 20,000.')).toBeInTheDocument()
  })
})

describe('changes', () => {
  const changes = async (files: MapChangeInfo[], over = {}) => {
    vi.mocked(ExploreService.Changes).mockResolvedValue(new MapChangesInfo({ predicted: true, files, ...over }))
    view()
    await map()
    await userEvent.click(screen.getByRole('button', { name: 'Changes' }))
  }
  const compare = () => screen.getByRole('combobox', { name: 'Compare' })

  it('says what happened to each file', async () => {
    await changes([
      change('src/a.ts', 'M', { added: 30 }),
      change('src/new.ts', 'A', { conflict: true, added: 20 }),
      change('src/gone.ts', 'D', { added: 0, removed: 9 }),
      change('src/to.ts', 'R', { origPath: 'src/from.ts' }),
    ])
    expect(await screen.findByText('4 files · 65 lines changed')).toBeInTheDocument()
    await focusMap()
    const said = [tile()]
    for (let i = 0; i < 3; i++) {
      press('PageDown')
      said.push(tile())
    }
    press('PageDown')
    expect(tile()).toBe(said[3])
    expect(new Set(said)).toEqual(
      new Set([
        'src/a.ts, modified, +30 -1',
        'src/new.ts, added, +20 -1, predicted to conflict',
        'src/gone.ts, deleted, +0 -9',
        'src/to.ts, renamed from src/from.ts, +3 -1',
      ]),
    )
    press('Home')
    press('Enter')
    expect(openWorkingFile).toHaveBeenCalledWith('src/a.ts')
  })

  it('compares a branch with its base, and opens it in Read through', async () => {
    await changes([change('src/a.ts', 'M')], { target: 'origin/main' })
    await userEvent.selectOptions(compare(), 'branch:feat')
    await waitFor(() =>
      expect(ExploreService.Changes).toHaveBeenLastCalledWith('/repo', { kind: 'branch', ref: 'feat' }),
    )
    expect(await screen.findByText('against origin/main')).toBeInTheDocument()
    await focusMap()
    press('Enter')
    expect(readThrough).toHaveBeenCalledWith({
      ref: 'refs/heads/feat',
      uncommitted: false,
      at: { path: 'src/a.ts', line: 0 },
    })
  })

  it('compares with a release, and opens the difference', async () => {
    vi.mocked(CompareService.GetChangedFiles).mockResolvedValue([change('src/a.ts', 'R', { origPath: 'src/was.ts' })])
    vi.mocked(DiffService.GetRenameDiff).mockResolvedValue(new FileDiff({ hunks: [] }))
    vi.mocked(DiffService.GetDependencySummary).mockResolvedValue({ available: false, changes: [] })
    vi.mocked(BranchService.ListRemote).mockResolvedValue([])
    await changes([change('src/a.ts', 'M')])
    expect(
      within(compare())
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Uncommitted changes', 'feat (current)', 'main', 'v2', 'v1', 'Choose…'])
    await userEvent.selectOptions(compare(), 'release:v1')
    await focusMap()
    press('Enter')
    await waitFor(() => expect(CompareService.GetChangedFiles).toHaveBeenCalledWith('/repo', 'v1', 'HEAD'))
    // Asked for by its new name alone, a renamed file would read as new.
    await waitFor(() =>
      expect(DiffService.GetRenameDiff).toHaveBeenCalledWith(
        '/repo',
        'src/was.ts',
        'src/a.ts',
        'v1',
        'HEAD',
        false,
        false,
      ),
    )
  })

  it('says when nothing has changed, or there is nothing to compare with', async () => {
    await changes([])
    expect(await screen.findByText('Nothing has changed.')).toBeInTheDocument()
    await userEvent.selectOptions(compare(), 'branch:feat')
    expect(await screen.findByText('This repository has no default branch to compare with.')).toBeInTheDocument()
  })

  it('keeps the folder that fills the map', async () => {
    vi.mocked(ExploreService.Changes).mockResolvedValue(
      new MapChangesInfo({ predicted: true, files: [change('src/a.ts', 'M'), change('docs/x.md', 'M')] }),
    )
    view()
    await focusMap()
    press('Enter', { shiftKey: true })
    await userEvent.click(screen.getByRole('button', { name: 'Changes' }))
    expect(await screen.findByText('1 file · 4 lines changed')).toBeInTheDocument()
  })
})

const save = async () => {
  vi.mocked(PlatformService.SaveImage).mockResolvedValue(true)
  await userEvent.click(screen.getByRole('button', { name: 'Save as image' }))
  await userEvent.click(screen.getByRole('button', { name: 'SVG' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save…' }))
  const [data, filename] = vi.mocked(PlatformService.SaveImage).mock.lastCall!
  return { svg: new TextDecoder().decode(decodeBase64(data)), filename }
}

describe('saving', () => {
  it('saves the map on screen, saying what colors it', async () => {
    view()
    await map()
    const { svg, filename } = await save()
    expect(filename).toMatch(/^repo-code-map-.*\.svg$/)
    expect(svg).toContain('>repo</text>')
    expect(svg).toContain('>Code map, commits in 90 days</text>')
    expect(svg).toContain('>a.ts</text>')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('names the comparison', async () => {
    vi.mocked(ExploreService.Changes).mockResolvedValue(
      new MapChangesInfo({ predicted: true, target: 'main', files: [change('src/a.ts', 'M')] }),
    )
    view()
    await map()
    await userEvent.click(screen.getByRole('button', { name: 'Changes' }))
    await screen.findByText('Modified')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save as image' })).toBeEnabled())
    const { svg, filename } = await save()
    expect(filename).toMatch(/^repo-changes-/)
    expect(svg).toContain('>Changes, uncommitted</text>')
    expect(svg).toContain('>Predicted to conflict</text>')
  })

  it('names what is on the map while another comparison loads', async () => {
    vi.mocked(ExploreService.Changes).mockResolvedValueOnce(
      new MapChangesInfo({ predicted: true, files: [change('src/a.ts', 'M')] }),
    )
    view()
    await map()
    await userEvent.click(screen.getByRole('button', { name: 'Changes' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save as image' })).toBeEnabled())
    vi.mocked(ExploreService.Changes).mockReturnValue(new Promise(() => {}) as never)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Compare' }), 'branch:feat')
    expect((await save()).svg).toContain('>Changes, uncommitted</text>')
  })

  it('has nothing to save without a map', async () => {
    vi.mocked(ExploreService.Files).mockResolvedValue([])
    view()
    await waitFor(() => expect(ExploreService.Files).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Save as image' })).toBeDisabled()
  })
})

describe('the structure', () => {
  it('shares the folder and what is compared with the other modes', async () => {
    vi.mocked(ExploreService.Structure).mockResolvedValue(
      new StructureInfo({ path: 'src', crumbs: [{ path: '', label: '' }], languages: ['Go'] }),
    )
    view()
    await map()
    await userEvent.click(screen.getByRole('button', { name: 'Structure' }))
    await screen.findByText(/Links are read from Go/)
    expect(ExploreService.Structure).toHaveBeenLastCalledWith('/repo', '', null)
    expect(screen.queryByRole('checkbox', { name: 'Tests' })).toBeNull()
    const compare = screen.getByRole('combobox', { name: 'Compare' })
    await userEvent.selectOptions(compare, 'release:v1')
    expect(ExploreService.Structure).toHaveBeenLastCalledWith('/repo', '', { kind: 'release', ref: 'v1' })
    await userEvent.click(screen.getByRole('button', { name: 'Changes' }))
    expect(ExploreService.Changes).toHaveBeenLastCalledWith('/repo', { kind: 'release', ref: 'v1' })
  })

  it('compares with any other point', async () => {
    vi.mocked(ExploreService.Structure).mockResolvedValue(new StructureInfo({ languages: ['Go'] }))
    view()
    await map()
    await userEvent.click(screen.getByRole('button', { name: 'Structure' }))
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Compare' }), 'other')
    await userEvent.type(await screen.findByRole('textbox', { name: 'Commit, branch or tag' }), 'abc123')
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }))
    await waitFor(() =>
      expect(ExploreService.Structure).toHaveBeenLastCalledWith('/repo', '', { kind: 'commit', ref: 'abc123' }),
    )
    expect(screen.getByRole('combobox', { name: 'Compare' })).toHaveDisplayValue('abc123')
  })
})

describe('the timeline', () => {
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
  const commit = (sha: string, hours: number, subject: string, files: [string, number][]) => ({
    sha: sha.repeat(40),
    time: hoursAgo(hours),
    subject,
    author: 0,
    files: files.map(([path, lines]) => ({ path, lines, kind: '' })),
  })
  const openCommit = vi.fn()
  const timelineView = () =>
    renderWithDialogs(
      <OpenCommitContext.Provider value={openCommit}>
        <ExploreView
          repoPath="/repo"
          currentBranch="feat"
          repoVersion={0}
          workingVersion={0}
          onOpenWorkingFile={openWorkingFile}
        />
      </OpenCommitContext.Provider>,
    )
  const toTimeline = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Timeline' }))
    return screen.findByRole('listbox', { name: 'Timeline' })
  }
  const compare = () => screen.getByRole('combobox', { name: 'Compare' })
  const active = () => document.getElementById('timeline-active')?.getAttribute('aria-label')

  beforeEach(() => {
    vi.mocked(ExploreService.Timeline).mockResolvedValue(
      new TimelineInfo({
        commits: [
          commit('b', 1, 'Second', [
            ['src/a.ts', 30],
            ['docs/x.md', 4],
          ]),
          commit('a', 3, 'First', [['src/deep/b.ts', 12]]),
        ],
        now: true,
        working: [{ path: 'docs/x.md', lines: 2, kind: '' }],
      }),
    )
  })

  it('has a lane for each author with Authors, and names them on a bubble', async () => {
    vi.mocked(ExploreService.Timeline).mockResolvedValue(
      new TimelineInfo({
        commits: [
          commit('b', 1, 'Second', [['src/a.ts', 30]]),
          { ...commit('a', 3, 'First', [['src/b.ts', 50]]), author: 1 },
        ],
        authors: [
          { name: 'Maya Chen', email: 'maya@example.com', initials: 'MC', color: '#7fb5ff' },
          { name: 'Ravi Patel', email: 'ravi@example.com', initials: 'RP', color: '#ffb57f' },
        ],
        user: -1,
      }),
    )
    timelineView()
    const chart = await toTimeline()
    await userEvent.click(screen.getByRole('button', { name: 'Authors' }))
    const lanes = within(screen.getByRole('list', { name: 'Authors' })).getAllByRole('listitem')
    expect(lanes.map((lane) => lane.textContent)).toEqual(['RPRavi Patel', 'MCMaya Chen'])
    expect(screen.queryByRole('list', { name: 'Folders' })).toBeNull()
    act(() => chart.focus())
    expect(active()).toMatch(/^Second, bbbbbbb by Maya Chen at /)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Maya Chen')
    const { svg } = await save()
    expect(svg).toContain('>Timeline by author, uncommitted</text>')
    expect(svg).toContain('>RP</text>')
    expect(svg).toContain('>Ravi Patel</text>')
  })

  it('has a lane for each folder area that changed, its name opening it', async () => {
    timelineView()
    await toTimeline()
    const lanes = within(screen.getByRole('list', { name: 'Folders' })).getAllByRole('button')
    expect(lanes.map((lane) => lane.textContent)).toEqual(['src', 'src/deep', 'docs'])
    expect(screen.getByText('2 commits · 48 lines changed')).toBeInTheDocument()
    await userEvent.click(lanes[2])
    expect(
      within(screen.getByRole('navigation', { name: 'Folder' })).getByRole('button', { name: 'docs' }),
    ).toBeDisabled()
    expect(within(screen.getByRole('list', { name: 'Folders' })).getAllByRole('button')).toHaveLength(1)
  })

  it('reads today and this week, which only it offers, and keeps the comparison for the others', async () => {
    timelineView()
    await toTimeline()
    expect(ExploreService.Timeline).toHaveBeenLastCalledWith('/repo', { kind: 'working', ref: '' })
    await userEvent.selectOptions(compare(), 'today')
    expect(ExploreService.Timeline).toHaveBeenLastCalledWith('/repo', {
      kind: 'since',
      ref: spanStart('today').toISOString(),
    })
    await userEvent.selectOptions(compare(), 'week')
    expect(ExploreService.Timeline).toHaveBeenLastCalledWith('/repo', {
      kind: 'since',
      ref: spanStart('week').toISOString(),
    })
    expect(compare()).toHaveDisplayValue('This week')
    await userEvent.click(screen.getByRole('button', { name: 'Changes' }))
    expect(screen.queryByRole('option', { name: 'Today' })).toBeNull()
    await waitFor(() => expect(ExploreService.Changes).toHaveBeenLastCalledWith('/repo', { kind: 'working', ref: '' }))
    await userEvent.click(screen.getByRole('button', { name: 'Structure' }))
    expect(compare()).toHaveDisplayValue('Not compared')
  })

  it('steps through the bubbles by the keyboard and opens a commit in History', async () => {
    timelineView()
    const chart = await toTimeline()
    act(() => chart.focus())
    expect(active()).toBe('Uncommitted changes, 2 lines in docs')
    fireEvent.keyDown(chart, { key: 'ArrowLeft' })
    expect(active()).toMatch(/^Second, bbbbbbb at .+, 34 lines in 2 folders, most in src$/)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Click to open in History')
    fireEvent.keyDown(chart, { key: 'Enter' })
    expect(openCommit).toHaveBeenCalledWith('b'.repeat(40))
    fireEvent.keyDown(chart, { key: 'Home' })
    expect(active()).toMatch(/^First/)
    fireEvent.keyDown(chart, { key: 'End' })
    fireEvent.keyDown(chart, { key: 'Enter' })
    expect(openWorkingFile).toHaveBeenCalledWith('docs/x.md')
  })

  it('says when the commits are capped, and saves the picture', async () => {
    vi.mocked(ExploreService.Timeline).mockResolvedValue(
      new TimelineInfo({ commits: [commit('c', 2, 'Only', [['src/a.ts', 5]])], limit: 5000 }),
    )
    timelineView()
    await toTimeline()
    expect(screen.getByText(/Only the latest 5,000 commits are shown/)).toBeInTheDocument()
    const { svg, filename } = await save()
    expect(filename).toMatch(/^repo-timeline-.*\.svg$/)
    expect(svg).toContain('>Timeline, uncommitted</text>')
    expect(svg).toContain('>1 commit</text>')
    expect(svg).toContain('>src</text>')
  })
})

describe('just edited', () => {
  const START = new Date('2026-05-04T12:00:00').getTime()
  const edit = (path: string, secondsAgo: number, over: Partial<MapEditInfo> = {}): MapEditInfo => ({
    path,
    written: Date.now() - secondsAgo * 1000,
    deleted: false,
    committed: false,
    lines: 40,
    binary: false,
    kind: '',
    ...over,
  })
  const clock = (offset: number) => new Date(START + offset * 1000).toLocaleTimeString()
  const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000))
  const marks = () => document.querySelectorAll('.code-map-live, .code-map-cooling')

  let version = 0
  const explore = (
    <ReadThroughContext.Provider value={readThrough}>
      <ExploreView
        repoPath="/repo"
        currentBranch="feat"
        repoVersion={0}
        workingVersion={0}
        onOpenWorkingFile={openWorkingFile}
      />
    </ReadThroughContext.Provider>
  )
  const show = async (edits: MapEditInfo[]) => {
    vi.mocked(ExploreService.Edits).mockResolvedValue(edits)
    const { rerender } = renderWithDialogs(explore)
    await pass(1)
    fireEvent.click(screen.getByRole('button', { name: 'Just edited' }))
    await pass(0)
    // The watcher saw something, so the edits are read again.
    return async (next: MapEditInfo[]) => {
      vi.mocked(ExploreService.Edits).mockResolvedValue(next)
      version++
      rerender(cloneElement(explore, {}, cloneElement(explore.props.children, { workingVersion: version })))
      await pass(0)
    }
  }
  const all = () => fireEvent.change(screen.getByRole('combobox', { name: 'Worktrees' }), { target: { value: 'all' } })

  beforeEach(() => {
    vi.useFakeTimers({ now: START })
    vi.mocked(WorktreeService.List).mockResolvedValue([{ path: '/repo' }, { path: '/two' }] as never)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const facts = () => document.querySelector('.explore-facts')
  const at = async (path: string) => {
    act(() => screen.getByRole('listbox').focus())
    press('Home')
    for (let i = 0; i < 10 && !tile()?.startsWith(`${path},`); i++) press('PageDown')
    return tile()
  }

  it('says when each file was written, edited again, deleted and out of the window', async () => {
    const change = await show([edit('src/a.ts', 20), edit('src/new.ts', 30)])
    expect(facts()).toHaveTextContent(`2 files in the last 5 minutes. Latest: src/a.ts, written ${clock(-20)}.`)
    expect(await at('src/a.ts')).toBe(`src/a.ts, 300 lines, written ${clock(-20)}`)
    // Not in HEAD, so its lines come with the edit.
    expect(await at('src/new.ts')).toBe(`src/new.ts, 40 lines, written ${clock(-30)}`)
    expect(await at('docs/x.md')).toBe('docs/x.md, 20 lines, not written in the last 5 minutes')

    await change([edit('src/a.ts', 0), edit('docs/x.md', 0, { written: 0, deleted: true })])
    expect(await at('src/a.ts')).toBe(`src/a.ts, 300 lines, written ${clock(1)}`)
    expect(await at('docs/x.md')).toBe(`docs/x.md, 20 lines, deleted ${clock(1)}`)
    for (let i = 0; i < 10; i++) await pass(31)
    expect(await at('src/a.ts')).toBe('src/a.ts, 300 lines, not written in the last 5 minutes')
  })

  it('names the worktrees a file was edited in', async () => {
    vi.mocked(ExploreService.OtherEdits).mockImplementation((() =>
      Promise.resolve([{ path: '/two', branch: 'agent', files: [edit('src/a.ts', 5)] }])) as never)
    await show([edit('src/a.ts', 20)])
    expect(ExploreService.OtherEdits).not.toHaveBeenCalled()
    all()
    await pass(0)
    expect(await at('src/a.ts')).toBe(
      `src/a.ts, 300 lines, written ${clock(-4)} in agent, written ${clock(-20)} in feat`,
    )
    expect(screen.getByLabelText('Legend')).toHaveTextContent('Worktrees that edited it')
  })

  it('says when the other worktrees could not be read', async () => {
    vi.mocked(ExploreService.OtherEdits).mockRejectedValue(new Error('Too many worktrees.'))
    await show([edit('src/a.ts', 20)])
    all()
    await pass(0)
    expect(screen.getByText('Too many worktrees.')).toBeInTheDocument()
  })

  it('has one live mark at most, on the newest file, until writing stops', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => edit(`src/f${i}.ts`, 50 - i))
    const change = await show(twenty)
    expect(marks()).toHaveLength(0)
    await change([edit('src/a.ts', 0), ...twenty])
    expect(marks()).toHaveLength(1)
    // All twenty cool within a second or so of each other.
    for (let i = 0; i < 90; i++) {
      await pass(1)
      expect(marks().length).toBeLessThanOrEqual(1)
      if (i === 12) expect(document.querySelector('.code-map-live')).toBeNull()
    }
  })

  it('fades a file that cools alone', async () => {
    await show([edit('src/a.ts', 30)])
    expect(marks()).toHaveLength(0)
    await pass(31)
    expect(document.querySelector('.code-map-cooling')).toBeInTheDocument()
  })

  it('holds still when paused, and with reduced motion', async () => {
    const change = await show([edit('src/a.ts', 0)])
    expect(marks()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    expect(marks()).toHaveLength(0)
    const reads = vi.mocked(ExploreService.Edits).mock.calls.length
    await change([edit('docs/x.md', 0)])
    await pass(400)
    expect(ExploreService.Edits).toHaveBeenCalledTimes(reads)
    expect(await at('src/a.ts')).toBe(`src/a.ts, 300 lines, written ${clock(0)}`)

    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    vi.mocked(ExploreService.Edits).mockResolvedValue([edit('docs/x.md', 0)])
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await pass(0)
    expect(await at('docs/x.md')).toContain('written')
    expect(marks()).toHaveLength(0)
  })

  it('keeps what it held in another mode, and reads again once back', async () => {
    await show([edit('src/a.ts', 20)])
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }))
    await pass(1)
    fireEvent.click(screen.getByRole('button', { name: 'Code' }))
    await pass(1)
    expect(facts()).toHaveTextContent('1 file in the last 5 minutes.')
  })

  it('leaves out of the summary what the map leaves out', async () => {
    await show([edit('package-lock.json', 1, { kind: 'lockfile' }), edit('src/a.ts', 2)])
    expect(facts()).toHaveTextContent('1 file in the last 5 minutes. Latest: src/a.ts')
    expect(marks()).toHaveLength(1)
  })

  it('judges a longer window by the time now', async () => {
    await show([edit('src/a.ts', 8 * 60)])
    await pass(35 * 60)
    fireEvent.change(screen.getByRole('combobox', { name: 'Edited in' }), { target: { value: '2' } })
    await pass(0)
    // Forty-three minutes ago is the third of the hour's steps, and nothing cools from a brighter one.
    expect(facts()).toHaveTextContent('1 file in the last 60 minutes.')
    await pass(3)
    expect(document.querySelector('.code-map-cooling')).toBeNull()
  })

  it('opens an uncommitted file in Changes, and says why it could not read', async () => {
    const change = await show([edit('src/a.ts', 20)])
    await at('src/a.ts')
    press('Enter')
    expect(openWorkingFile).toHaveBeenCalledWith('src/a.ts')
    act(() => (document.activeElement as HTMLElement).blur())
    await change([])
    expect(facts()).toHaveTextContent('Nothing written in the last 5 minutes.')
    vi.mocked(ExploreService.Edits).mockRejectedValue(new Error('no such folder'))
    await pass(31)
    expect(facts()).toHaveTextContent('no such folder')
  })
})
