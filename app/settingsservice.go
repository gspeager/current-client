package app

import (
	"context"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/identity"
	"github.com/gspeager/current-client/core/snapshot"
	"github.com/gspeager/current-client/internal/config"
	"github.com/gspeager/current-client/internal/policy"
)

type SettingsService struct{}

type Settings struct {
	Theme                       string `json:"theme"`
	GitExecutablePath           string `json:"gitExecutablePath"`
	DefaultRepoLocation         string `json:"defaultRepoLocation"`
	DiffIgnoreWhitespaceDefault bool   `json:"diffIgnoreWhitespaceDefault"`
	EditorPath                  string `json:"editorPath"`
	AutoFetchIntervalMinutes    int    `json:"autoFetchIntervalMinutes"`
	AutoFetchManaged            bool   `json:"autoFetchManaged"`
	LaneColorTheme              string `json:"laneColorTheme"`
	NavCollapsed                bool   `json:"navCollapsed"`
	DiffExpanded                bool   `json:"diffExpanded"`
	DiffNoWrap                  bool   `json:"diffNoWrap"`
	Density                     string `json:"density"`
	// Percent; 100 is the normal size.
	TextSize                   int      `json:"textSize"`
	PruneOnFetch               bool     `json:"pruneOnFetch"`
	PreviewEveryPush           bool     `json:"previewEveryPush"`
	Offline                    bool     `json:"offline"`
	OfflineManaged             bool     `json:"offlineManaged"`
	HistoryBranchFilter        string   `json:"historyBranchFilter"`
	HistoryFirstParent         bool     `json:"historyFirstParent"`
	HistoryCommitSizes         bool     `json:"historyCommitSizes"`
	HistoryHideWorktrees       bool     `json:"historyHideWorktrees"`
	DisableConventionalCommits bool     `json:"disableConventionalCommits"`
	RiskRulesOff               []string `json:"riskRulesOff"`
	SnapshotLimit              int      `json:"snapshotLimit"`
	TerminalShell              string   `json:"terminalShell"`
	LocalCommandsOff           bool     `json:"localCommandsOff"`
	HasGuide                   bool     `json:"hasGuide"`
	// Why the organization's policy file isn't in effect; "" when it is, or
	// there is none.
	PolicyError string                `json:"policyError"`
	Changelog   config.ChangelogPrefs `json:"changelog"`
}

func policyProblem() string {
	if err := policy.Err(); err != nil {
		return err.Error()
	}
	return ""
}

func normalizeTextSize(percent int) int {
	if percent < 100 || percent > 200 {
		return 100
	}
	return percent
}

func normalizeDensity(density string) string {
	if density == "compact" {
		return density
	}
	return "comfortable"
}

func normalizeTheme(theme string) string {
	switch theme {
	case "light", "system":
		return theme
	default:
		return "dark"
	}
}

func (s *SettingsService) GetSettings() (Settings, error) {
	cfg, _, err := loadCurrentConfig()
	if err != nil {
		return Settings{}, err
	}
	autoFetch, autoFetchManaged := policy.AutoFetchMinutes(cfg.AutoFetchIntervalMinutes)
	offline, offlineManaged := policy.Offline(cfg.Offline)
	return Settings{
		Theme:                       normalizeTheme(cfg.Theme),
		GitExecutablePath:           cfg.GitExecutablePath,
		DefaultRepoLocation:         cfg.DefaultRepoLocation,
		DiffIgnoreWhitespaceDefault: cfg.DiffIgnoreWhitespaceDefault,
		EditorPath:                  cfg.EditorPath,
		AutoFetchIntervalMinutes:    autoFetch,
		AutoFetchManaged:            autoFetchManaged,
		LaneColorTheme:              cfg.LaneColorTheme,
		NavCollapsed:                cfg.NavCollapsed,
		DiffExpanded:                cfg.DiffExpanded,
		DiffNoWrap:                  cfg.DiffNoWrap,
		Density:                     normalizeDensity(cfg.Density),
		TextSize:                    normalizeTextSize(cfg.TextSize),
		PruneOnFetch:                cfg.PruneOnFetch,
		PreviewEveryPush:            !cfg.PushPreviewNotableOnly,
		Offline:                     offline,
		OfflineManaged:              offlineManaged,
		HistoryBranchFilter:         cfg.HistoryBranchFilter,
		HistoryFirstParent:          cfg.HistoryFirstParent,
		HistoryCommitSizes:          cfg.HistoryCommitSizes,
		HistoryHideWorktrees:        cfg.HistoryHideWorktrees,
		DisableConventionalCommits:  cfg.DisableConventionalCommits,
		RiskRulesOff:                append([]string{}, cfg.RiskRulesOff...),
		SnapshotLimit:               snapshotLimitOrDefault(cfg.SnapshotLimit),
		TerminalShell:               cfg.TerminalShell,
		LocalCommandsOff:            policy.LocalCommandsOff(),
		HasGuide:                    guideServed,
		PolicyError:                 policyProblem(),
		Changelog:                   changelogPrefs(cfg),
	}, nil
}

// TakeSettingsResetNotice says, once, that the settings file couldn't be read
// and was replaced with defaults; it's "" otherwise.
func (s *SettingsService) TakeSettingsResetNotice() string {
	configMu.Lock()
	defer configMu.Unlock()
	if brokenConfigPath == "" {
		return ""
	}
	notice := "Settings couldn't be read, so they were reset. The old file was kept at " + brokenConfigPath + "."
	brokenConfigPath = ""
	return notice
}

func (s *SettingsService) SetTheme(theme string) error {
	return updateConfig(func(cfg *config.Config) { cfg.Theme = normalizeTheme(theme) })
}

// SetGitExecutablePath rejects a path that doesn't run git, so a bad choice
// can't break every later git call.
func (s *SettingsService) SetGitExecutablePath(gitPath string) error {
	if gitPath != "" {
		if _, err := gitexec.DetectSupported(context.Background(), gitPath); err != nil {
			return err
		}
	}
	if err := updateConfig(func(cfg *config.Config) { cfg.GitExecutablePath = gitPath }); err != nil {
		return err
	}
	gitexec.SetDefaultBinary(gitPath)
	return nil
}

func (s *SettingsService) PickGitExecutable() (string, error) {
	return pickFile("Choose Git Executable")
}

func (s *SettingsService) SetDefaultRepoLocation(dir string) error {
	return updateConfig(func(cfg *config.Config) { cfg.DefaultRepoLocation = dir })
}

func (s *SettingsService) PickDefaultRepoLocation() (string, error) {
	return pickFolder("Choose Default Repository Location")
}

func (s *SettingsService) SetDiffIgnoreWhitespaceDefault(value bool) error {
	return updateConfig(func(cfg *config.Config) { cfg.DiffIgnoreWhitespaceDefault = value })
}

func (s *SettingsService) SetEditorPath(editorPath string) error {
	return updateConfig(func(cfg *config.Config) { cfg.EditorPath = editorPath })
}

func (s *SettingsService) PickEditorExecutable() (string, error) {
	return pickFile("Choose Editor Executable")
}

func (s *SettingsService) SetAutoFetchIntervalMinutes(minutes int) error {
	if _, managed := policy.AutoFetchMinutes(0); managed {
		return &gitexec.AppError{Message: "Background fetch is managed by organization policy."}
	}
	return updateConfig(func(cfg *config.Config) { cfg.AutoFetchIntervalMinutes = minutes })
}

func (s *SettingsService) SetLaneColorTheme(theme string) error {
	return updateConfig(func(cfg *config.Config) { cfg.LaneColorTheme = theme })
}

func (s *SettingsService) SetNavCollapsed(collapsed bool) error {
	return updateConfig(func(cfg *config.Config) { cfg.NavCollapsed = collapsed })
}

func (s *SettingsService) SetHistoryBranchFilter(filter string) error {
	return updateConfig(func(cfg *config.Config) { cfg.HistoryBranchFilter = filter })
}

func (s *SettingsService) SetHistoryFirstParent(on bool) error {
	return updateConfig(func(cfg *config.Config) { cfg.HistoryFirstParent = on })
}

func (s *SettingsService) SetHistoryCommitSizes(on bool) error {
	return updateConfig(func(cfg *config.Config) { cfg.HistoryCommitSizes = on })
}

func (s *SettingsService) SetHistoryHideWorktrees(hide bool) error {
	return updateConfig(func(cfg *config.Config) { cfg.HistoryHideWorktrees = hide })
}

func (s *SettingsService) SetPruneOnFetch(prune bool) error {
	return updateConfig(func(cfg *config.Config) { cfg.PruneOnFetch = prune })
}

func (s *SettingsService) SetPreviewEveryPush(on bool) error {
	return updateConfig(func(cfg *config.Config) { cfg.PushPreviewNotableOnly = !on })
}

func (s *SettingsService) SetOffline(on bool) error {
	if _, managed := policy.Offline(false); managed {
		return &gitexec.AppError{Message: "Offline is managed by organization policy."}
	}
	return updateConfig(func(cfg *config.Config) {
		cfg.Offline = on
		applyOffline(on)
	})
}

func (s *SettingsService) SetDiffExpanded(expanded bool) error {
	return updateConfig(func(cfg *config.Config) { cfg.DiffExpanded = expanded })
}

func (s *SettingsService) SetDensity(density string) error {
	return updateConfig(func(cfg *config.Config) { cfg.Density = normalizeDensity(density) })
}

func (s *SettingsService) SetTextSize(percent int) error {
	return updateConfig(func(cfg *config.Config) { cfg.TextSize = normalizeTextSize(percent) })
}

func (s *SettingsService) SetDiffNoWrap(noWrap bool) error {
	return updateConfig(func(cfg *config.Config) { cfg.DiffNoWrap = noWrap })
}

func (s *SettingsService) SetDisableConventionalCommits(disable bool) error {
	return updateConfig(func(cfg *config.Config) { cfg.DisableConventionalCommits = disable })
}

func snapshotLimitOrDefault(limit int) int {
	if limit <= 0 {
		return snapshot.DefaultLimit
	}
	return limit
}

func (s *SettingsService) SetTerminalShell(shell string) error {
	return updateConfig(func(cfg *config.Config) { cfg.TerminalShell = shell })
}

func (s *SettingsService) SetSnapshotLimit(limit int) error {
	return updateConfig(func(cfg *config.Config) { cfg.SnapshotLimit = limit })
}

func (s *SettingsService) SetRiskRulesOff(rules []string) error {
	return updateConfig(func(cfg *config.Config) { cfg.RiskRulesOff = rules })
}

func (s *SettingsService) SetChangelogPrefs(prefs config.ChangelogPrefs) error {
	return updateConfig(func(cfg *config.Config) { cfg.Changelog = &prefs })
}

// The kinds the Changelog's type filter shows until it is first changed:
// breaking changes and the types that belong in release notes.
var defaultChangelogTypes = []string{"breaking", "feat", "fix", "perf", "revert"}

func changelogPrefs(cfg config.Config) config.ChangelogPrefs {
	prefs := config.ChangelogPrefs{}
	if cfg.Changelog != nil {
		prefs = *cfg.Changelog
	}
	if prefs.Types == nil {
		prefs.Types = defaultChangelogTypes
	}
	return prefs
}

func (s *SettingsService) GetIdentityColorOverrides() (map[string]string, error) {
	cfg, _, err := loadCurrentConfig()
	if err != nil {
		return nil, err
	}
	return cfg.IdentityColors, nil
}

func (s *SettingsService) RemoveIdentityColorOverride(key string) error {
	return updateConfig(func(cfg *config.Config) { cfg.IdentityColors = identity.RemoveColorOverride(cfg.IdentityColors, key) })
}

func (s *SettingsService) GetPaneWidths() (map[string]int, error) {
	cfg, _, err := loadCurrentConfig()
	if err != nil {
		return nil, err
	}
	return cfg.PaneWidths, nil
}

func (s *SettingsService) SetPaneWidth(key string, width int) error {
	return updateConfig(func(cfg *config.Config) {
		if cfg.PaneWidths == nil {
			cfg.PaneWidths = map[string]int{}
		}
		cfg.PaneWidths[key] = width
	})
}

func (s *SettingsService) GetSidebarSections(repoPath string) (map[string]bool, error) {
	cfg, _, err := loadCurrentConfig()
	if err != nil {
		return nil, err
	}
	return cfg.SidebarSections[repoPath], nil
}

func (s *SettingsService) SetSidebarSection(repoPath, section string, open bool) error {
	return updateConfig(func(cfg *config.Config) {
		if cfg.SidebarSections == nil {
			cfg.SidebarSections = map[string]map[string]bool{}
		}
		if cfg.SidebarSections[repoPath] == nil {
			cfg.SidebarSections[repoPath] = map[string]bool{}
		}
		cfg.SidebarSections[repoPath][section] = open
	})
}
