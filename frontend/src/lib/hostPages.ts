import { PlatformService } from '@current-client-bindings/app'
import type { Links } from '@current-client-bindings/core/hostlink'
import { ignoreDecorativeFailure } from './errors'

// The host's pages for things in the app, built from the prefixes
// core/hostlink derived from the remote. No request is made to build one.

export function commitPage(links: Links, sha: string): string {
  return links.commit + sha
}

export function filePage(links: Links, sha: string, path: string, line?: number): string {
  const url = links.blob + sha + '/' + path.split('/').map(encodeURIComponent).join('/')
  return line ? `${url}#L${line}` : url
}

export function branchPage(links: Links, branch: string): string {
  return links.tree + branch.split('/').map(encodeURIComponent).join('/')
}

export function tagPage(links: Links, tag: string): string {
  return links.tag + encodeURIComponent(tag)
}

export function repositoryPage(links: Links): string {
  return links.project
}

// A local branch's page is its upstream's on the host; the remote name is
// not part of the branch there.
export function remoteBranchName(upstream: string, remotes: string[]): string {
  for (const remote of [...remotes].sort((a, b) => b.length - a.length)) {
    if (upstream.startsWith(remote + '/')) return upstream.slice(remote.length + 1)
  }
  return upstream
}

export const PROVIDER_LABELS: Record<string, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  gitea: 'Gitea',
  forgejo: 'Forgejo',
}

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider
}

export function hostName(links: Links): string {
  return PROVIDER_LABELS[links.style] ?? urlHost(links.root) ?? 'host'
}

export function urlHost(url: string): string | null {
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

export function openWebPage(url: string): void {
  PlatformService.OpenWebPage(url).catch(ignoreDecorativeFailure)
}
