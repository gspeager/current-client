import { createLucideIcon, ExternalLink, type LucideIcon } from 'lucide-react'
import { siForgejo, siGitea, siGithub, siGitlab, siJira, siOpenproject } from 'simple-icons'
import type { TrackerLinks } from '@current-client-bindings/app'
import type { Links } from '@current-client-bindings/core/hostlink'
import { trackerProvider } from '../../lib/hostReferences'
import { useHostLinks } from '../../lib/useHostLinks'

// Simple Icons fill the whole 24px box, where Lucide's line icons keep 2px
// clear, so each logo is drawn into the same 20px to sit at the same size.
const logo = (name: string, d: string) =>
  createLucideIcon(name, [
    ['path', { d, fill: 'currentColor', stroke: 'none', transform: 'translate(2 2) scale(0.8333)', key: name }],
  ])

const LOGOS: Record<string, LucideIcon> = {
  github: logo('github', siGithub.path),
  gitlab: logo('gitlab', siGitlab.path),
  gitea: logo('gitea', siGitea.path),
  forgejo: logo('forgejo', siForgejo.path),
  jira: logo('jira', siJira.path),
  openproject: logo('openproject', siOpenproject.path),
}

// The logo of the host a link opens, in the text's color; a host without
// one keeps the external-link icon.
export const hostLogo = (provider: string | undefined): LucideIcon => (provider && LOGOS[provider]) || ExternalLink

// Numbered issues are the repository host's; keys like PROJ-12 or OP#12 are
// the tracker's.
export const issueProvider = (key: string, links: Links | null, tracker: TrackerLinks | null): string | undefined =>
  /^#?\d+$/.test(key) ? links?.style : tracker ? trackerProvider(tracker) : 'jira'

export const useHostLogo = (repoPath: string): LucideIcon => hostLogo(useHostLinks(repoPath)?.style)
