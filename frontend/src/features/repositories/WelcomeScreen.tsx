import type { ReactNode } from 'react'
import { Settings } from 'lucide-react'
import WaveMark from '../../components/chrome/WaveMark'
import GitMissing from './GitMissing'
import RepoSwitcher from './RepoSwitcher'
import type { useRepositoryLifecycle } from './useRepositoryLifecycle'
import './WelcomeScreen.scss'

interface WelcomeScreenProps {
  repo: ReturnType<typeof useRepositoryLifecycle>
  gitVersion: string | null
  gitError: string | null
  onCheckGitAgain: () => void
  defaultLocation: string
  onOpenSettings: () => void
  // Absent in an app that embeds Current Client without the guide.
  onOpenGuide?: () => void
  onOpenShortcuts: () => void
  onOpenNetwork: () => void
  accessory?: ReactNode
  notice?: ReactNode
  children?: ReactNode
}

function WelcomeScreen({
  repo,
  gitVersion,
  gitError,
  onCheckGitAgain,
  defaultLocation,
  onOpenSettings,
  onOpenGuide,
  onOpenShortcuts,
  onOpenNetwork,
  accessory,
  notice,
  children,
}: WelcomeScreenProps) {
  return (
    <div className="app-welcome">
      <div className="app-welcome-corner">
        {accessory}
        <button
          type="button"
          className="app-welcome-settings"
          onClick={onOpenSettings}
          aria-label="Settings"
          title="Settings"
        >
          <Settings size={18} strokeWidth={1.75} />
        </button>
      </div>
      <span className="app-welcome-mark">
        <WaveMark width={72} />
      </span>
      <h1>Current Client</h1>
      {notice}
      {gitError ? (
        <GitMissing error={gitError} onCheckAgain={onCheckGitAgain} onSetPath={onOpenSettings} />
      ) : (
        <p className="app-welcome-about">
          A Git client with no account and no telemetry. It contacts your Git remotes, and other services only when you
          turn them on or ask.
        </p>
      )}
      {!gitError && (
        <>
          <RepoSwitcher centered repo={repo} defaultLocation={defaultLocation} onOpenSettings={onOpenSettings} />
          <p className="app-welcome-foot">
            {onOpenGuide && (
              <button type="button" onClick={onOpenGuide}>
                User guide
              </button>
            )}
            <button type="button" onClick={onOpenNetwork}>
              Network settings
            </button>
            <button type="button" onClick={onOpenShortcuts}>
              Keyboard shortcuts
            </button>
            <span className="app-welcome-git">{gitVersion ? `git ${gitVersion}` : 'Looking for Git…'}</span>
          </p>
        </>
      )}
      {children}
    </div>
  )
}

export default WelcomeScreen
