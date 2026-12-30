import { useEffect, useMemo, useState } from 'react'
import { Window } from '@wailsio/runtime'
import { PlatformService, Settings, SettingsService } from '@current-client-bindings/app'
import { useCurrentClientRoot } from '../../lib/currentClientRoot'
import { errorMessage } from '../../lib/errors'

function systemPrefersLight(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false
}

// titleBar is false while a host app shows another view, so Current Client doesn't
// theme a window it isn't showing in.
function applyTheme(root: HTMLElement, theme: string, titleBar: boolean) {
  const light = theme === 'system' ? systemPrefersLight() : theme === 'light'
  if (light) {
    root.setAttribute('data-theme', 'light')
  } else {
    root.removeAttribute('data-theme')
  }
  if (titleBar) PlatformService.SetDarkTitleBar(!light).catch(() => undefined)
}

export function useSettings(ownsWindow = false) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [resetNotice, setResetNotice] = useState('')
  const { element: root, active } = useCurrentClientRoot()
  const theme = settings?.theme
  const density = settings?.density
  const textSize = settings?.textSize

  useEffect(() => {
    SettingsService.GetSettings()
      .then(setSettings)
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => SettingsService.TakeSettingsResetNotice().then(setResetNotice, () => undefined))
  }, [])

  useEffect(() => {
    if (!root || theme === undefined) return
    const apply = () => applyTheme(root, theme, active)
    apply()
    if (theme !== 'system' || !window.matchMedia) return
    const media = window.matchMedia('(prefers-color-scheme: light)')
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [root, theme, active])

  useEffect(() => {
    if (root && density) root.setAttribute('data-density', density)
  }, [root, density])

  useEffect(() => {
    if (ownsWindow && textSize) Window.SetZoom(textSize / 100).catch(() => undefined)
  }, [ownsWindow, textSize])

  // Every setting with Go's zero value until they load, so callers need no fallbacks.
  const values = useMemo(() => new Settings(settings ?? {}), [settings])

  const patch = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev))

  // The setting shows its new value at once; a failed save reports and leaves it.
  const setter =
    <K extends keyof Settings>(key: K, save: (value: Settings[K]) => Promise<void>) =>
    (value: Settings[K]) => {
      patch(key, value)
      save(value).catch((err: unknown) => setError(errorMessage(err)))
    }

  // Paths are checked by the backend first, so they only show once saved.
  const checkedSetter =
    (key: 'gitExecutablePath' | 'editorPath', save: (path: string) => Promise<void>) => (path: string) =>
      save(path)
        .then(() => {
          patch(key, path)
          setError(null)
        })
        .catch((err: unknown) => {
          setError(errorMessage(err))
          throw err
        })

  return {
    settings,
    values,
    error,
    resetNotice,
    dismissResetNotice: () => setResetNotice(''),
    setNavCollapsed: setter('navCollapsed', SettingsService.SetNavCollapsed),
    setDiffExpanded: setter('diffExpanded', SettingsService.SetDiffExpanded),
    setDiffNoWrap: setter('diffNoWrap', SettingsService.SetDiffNoWrap),
    setDensity: setter('density', SettingsService.SetDensity),
    setTextSize: setter('textSize', SettingsService.SetTextSize),
    setPruneOnFetch: setter('pruneOnFetch', SettingsService.SetPruneOnFetch),
    // Shown once saved: a switch that says Offline must be.
    setOffline: (on: boolean) =>
      SettingsService.SetOffline(on)
        .then(() => patch('offline', on))
        .catch((err: unknown) => setError(errorMessage(err))),
    setPreviewEveryPush: setter('previewEveryPush', SettingsService.SetPreviewEveryPush),
    setRiskRulesOff: setter('riskRulesOff', SettingsService.SetRiskRulesOff),
    setSnapshotLimit: setter('snapshotLimit', SettingsService.SetSnapshotLimit),
    setTerminalShell: setter('terminalShell', SettingsService.SetTerminalShell),
    setHistoryBranchFilter: setter('historyBranchFilter', SettingsService.SetHistoryBranchFilter),
    setHistoryCommitSizes: setter('historyCommitSizes', SettingsService.SetHistoryCommitSizes),
    setHistoryHideWorktrees: setter('historyHideWorktrees', SettingsService.SetHistoryHideWorktrees),
    setHistoryFirstParent: setter('historyFirstParent', SettingsService.SetHistoryFirstParent),
    setDisableConventionalCommits: setter('disableConventionalCommits', SettingsService.SetDisableConventionalCommits),
    setChangelogPrefs: setter('changelog', SettingsService.SetChangelogPrefs),
    setTheme: setter('theme', SettingsService.SetTheme),
    setGitExecutablePath: checkedSetter('gitExecutablePath', SettingsService.SetGitExecutablePath),
    setDefaultRepoLocation: setter('defaultRepoLocation', SettingsService.SetDefaultRepoLocation),
    setDiffIgnoreWhitespaceDefault: setter(
      'diffIgnoreWhitespaceDefault',
      SettingsService.SetDiffIgnoreWhitespaceDefault,
    ),
    setEditorPath: checkedSetter('editorPath', SettingsService.SetEditorPath),
    setAutoFetchIntervalMinutes: setter('autoFetchIntervalMinutes', SettingsService.SetAutoFetchIntervalMinutes),
    setLaneColorTheme: setter('laneColorTheme', SettingsService.SetLaneColorTheme),
  }
}
