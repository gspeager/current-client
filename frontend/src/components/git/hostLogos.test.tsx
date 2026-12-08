import { render, screen } from '@testing-library/react'
import { ExternalLink } from 'lucide-react'
import { TrackerLinks } from '@current-client-bindings/app'
import { Links, Style } from '@current-client-bindings/core/hostlink'
import ReferenceText from './ReferenceText'
import { hostLogo, issueProvider } from './hostLogos'
import { IssuePanelContext } from '../../lib/issuePanel'
import { openProject } from '../../test/factories'

const github = new Links({ issue: 'https://github.com/o/r/issues/', style: Style.GitHub })

describe('host logos', () => {
  it('has one for each host and tracker, and the external-link icon for the rest', () => {
    for (const provider of ['github', 'gitlab', 'gitea', 'forgejo', 'jira', 'openproject'])
      expect(hostLogo(provider)).not.toBe(ExternalLink)
    expect(hostLogo('bitbucket')).toBe(ExternalLink)
    expect(hostLogo(undefined)).toBe(ExternalLink)
  })

  it('reads numbered issues as the host’s and keys as the tracker’s', () => {
    expect(issueProvider('18', github, openProject)).toBe('github')
    expect(issueProvider('#18', github, null)).toBe('github')
    expect(issueProvider('WEB-57', github, null)).toBe('jira')
    expect(issueProvider('OP#57', github, openProject)).toBe('openproject')
    expect(issueProvider('18', null, null)).toBeUndefined()
  })

  it('puts the logo before a reference, kept out of its name', () => {
    const tracker = new TrackerLinks({
      browse: 'https://acme.atlassian.net/browse/',
      keyPattern: '(?:^|[^\\w/.-])([A-Z][A-Z0-9_]+-[1-9]\\d*)\\b',
    })
    render(
      <IssuePanelContext.Provider value={{ tracker }}>
        <ReferenceText text="Fix #12 for WEB-57" links={github} />
      </IssuePanelContext.Provider>,
    )
    for (const name of ['#12', 'WEB-57']) {
      const link = screen.getByRole('link', { name })
      expect(link.querySelector('svg.reference-logo')).toHaveAttribute('aria-hidden', 'true')
    }
  })
})
