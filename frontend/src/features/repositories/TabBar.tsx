import { ChartColumn, CircleDot, FileDiff, GitCommitVertical, Handshake, GitPullRequest, Map, Tag } from 'lucide-react'
import { useCallback } from 'react'
import Tab from '../../components/controls/Tab'
import { useRovingRows } from '../../lib/useRovingRows'
import { useSlidingMarker } from '../../components/controls/useSlidingMarker'
import { plural } from '../../lib/plural'
import './TabBar.scss'

export type AppTab =
  'working-copy' | 'history' | 'activity' | 'changelog' | 'changes' | 'issues' | 'explore' | 'handoff'

interface TabBarProps {
  repoPath: string
  active: AppTab
  onChange: (tab: AppTab) => void
  // "Merge requests" or "Pull requests" while a host is on for the repository; null hides the tab.
  changesLabel?: string | null
  // Changed files in the working tree, shown on the Changes tab.
  changedCount?: number
  // Files still conflicted in a merge; shown instead of the changed count.
  conflictCount?: number
  // Issues assigned to the user while a host or tracker lists them; null hides the tab.
  issueCount?: number | null
  // Open changes waiting on the user's review.
  toReviewCount?: number
  // A host a remote points at whose integration is off (and not locked off):
  // its tabs show dimmed and open its settings, so the features can be found.
  offHost?: { hostname: string; changesLabel: string } | null
  onOffHost?: () => void
  hideExplore?: boolean
}

// Core views first, the host's next, then views of the repository.
function TabBar({
  repoPath,
  active,
  onChange,
  changesLabel = null,
  changedCount = 0,
  conflictCount = 0,
  issueCount = null,
  toReviewCount = 0,
  offHost = null,
  onOffHost,
  hideExplore = false,
}: TabBarProps) {
  const rovingTabs = useRovingRows('.tab', { horizontal: true })
  // A tab that comes or goes can change the view too, and nobody picked that.
  const marker = useSlidingMarker<HTMLElement>(active, {
    scope: [repoPath, changesLabel, issueCount === null].join('\0'),
  })
  const container = useCallback(
    (nav: HTMLElement | null) => {
      rovingTabs(nav)
      marker.current = nav
    },
    [rovingTabs, marker],
  )
  const hostTabs = (changesLabel ? 1 : 0) + (issueCount === null ? 0 : 1)
  const handoffKey = (hideExplore ? 4 : 5) + hostTabs
  const offTitle = offHost ? `${offHost.hostname} is off · Integration settings` : undefined
  return (
    <nav ref={container} className="tab-bar" aria-label="Views" data-pane="views">
      <Tab
        active={active === 'working-copy'}
        onClick={() => onChange('working-copy')}
        shortcut="mod+1"
        label={
          conflictCount > 0
            ? `Changes, ${plural(conflictCount, 'conflicted file')}`
            : changedCount > 0
              ? `Changes, ${plural(changedCount, 'changed file')}`
              : 'Changes'
        }
      >
        <FileDiff size={14} strokeWidth={1.75} aria-hidden="true" />
        Changes
        {conflictCount > 0 ? (
          <span className="tab-count tab-count-conflict">{conflictCount}</span>
        ) : (
          changedCount > 0 && <span className="tab-count">{changedCount}</span>
        )}
      </Tab>
      <Tab active={active === 'history'} onClick={() => onChange('history')} shortcut="mod+2">
        <GitCommitVertical size={14} strokeWidth={1.75} aria-hidden="true" />
        History
      </Tab>
      {offHost && !changesLabel && onOffHost && issueCount === null && (
        <Tab active={false} onClick={onOffHost} label="Issues off" off={offTitle}>
          Issues
        </Tab>
      )}
      {issueCount !== null && (
        <Tab
          active={active === 'issues'}
          onClick={() => onChange('issues')}
          shortcut="mod+3"
          label={issueCount > 0 ? `Issues, ${plural(issueCount, 'assigned', 'assigned')}` : 'Issues'}
        >
          <CircleDot size={14} strokeWidth={1.75} aria-hidden="true" />
          Issues
          {/* Its room is kept, so the tabs after it hold still as the count loads. */}
          <span className="tab-count tab-count-kept">{issueCount > 0 ? issueCount : ''}</span>
        </Tab>
      )}
      {changesLabel && (
        <Tab
          active={active === 'changes'}
          onClick={() => onChange('changes')}
          shortcut={issueCount === null ? 'mod+3' : 'mod+4'}
          label={toReviewCount > 0 ? `${changesLabel}, ${toReviewCount} to review` : changesLabel}
        >
          <GitPullRequest size={14} strokeWidth={1.75} aria-hidden="true" />
          {changesLabel}
          <span className="tab-count tab-count-kept">{toReviewCount > 0 ? toReviewCount : ''}</span>
        </Tab>
      )}
      {offHost && !changesLabel && onOffHost && (
        <Tab active={false} onClick={onOffHost} label={`${offHost.changesLabel} off`} off={offTitle}>
          {offHost.changesLabel}
        </Tab>
      )}
      <span className="tab-bar-divider" aria-hidden="true" />
      <Tab
        active={active === 'activity'}
        onClick={() => onChange('activity')}
        about="Who changed what, and when"
        shortcut={`mod+${3 + hostTabs}`}
      >
        <ChartColumn size={14} strokeWidth={1.75} aria-hidden="true" />
        Activity
      </Tab>
      {!hideExplore && (
        <Tab
          active={active === 'explore'}
          onClick={() => onChange('explore')}
          about="Maps of the code and how it changed"
          shortcut={`mod+${4 + hostTabs}`}
        >
          <Map size={14} strokeWidth={1.75} aria-hidden="true" />
          Explore
        </Tab>
      )}
      <Tab
        active={active === 'handoff'}
        onClick={() => onChange('handoff')}
        about="Read a branch before you send it for review"
        shortcut={`mod+${handoffKey}`}
      >
        <Handshake size={14} strokeWidth={1.75} aria-hidden="true" />
        Handoff
      </Tab>
      <Tab
        active={active === 'changelog'}
        onClick={() => onChange('changelog')}
        about="Tags, releases and their notes"
        shortcut={`mod+${handoffKey + 1}`}
      >
        <Tag size={14} strokeWidth={1.75} aria-hidden="true" />
        Releases
      </Tab>
    </nav>
  )
}

export default TabBar
