import { useEffect } from 'react'
import { useEventCallback } from 'usehooks-ts'
import { HostService } from '@current-client-bindings/app'
import { changeNoun } from '../../lib/changeNoun'
import { useDialogs } from '../../lib/useDialogs'
import { providerLabel } from './IntegrationsSection'

// Asks once per host, when a repository on it is opened, whether to turn its
// integration on. Finding the host reads the remote URL only; nothing is
// contacted until the answer is Enable, and "Not now" is remembered.
export function useHostPrompt(repoPath: string | null, onChanged: () => void) {
  const dialogs = useDialogs()
  const changed = useEventCallback(onChanged)
  useEffect(() => {
    if (!repoPath) return
    let cancelled = false
    HostService.Detect(repoPath)
      .then(async (hosts) => {
        const host = hosts.find((h) => !h.enabled && !h.dismissed && !h.managed)
        if (!host || cancelled) return
        const provider = providerLabel(host.provider)
        const enable = await dialogs.confirm({
          title: `Turn on ${provider} integration?`,
          message: `Turns on ${provider} integration for ${host.hostname}. Current Client calls its API only when ${changeNoun(host.provider)}s are opened or refreshed. Nothing is sent until then.`,
          confirmLabel: 'Enable',
          cancelLabel: 'Not now',
        })
        await (enable ? HostService.SetEnabled(host.hostname, true) : HostService.Dismiss(host.hostname))
        changed()
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [repoPath, dialogs, changed])
}
