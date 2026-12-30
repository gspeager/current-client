import clsx from 'clsx'
import BranchPill from '../../components/git/BranchPill'
import { useRef, useState } from 'react'
import { Monitor, Moon, Rows3, Rows4, Sun } from 'lucide-react'
import { System } from '@wailsio/runtime'
import { PlatformService, SettingsService } from '@current-client-bindings/app'
import SegmentedControl from '../../components/controls/SegmentedControl'
import Switch from '../../components/forms/Switch'
import { errorMessage } from '../../lib/errors'
import { LANE_THEME_NAMES, LANE_THEMES, toLaneThemeName, type LaneThemeName } from '../../lib/laneColor'
import type { useSettings } from './useSettings'
import ConnectionsSection from './ConnectionsSection'
import DiagnosticsSection from './DiagnosticsSection'
import GitSettingsSection from './GitSettingsSection'
import TerminalCommandRow from './TerminalCommandRow'
import UpdateSection from './UpdateSection'
import IdentityColorSettings from './IdentityColorSettings'
import IdentitySettings from './IdentitySettings'
import IdentityRuleSettings from './IdentityRuleSettings'
import IntegrationsSection from './IntegrationsSection'
import TrackersSection from './TrackersSection'
import Modal from '../../components/chrome/Modal'
import PathSettingRow from './PathSettingRow'
import RiskRuleSettings from './RiskRuleSettings'
import SettingsRow, { SettingsGroup, SettingsSectionContext } from './SettingsRow'
import './settings.scss'
import './SettingsPanel.scss'

const LANE_THEME_LABELS: Record<LaneThemeName, string> = {
  default: 'Default',
  vivid: 'Vivid',
  muted: 'Muted',
}

const AUTO_FETCH_OPTIONS = [
  { minutes: 0, label: 'Off' },
  { minutes: 5, label: 'Every 5 minutes' },
  { minutes: 15, label: 'Every 15 minutes' },
  { minutes: 30, label: 'Every 30 minutes' },
  { minutes: 60, label: 'Every hour' },
]

interface SettingsPanelProps {
  settings: ReturnType<typeof useSettings>
  repoPath?: string | null
  repoPaths?: string[]
  // false in a build made without host integration; the group is then absent.
  hostIntegration?: boolean
  // false when an embedding app has its own releases page and version.
  updateCheck?: boolean
  textSize?: boolean
  // The group to open on, such as from the palette.
  initialGroup?: string | null
  onClose: () => void
  onHostsChanged?: () => void
}

export function settingsGroups(hostIntegration: boolean): string[] {
  return [
    'Appearance',
    'Git',
    'Tools and folders',
    'Diff',
    'Network',
    ...(hostIntegration ? ['Integrations'] : []),
    'Identity colors',
    'Support',
  ]
}

const PREVIEW_ROWS = [
  { branch: 'main', subject: 'Release the yearly plan' },
  { branch: 'feature/search', subject: 'Search commits by author' },
  { branch: 'fix/login', subject: 'Keep the session after sign-in' },
]

const TEXT_SIZES = [100, 110, 125, 150, 175, 200]

// The lane colors and density in effect, on rows like History's.
function AppearancePreview({ colors }: { colors: readonly string[] }) {
  return (
    <div className="settings-preview" aria-hidden="true">
      {PREVIEW_ROWS.map(({ branch, subject }, i) => (
        <div key={branch} className="settings-preview-row">
          <BranchPill name={branch} color={colors[i % colors.length]} />
          <span>{subject}</span>
        </div>
      ))}
    </div>
  )
}

const NO_REPOS: string[] = []

function SettingsPanel({
  settings,
  repoPath = null,
  repoPaths = NO_REPOS,
  hostIntegration = true,
  updateCheck = true,
  textSize = false,
  initialGroup = null,
  onClose,
  onHostsChanged,
}: SettingsPanelProps) {
  const {
    settings: values,
    error,
    setTheme,
    setGitExecutablePath,
    setDefaultRepoLocation,
    setDiffIgnoreWhitespaceDefault,
    setEditorPath,
    setAutoFetchIntervalMinutes,
    setLaneColorTheme,
    setDensity,
    setTextSize,
    setHistoryCommitSizes,
    setHistoryHideWorktrees,
    setDisableConventionalCommits,
    setPruneOnFetch,
    setOffline,
    setPreviewEveryPush,
    setRiskRulesOff,
    setSnapshotLimit,
    setTerminalShell,
  } = settings
  const [gitPathError, setGitPathError] = useState<string | null>(null)
  const [editorPathError, setEditorPathError] = useState<string | null>(null)
  const [identityVersion, setIdentityVersion] = useState(0)
  const [section, setSection] = useState(initialGroup ?? 'Appearance')
  const groups = settingsGroups(hostIntegration)
  const body = useRef<HTMLDivElement>(null)

  // Picks a file or folder, then saves it; an empty choice (dialog cancelled) does nothing.
  const choosePath =
    (pick: () => Promise<string>, save: (path: string) => Promise<void> | void, setError: (e: string | null) => void) =>
    () => {
      pick()
        .then((path) => {
          if (!path) return
          setError(null)
          return save(path)
        })
        .catch((err: unknown) => setError(errorMessage(err)))
    }

  const resetPath = (save: (path: string) => Promise<void>, setError: (e: string | null) => void) => () => {
    setError(null)
    save('').catch((err: unknown) => setError(errorMessage(err)))
  }

  if (!values) {
    return null
  }

  const activeLaneTheme = toLaneThemeName(values.laneColorTheme)

  return (
    <Modal title="Settings" onClose={onClose} className="settings-panel">
      <div className="settings-layout">
        <nav className="settings-rail" aria-label="Settings sections">
          {groups.map((title) => (
            <button
              key={title}
              type="button"
              className={clsx('settings-rail-item', title === section && 'settings-rail-item-active')}
              aria-current={title === section ? 'true' : undefined}
              onClick={() => {
                setSection(title)
                if (body.current) body.current.scrollTop = 0
              }}
            >
              {title}
            </button>
          ))}
        </nav>
        <div ref={body} className="settings-body">
          {error && <p className="settings-error">{error}</p>}
          {values.policyError && (
            <p className="settings-error" role="alert">
              The organization policy can’t be read, so its limits aren’t in effect. {values.policyError}
            </p>
          )}

          <SettingsSectionContext.Provider value={section}>
            <SettingsGroup title="Appearance">
              <SettingsRow label="Theme" hint="System follows the operating system's light or dark setting.">
                <SegmentedControl
                  label="Theme"
                  value={values.theme}
                  onChange={setTheme}
                  options={[
                    { value: 'system', label: 'System', icon: Monitor },
                    { value: 'dark', label: 'Dark', icon: Moon },
                    { value: 'light', label: 'Light', icon: Sun },
                  ]}
                />
              </SettingsRow>
              {textSize && (
                <SettingsRow
                  label="Text size"
                  hint="Enlarges the whole window. Views fold as they do in a narrower one."
                >
                  <select
                    className="settings-field"
                    aria-label="Text size"
                    value={values.textSize || 100}
                    onChange={(e) => setTextSize(Number(e.target.value))}
                  >
                    {TEXT_SIZES.map((size) => (
                      <option key={size} value={size}>
                        {size}%
                      </option>
                    ))}
                  </select>
                </SettingsRow>
              )}
              <SettingsRow label="Density" hint="How tightly History, the file list and the sidebar pack their rows.">
                <SegmentedControl
                  label="Density"
                  value={values.density}
                  onChange={setDensity}
                  options={[
                    { value: 'comfortable', label: 'Comfortable', icon: Rows3 },
                    { value: 'compact', label: 'Compact', icon: Rows4 },
                  ]}
                />
              </SettingsRow>
              <SettingsRow
                label="Commit sizes"
                hint="A bar on each commit in History for the lines it added and removed, where the list has room."
              >
                <Switch checked={values.historyCommitSizes} onChange={setHistoryCommitSizes} ariaLabel="Commit sizes" />
              </SettingsRow>
              <SettingsRow
                label="Changes in other worktrees"
                hint="A row in History for each of the repository’s other worktrees with uncommitted changes."
              >
                <Switch
                  checked={!values.historyHideWorktrees}
                  onChange={(on) => setHistoryHideWorktrees(!on)}
                  ariaLabel="Changes in other worktrees"
                />
              </SettingsRow>
              <SettingsRow label="Lane colors" hint="Branch colors in the commit graph, branch pills and sidebar dots.">
                <select
                  className="settings-field"
                  value={activeLaneTheme}
                  onChange={(e) => setLaneColorTheme(e.target.value)}
                  aria-label="Lane colors"
                >
                  {LANE_THEME_NAMES.map((name) => (
                    <option key={name} value={name}>
                      {LANE_THEME_LABELS[name]}
                    </option>
                  ))}
                </select>
                <div className="settings-lane-swatches" aria-hidden="true">
                  {LANE_THEMES[activeLaneTheme].map((color) => (
                    <span key={color} className="settings-lane-swatch" style={{ background: color }} />
                  ))}
                </div>
              </SettingsRow>
              <AppearancePreview colors={LANE_THEMES[activeLaneTheme]} />
            </SettingsGroup>

            <SettingsGroup title="Git">
              <IdentitySettings onSaved={() => setIdentityVersion((version) => version + 1)} />
              <IdentityRuleSettings repoPaths={repoPaths} />
              <PathSettingRow
                label="Git executable"
                hint="Git 2.23 or newer."
                path={values.gitExecutablePath}
                fallback="Found on PATH"
                error={gitPathError}
                onChoose={choosePath(SettingsService.PickGitExecutable, setGitExecutablePath, setGitPathError)}
                onReset={resetPath(setGitExecutablePath, setGitPathError)}
                resetLabel="Use PATH"
              />
              <SettingsRow
                label="Conventional Commits"
                hint="Adds the type picker to the commit form. History still shows types in repositories that use the format."
              >
                <Switch
                  checked={!values.disableConventionalCommits}
                  onChange={(on) => setDisableConventionalCommits(!on)}
                  ariaLabel="Conventional Commits"
                />
              </SettingsRow>
              <SettingsRow
                label="Snapshots kept"
                hint="Taken before a discard, checkout, stash or hard reset, and listed in Recover. Per repository, kept on this computer, and never pushed."
              >
                <select
                  className="settings-field"
                  value={values.snapshotLimit}
                  onChange={(e) => setSnapshotLimit(Number(e.target.value))}
                  aria-label="Snapshots kept"
                >
                  {[10, 25, 50, 100, 200].map((count) => (
                    <option key={count} value={count}>
                      {count}
                    </option>
                  ))}
                </select>
              </SettingsRow>
              <RiskRuleSettings off={values.riskRulesOff ?? []} onChange={setRiskRulesOff} />
              {repoPath && <GitSettingsSection repoPath={repoPath} refreshKey={identityVersion} />}
            </SettingsGroup>

            <SettingsGroup title="Tools and folders">
              <PathSettingRow
                label="Editor"
                hint="Opened by Open in Editor."
                path={values.editorPath}
                fallback="VS Code (code, on PATH)"
                error={editorPathError}
                onChoose={choosePath(SettingsService.PickEditorExecutable, setEditorPath, setEditorPathError)}
                onReset={resetPath(setEditorPath, setEditorPathError)}
                resetLabel="Use default"
              />
              {System.IsWindows() && !values.localCommandsOff && (
                <SettingsRow label="Terminal shell" hint="What the terminal panel runs. New shells use it.">
                  <select
                    className="settings-field"
                    value={values.terminalShell}
                    onChange={(e) => setTerminalShell(e.target.value)}
                    aria-label="Terminal shell"
                  >
                    <option value="">PowerShell</option>
                    <option value="git-bash">Git Bash</option>
                    <option value="cmd">Command Prompt</option>
                  </select>
                </SettingsRow>
              )}
              <PathSettingRow
                label="Default repository location"
                hint="Where the Open and Clone dialogs start."
                path={values.defaultRepoLocation}
                fallback="Not set"
                onChoose={choosePath(SettingsService.PickDefaultRepoLocation, setDefaultRepoLocation, () => undefined)}
              />
              <TerminalCommandRow />
            </SettingsGroup>

            <SettingsGroup title="Diff">
              <SettingsRow label="Ignore whitespace" hint="The default for new diffs; each diff can still switch it.">
                <Switch
                  checked={values.diffIgnoreWhitespaceDefault}
                  onChange={setDiffIgnoreWhitespaceDefault}
                  ariaLabel="Ignore whitespace"
                />
              </SettingsRow>
            </SettingsGroup>

            <SettingsGroup title="Network">
              <SettingsRow
                label="Offline"
                hint={
                  values.offlineManaged
                    ? 'Managed by organization policy.'
                    : "Refuses the app's connections: fetch, pull, push and clone, host and tracker APIs, and Check for updates. A remote on disk still works. The terminal panel, tasks and Git hooks aren't stopped."
                }
              >
                <Switch
                  checked={values.offline}
                  onChange={setOffline}
                  ariaLabel="Offline"
                  disabled={values.offlineManaged}
                />
              </SettingsRow>
              <SettingsRow
                label="Prune on fetch"
                hint="Fetch also forgets remote branches that are gone from the remote. Fetch and prune in the header's Fetch menu does it once."
              >
                <Switch checked={values.pruneOnFetch} onChange={setPruneOnFetch} ariaLabel="Prune on fetch" />
              </SettingsRow>
              <SettingsRow
                label="Preview every push"
                hint="Before a push, shows what goes: its commits, files, largest files, tags and where to. Off, the preview shows only for a force-push, a new branch, tags or something worth a second look."
              >
                <Switch
                  checked={values.previewEveryPush}
                  onChange={setPreviewEveryPush}
                  ariaLabel="Preview every push"
                />
              </SettingsRow>
              <SettingsRow
                label="Background fetch"
                hint={
                  values.autoFetchManaged
                    ? 'Managed by organization policy.'
                    : 'Off by default. When off, a remote is only contacted on an explicit fetch, pull or push.'
                }
              >
                <select
                  className="settings-field"
                  value={values.autoFetchIntervalMinutes}
                  onChange={(e) => setAutoFetchIntervalMinutes(Number(e.target.value))}
                  aria-label="Background fetch"
                  disabled={values.autoFetchManaged}
                >
                  {AUTO_FETCH_OPTIONS.map((o) => (
                    <option key={o.minutes} value={o.minutes}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </SettingsRow>
              <ConnectionsSection />
            </SettingsGroup>

            {hostIntegration && (
              <SettingsGroup title="Integrations">
                <IntegrationsSection repoPath={repoPath} onChanged={onHostsChanged} />
                <TrackersSection repoPath={repoPath} onChanged={onHostsChanged} />
              </SettingsGroup>
            )}

            <SettingsGroup title="Identity colors">
              <IdentityColorSettings />
            </SettingsGroup>

            <SettingsGroup title="Support">
              {values.hasGuide && (
                <SettingsRow
                  label="User guide"
                  hint="Every view and how to use it. Built into the app, so it opens without a connection."
                >
                  <button type="button" className="settings-button" onClick={() => void PlatformService.OpenGuide()}>
                    Open guide
                  </button>
                </SettingsRow>
              )}
              {updateCheck && <UpdateSection />}
              <DiagnosticsSection />
            </SettingsGroup>
          </SettingsSectionContext.Provider>
        </div>
      </div>
    </Modal>
  )
}

export default SettingsPanel
