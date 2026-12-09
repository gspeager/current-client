import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HostService, PlatformService, TrackerLinks } from '@current-client-bindings/app'
import { Links } from '@current-client-bindings/core/hostlink'
import ReferenceText from './ReferenceText'
import { IssuePanelContext } from '../../lib/issuePanel'
import { useReferenceCards } from '../../lib/useReferenceCards'
import { openProject } from '../../test/factories'

const TEXTS = ['fix: login (PROJ-12)']

const links = new Links({ issue: 'https://github.com/o/r/issues/', root: 'https://github.com/', issuePath: '/issues/' })

describe('ReferenceText', () => {
  it('opens a reference on the host without acting on the row underneath', async () => {
    vi.mocked(PlatformService.OpenWebPage).mockResolvedValue()
    const onRowClick = vi.fn()
    render(
      <div role="button" onClick={onRowClick}>
        <ReferenceText text="Fix login (#12)" links={links} />
      </div>,
    )

    const link = screen.getByRole('link', { name: '#12' })
    expect(link).toHaveAttribute('href', 'https://github.com/o/r/issues/12')
    expect(screen.getByRole('button')).toHaveTextContent('Fix login (#12)')

    await userEvent.click(link)

    expect(PlatformService.OpenWebPage).toHaveBeenCalledWith('https://github.com/o/r/issues/12')
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('opens an issue’s panel while the host is on, and a merge request on the host', async () => {
    vi.mocked(PlatformService.OpenWebPage).mockResolvedValue()
    const openIssue = vi.fn()
    render(
      <IssuePanelContext.Provider value={{ open: openIssue }}>
        <ReferenceText
          text="Fix #12 via !45"
          links={new Links({ ...links, mergeRequest: 'https://github.com/o/r/pull/' })}
        />
      </IssuePanelContext.Provider>,
    )
    await userEvent.click(screen.getByRole('link', { name: '#12' }))
    expect(openIssue).toHaveBeenCalledWith('12')
    expect(PlatformService.OpenWebPage).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('link', { name: '!45' }))
    expect(PlatformService.OpenWebPage).toHaveBeenCalledWith('https://github.com/o/r/pull/45')
  })

  it('decorates linked and plain text alike', () => {
    render(<ReferenceText text="Fix #12" links={links} render={(s) => <mark>{s}</mark>} />)

    expect(screen.getByRole('link', { name: '#12' }).querySelector('mark')).toHaveTextContent('#12')
    expect(screen.getAllByText((_, el) => el?.tagName === 'MARK' && el.textContent === 'Fix ')).toHaveLength(1)
  })
})

describe('ReferenceText hover cards', () => {
  it('shows an issue title and state from the cards, and says when none was fetched', async () => {
    render(
      <ReferenceText
        text="Fixes #4 and #9"
        links={links}
        cards={{
          '#4': { title: 'Login fails', state: 'open', known: true },
          '#9': { title: '', state: '', known: false },
        }}
      />,
    )
    await userEvent.hover(screen.getByRole('link', { name: '#4' }))
    const card = await screen.findByRole('tooltip')
    expect(card).toHaveTextContent('Login fails')
    expect(card).toHaveTextContent('open')
    await userEvent.unhover(screen.getByRole('link', { name: '#4' }))

    await userEvent.hover(screen.getByRole('link', { name: '#9' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Title not fetched')
  })

  it('opens a tracker key on its site, with the host off and no request', async () => {
    vi.mocked(PlatformService.OpenWebPage).mockResolvedValue()
    const tracker = new TrackerLinks({
      site: 'https://example.atlassian.net/',
      browse: 'https://example.atlassian.net/browse/',
      keyPattern: '(?:^|[^\\w/.-])([A-Z][A-Z0-9_]+-[1-9]\\d*)\\b',
    })
    render(
      <IssuePanelContext.Provider value={{ tracker }}>
        <ReferenceText text="fix: login (PROJ-12)" links={null} />
      </IssuePanelContext.Provider>,
    )
    await userEvent.click(screen.getByRole('link', { name: 'PROJ-12' }))
    expect(PlatformService.OpenWebPage).toHaveBeenCalledWith('https://example.atlassian.net/browse/PROJ-12')
    expect(HostService.IssueDetails).not.toHaveBeenCalled()
    expect(HostService.FetchIssueTitles).not.toHaveBeenCalled()
  })

  it('opens a tracker key in the issue panel while the tracker is read, with its title from the tracker', async () => {
    vi.mocked(HostService.FetchTrackerIssueTitles).mockResolvedValue({
      'PROJ-12': {
        number: 0,
        key: 'PROJ-12',
        title: 'Login fails',
        state: 'open',
        status: 'In Progress',
        webUrl: '',
        known: true,
      },
    })
    const openIssue = vi.fn()
    const jira = new TrackerLinks({
      site: 'https://example.atlassian.net/',
      browse: 'https://example.atlassian.net/browse/',
      keyPattern: '(?:^|[^\\w/.-])([A-Z][A-Z0-9_]+-[1-9]\\d*)\\b',
      hostName: 'example.atlassian.net',
      reading: true,
    })
    function Subject() {
      const cards = useReferenceCards('/repos/app', TEXTS, {})
      return <ReferenceText text={TEXTS[0]} links={null} cards={cards} />
    }
    render(
      <IssuePanelContext.Provider value={{ open: openIssue, tracker: jira }}>
        <Subject />
      </IssuePanelContext.Provider>,
    )
    await vi.waitFor(() => expect(HostService.FetchTrackerIssueTitles).toHaveBeenCalledWith('/repos/app', ['PROJ-12']))
    // The card says what Jira says, not the open/closed it is sorted by.
    await userEvent.hover(screen.getByRole('link', { name: 'PROJ-12' }))
    expect(await screen.findByText('In Progress')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'PROJ-12' }))
    expect(openIssue).toHaveBeenCalledWith('PROJ-12')
  })

  it('opens an OpenProject reference in the issue panel by its reference', async () => {
    const openIssue = vi.fn()
    render(
      <IssuePanelContext.Provider value={{ open: openIssue, tracker: openProject }}>
        <ReferenceText text="Fixed in OP#12" links={null} />
      </IssuePanelContext.Provider>,
    )
    const link = screen.getByRole('link', { name: 'OP#12' })
    expect(link).toHaveAttribute('href', 'https://op.example.com/work_packages/12')
    await userEvent.click(link)
    expect(openIssue).toHaveBeenCalledWith('OP#12')
  })
})
