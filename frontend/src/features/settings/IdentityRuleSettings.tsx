import { useState } from 'react'
import { IdentityService } from '@current-client-bindings/app'
import { errorMessage } from '../../lib/errors'
import { identityChanged } from '../../lib/identities'
import { baseName } from '../../lib/paths'
import { useAsyncData } from '../../lib/useAsyncData'
import { useDialogs } from '../../lib/useDialogs'
import SettingsRow from './SettingsRow'
import './settings.scss'
import './IdentitySettings.scss'

interface IdentityRuleSettingsProps {
  // The open repositories, to say which each rule matches.
  repoPaths: string[]
}

function IdentityRuleSettings({ repoPaths }: IdentityRuleSettingsProps) {
  const dialogs = useDialogs()
  const [version, setVersion] = useState(0)
  const [rule, setRule] = useState({ pattern: '', name: '', email: '' })
  const [error, setError] = useState<string | null>(null)
  const { data } = useAsyncData(() => IdentityService.IdentityRules(repoPaths), [repoPaths], {
    refreshKey: version,
  })

  const run = (action: Promise<unknown>, after?: () => void) =>
    action
      .then(() => {
        setError(null)
        after?.()
        identityChanged()
        setVersion((v) => v + 1)
      })
      .catch((err: unknown) => setError(errorMessage(err)))

  const add = () => run(IdentityService.AddIdentityRule(rule), () => setRule({ pattern: '', name: '', email: '' }))

  const write = async (pattern: string) => {
    try {
      const lines = await IdentityService.IdentityRuleLines(pattern)
      const ok = await dialogs.confirm({
        title: "Write to Git's global config",
        message:
          'Adds these lines to the global config and writes the file they include. Git then commits as this identity in matching repositories, in the terminal too. Removing the rule takes them out.',
        command: lines,
        confirmLabel: 'Write',
      })
      if (ok) await run(IdentityService.WriteIdentityRule(pattern))
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const remove = async (pattern: string, written: boolean) => {
    const ok =
      !written ||
      (await dialogs.confirm({
        title: 'Remove rule',
        message: "Its lines come out of Git's global config, and the file they include is deleted.",
        confirmLabel: 'Remove',
        destructive: true,
      }))
    if (ok) await run(IdentityService.RemoveIdentityRule(pattern))
  }

  const set = (key: keyof typeof rule) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setRule({ ...rule, [key]: e.target.value })

  return (
    <SettingsRow
      label="Identity by remote"
      hint="The name and email to commit as where a remote matches a host, such as gitlab.example.com, or a host and path, such as github.com/acme/*. Where two match, the later one applies, as in Git. Matched on this computer against the remotes' addresses."
      error={error}
      stacked
    >
      {data && data.rules.length > 0 && (
        <ul className="settings-identity-rules">
          {data.rules.map((r) => (
            <li key={r.pattern}>
              <span className="settings-identity-rule">
                <span className="settings-identity-pattern">{r.pattern}</span>
                <span className="settings-field-text">{r.name}</span>
                <span className="settings-identity-email">{r.email}</span>
              </span>
              <span className="settings-hint">
                {r.repos.length > 0 ? `Matches ${r.repos.map(baseName).join(', ')}.` : 'No open repository matches.'}{' '}
                {r.written && 'Written to Git.'}
              </span>
              <span className="settings-actions">
                {!r.written && (
                  <button
                    type="button"
                    className="settings-button"
                    disabled={!data.gitIncludes}
                    aria-label={`Write ${r.pattern} to Git…`}
                    onClick={() => void write(r.pattern)}
                  >
                    Write to Git…
                  </button>
                )}
                <button
                  type="button"
                  className="settings-button"
                  aria-label={`Remove ${r.pattern}`}
                  onClick={() => void remove(r.pattern, r.written)}
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {data && !data.gitIncludes && (
        <p className="settings-hint">
          Writing a rule to Git needs Git 2.36 or later. Until then rules are checked in the app only.
        </p>
      )}
      <div className="settings-identity-fields">
        <input
          className="settings-field"
          aria-label="Remote"
          placeholder="Host or host/path"
          value={rule.pattern}
          onChange={set('pattern')}
        />
        <input
          className="settings-field settings-field-text"
          aria-label="Rule name"
          placeholder="Name (optional)"
          value={rule.name}
          onChange={set('name')}
        />
        <input
          className="settings-field"
          aria-label="Rule email"
          placeholder="Email"
          value={rule.email}
          onChange={set('email')}
        />
        <button
          type="button"
          className="settings-button"
          onClick={() => void add()}
          disabled={rule.pattern.trim() === '' || rule.email.trim() === ''}
        >
          Add
        </button>
      </div>
    </SettingsRow>
  )
}

export default IdentityRuleSettings
