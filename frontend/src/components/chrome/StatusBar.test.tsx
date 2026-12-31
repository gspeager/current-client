import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import {
  BranchService,
  HostInfo,
  HostService,
  PlatformService,
  ReadThroughProgress,
  ReadThroughService,
  TrackerLinks,
} from '@current-client-bindings/app'
import { ReadThroughContext } from '../../lib/readThrough'
import { IssuePanelContext } from '../../lib/issuePanel'
import StatusBar from './StatusBar'

describe('StatusBar', () => {
  const bar = (props: Partial<ComponentProps<typeof StatusBar>>) => (
    <StatusBar repoPath="/repos/app" repoVersion={0} gitVersion="2.47.0" {...props} />
  )

  it('says Ready until an action reports its result', () => {
    const { rerender } = render(bar({}))
    expect(screen.getByRole('status')).toHaveTextContent('Ready')

    rerender(bar({ result: { text: 'Pushed main to origin/main' } }))
    expect(screen.getByRole('status')).toHaveTextContent('Pushed main to origin/main')
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('offers Undo only for a result that can be undone', async () => {
    const onUndo = vi.fn()
    render(bar({ result: { text: 'Committed fix', undoable: true }, onUndo }))
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onUndo).toHaveBeenCalledOnce()
  })

  it('puts an operation in progress ahead of the last result', () => {
    render(bar({ operation: 'merge', result: { text: 'Pulled', undoable: true }, onUndo: vi.fn() }))
    expect(screen.getByRole('status')).toHaveTextContent('in progress')
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('shows which API host integration is on for, when it was last asked, and opens Settings', async () => {
    vi.mocked(PlatformService.AppVersion).mockResolvedValue('0.1.0')
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'main', upstream: '' } as never)
    const onOpenSettings = vi.fn()
    const integration = {
      host: new HostInfo({
        hostname: 'github.com',
        provider: 'github',
        apiUrl: 'https://api.github.com',
        enabled: true,
      }),
      apiHost: 'api.github.com',
      status: { lastRequest: null, inFlight: false, remaining: 0, limit: 0, resetAt: null },
    }

    render(
      <StatusBar
        repoPath="/repos/app"
        repoVersion={0}
        gitVersion="2.47.0"
        integration={integration}
        onOpenSettings={onOpenSettings}
      />,
    )

    const indicator = await screen.findByRole('button', { name: 'api.github.com, integration on' })
    expect(indicator).toHaveTextContent(/^api\.github\.com$/)
    expect(indicator.title).toContain('no requests yet')
    await userEvent.click(indicator)
    expect(onOpenSettings).toHaveBeenCalledWith('Network')
  })

  it('shows the budget the host last reported', async () => {
    vi.mocked(PlatformService.AppVersion).mockResolvedValue('0.1.0')
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'main', upstream: '' } as never)
    const integration = {
      host: new HostInfo({
        hostname: 'github.com',
        provider: 'github',
        apiUrl: 'https://api.github.com',
        enabled: true,
      }),
      apiHost: 'api.github.com',
      status: { lastRequest: new Date().toISOString(), inFlight: false, remaining: 42, limit: 60, resetAt: null },
    }

    render(<StatusBar repoPath="/repos/app" repoVersion={0} gitVersion="2.47.0" integration={integration} />)

    const indicator = await screen.findByRole('button', { name: /api\.github\.com/ })
    expect(indicator.title).toContain('42 of 60 requests left · last request just now')
  })

  it('says when a spent budget resets', async () => {
    vi.mocked(PlatformService.AppVersion).mockResolvedValue('0.1.0')
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'main', upstream: '' } as never)
    const resetAt = new Date(Date.now() + 1800_000)
    const integration = {
      host: new HostInfo({
        hostname: 'github.com',
        provider: 'github',
        apiUrl: 'https://api.github.com',
        enabled: true,
      }),
      apiHost: 'api.github.com',
      status: { lastRequest: null, inFlight: false, remaining: 0, limit: 60, resetAt: resetAt.toISOString() },
    }

    render(<StatusBar repoPath="/repos/app" repoVersion={0} gitVersion="2.47.0" integration={integration} />)

    const indicator = await screen.findByRole('button', { name: /api\.github\.com/ })
    expect(indicator.title).toContain(
      `0 of 60 requests left · resets at ${resetAt.toLocaleTimeString([], { timeStyle: 'short' })} · no requests yet`,
    )
  })

  it('shows nothing about hosts while integration is off', async () => {
    vi.mocked(PlatformService.AppVersion).mockResolvedValue('0.1.0')
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'main', upstream: '' } as never)

    render(<StatusBar repoPath="/repos/app" repoVersion={0} gitVersion="2.47.0" />)

    expect(await screen.findByText('Current Client 0.1.0')).toBeInTheDocument()
    expect(screen.getByText('git 2.47.0')).toBeInTheDocument()
    expect(screen.queryByText('API on')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /integration on/ })).not.toBeInTheDocument()
  })

  it('says where HEAD is when it is detached', async () => {
    vi.mocked(PlatformService.AppVersion).mockResolvedValue('0.1.0')
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'HEAD', detachedAt: 'abc1234' } as never)

    render(<StatusBar repoPath="/repos/app" repoVersion={0} gitVersion="2.47.0" />)

    expect(await screen.findByText('HEAD detached at abc1234')).toBeInTheDocument()
  })

  it('shows the repository name, with the path (~ for home) on hover, and copies the full path', async () => {
    vi.mocked(PlatformService.HomeDir).mockResolvedValue('/Users/sam')
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })

    render(<StatusBar repoPath="/Users/sam/projects/acme" repoVersion={0} gitVersion="2.47.0" />)

    const path = await screen.findByRole('button', { name: 'Copy /Users/sam/projects/acme' })
    expect(path).toHaveTextContent('acme')
    await vi.waitFor(() => expect(path).toHaveAttribute('title', '~/projects/acme'))
    await userEvent.click(path)
    expect(writeText).toHaveBeenCalledWith('/Users/sam/projects/acme')
    expect(await screen.findByText('Copied')).toBeInTheDocument()
  })

  it('says when the repository was last fetched', async () => {
    const { rerender } = render(<StatusBar repoPath="/repos/app" repoVersion={0} gitVersion="2.47.0" />)
    expect(screen.getByText('not fetched yet')).toBeInTheDocument()

    rerender(
      <StatusBar
        repoPath="/repos/app"
        repoVersion={0}
        gitVersion="2.47.0"
        lastFetchedAt={new Date(Date.now() - 2 * 60 * 1000)}
      />,
    )
    expect(screen.getByText('fetched 2m ago')).toBeInTheDocument()
  })

  it("opens this session's connections from when it was last fetched", async () => {
    const onOpenSettings = vi.fn()
    render(<StatusBar repoPath="/repos/app" repoVersion={0} gitVersion="2.47.0" onOpenSettings={onOpenSettings} />)
    await userEvent.click(screen.getByRole('button', { name: 'not fetched yet' }))
    expect(onOpenSettings).toHaveBeenCalledWith('Network')
  })

  it('says Offline is on and opens where to turn it off', async () => {
    const onOpenSettings = vi.fn()
    render(
      <StatusBar repoPath="/repos/app" repoVersion={0} gitVersion="2.47.0" offline onOpenSettings={onOpenSettings} />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Offline' }))
    expect(onOpenSettings).toHaveBeenCalledWith('Network')
  })

  it('names the issue tracker while its integration is on', async () => {
    vi.mocked(PlatformService.AppVersion).mockResolvedValue('0.1.0')
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'main', upstream: '' } as never)
    vi.mocked(HostService.Status).mockResolvedValue({
      lastRequest: null,
      inFlight: false,
      remaining: 0,
      limit: 0,
      resetAt: null,
    })
    const jira = new TrackerLinks({
      site: 'https://example.atlassian.net/',
      browse: 'https://example.atlassian.net/browse/',
      keyPattern: '(?:^|[^\\w/.-])([A-Z][A-Z0-9_]+-[1-9]\\d*)\\b',
      hostName: 'example.atlassian.net',
      reading: true,
    })
    render(
      <IssuePanelContext.Provider value={{ tracker: jira }}>
        <StatusBar repoPath="/repos/app" repoVersion={0} gitVersion="2.47.0" />
      </IssuePanelContext.Provider>,
    )
    const item = await screen.findByRole('button', { name: 'example.atlassian.net, integration on' })
    expect(item.title).toMatch(/^Integration is on for the issue tracker example\.atlassian\.net\./)
    expect(item.title).toContain('no requests yet')
    expect(HostService.Status).toHaveBeenCalledWith('example.atlassian.net')
  })

  it('says how much of the current branch has been read, and opens its Read through', async () => {
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'feat', upstream: '' } as never)
    vi.mocked(ReadThroughService.Progress).mockResolvedValue(
      new ReadThroughProgress({ name: 'feat', target: 'main', committed: true, files: 5, read: 2 }),
    )
    const readThrough = vi.fn()
    render(<ReadThroughContext.Provider value={readThrough}>{bar({})}</ReadThroughContext.Provider>)
    await userEvent.click(await screen.findByRole('button', { name: '2 of 5 files read' }))
    expect(readThrough).toHaveBeenCalledWith({ ref: 'refs/heads/feat' })
    expect(vi.mocked(ReadThroughService.Progress).mock.calls[0][1]).toMatchObject({
      ref: 'refs/heads/feat',
      uncommitted: true,
    })
  })

  it('leaves it out when the branch has no commits of its own', async () => {
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'main', upstream: '' } as never)
    vi.mocked(ReadThroughService.Progress).mockResolvedValue(
      new ReadThroughProgress({ name: 'main', target: 'main', committed: false, files: 2 }),
    )
    render(bar({}))
    await screen.findByText('main')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByRole('button', { name: /read$/ })).not.toBeInTheDocument()
  })
})
