//go:build !nohost

package app

import (
	"context"
	"errors"
	"net/url"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/hostapi"
	"github.com/gspeager/current-client/core/hostlink"
	"github.com/gspeager/current-client/internal/config"
	"github.com/gspeager/current-client/internal/policy"
)

type HostService struct{}

type HostInfo struct {
	// Remote and Project are empty for a host added by hand.
	Remote   string `json:"remote"`
	Hostname string `json:"hostname"`
	Project  string `json:"project"`
	// Provider and APIURL are what is in effect; DetectedProvider and
	// DefaultAPIURL are what the remote URL alone gives, for Settings to show
	// beside a choice.
	Provider         string `json:"provider"`
	DetectedProvider string `json:"detectedProvider"`
	APIURL           string `json:"apiUrl"`
	DefaultAPIURL    string `json:"defaultApiUrl"`
	Enabled          bool   `json:"enabled"`
	Managed          bool   `json:"managed"`
	HasToken         bool   `json:"hasToken"`
	Dismissed        bool   `json:"dismissed"`
	// SSLVerifyOff reports Git's http.sslVerify=false for the API address,
	// which Settings warns about; certificate checks stay on regardless.
	SSLVerifyOff bool `json:"sslVerifyOff"`
}

// HostStatusInfo carries the request budget the host last reported.
type HostStatusInfo struct {
	LastRequest *time.Time `json:"lastRequest"`
	InFlight    bool       `json:"inFlight"`
	Remaining   int        `json:"remaining"`
	// Limit is 0 when the host reported none.
	Limit   int        `json:"limit"`
	ResetAt *time.Time `json:"resetAt"`
}

func (s *HostService) Detect(repoPath string) ([]HostInfo, error) {
	remotes, err := git.ListRemotes(context.Background(), repoPath)
	if err != nil {
		return nil, err
	}
	hosts := configOrDefault().Hosts
	infos := []HostInfo{}
	for _, remote := range remotes {
		if info, ok := hostInfoFor(remote, hosts); ok {
			infos = append(infos, info)
		}
	}
	return infos, nil
}

// List is every host Settings shows: those of the given repositories'
// remotes, then any other host in settings, by name.
func (s *HostService) List(repoPaths []string) ([]HostInfo, error) {
	hosts := configOrDefault().Hosts
	infos := []HostInfo{}
	seen := map[string]bool{}
	for _, repoPath := range repoPaths {
		detected, err := s.Detect(repoPath)
		if err != nil {
			return nil, err
		}
		for _, info := range detected {
			if !seen[info.Hostname] {
				seen[info.Hostname] = true
				infos = append(infos, info)
			}
		}
	}
	names := make([]string, 0, len(hosts))
	for name := range hosts {
		if !seen[name] {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	for _, name := range names {
		infos = append(infos, infoFor(hostByName(name), hosts))
	}
	return infos, nil
}

func (s *HostService) Status(hostname string) HostStatusInfo {
	status := hostClient.Status(hostname)
	info := HostStatusInfo{InFlight: status.InFlight > 0, Remaining: status.Remaining, Limit: status.Limit}
	if !status.LastRequest.IsZero() {
		info.LastRequest = &status.LastRequest
	}
	if !status.ResetAt.IsZero() {
		info.ResetAt = &status.ResetAt
	}
	return info
}

// SetEnabled is the one switch that lets the app contact a host. Turning a
// host off drops everything the client holds for it.
func (s *HostService) SetEnabled(hostname string, enabled bool) error {
	return switchHost(hostname, enabled)
}

func switchHost(hostname string, enabled bool) error {
	if _, managed := policy.Host(hostname); managed {
		return &gitexec.AppError{Message: "Integration for " + hostname + " is managed by organization policy."}
	}
	if !enabled {
		hostClient.Forget(hostname)
		hostCredentials.Forget(hostname)
		deleteFetchedHeads(hostname)
	}
	err := setHostFlag(hostname, func(host *config.HostConfig) {
		host.Enabled = enabled
		if enabled {
			host.Dismissed = false
		}
	})
	if err == nil {
		hostsChanged(hostname)
	}
	return err
}

func (s *HostService) Dismiss(hostname string) error {
	return setHostFlag(hostname, func(host *config.HostConfig) { host.Dismissed = true })
}

// Add records a host that no open repository's remote points at yet.
func (s *HostService) Add(hostname, provider string) error {
	hostname = strings.ToLower(strings.TrimSpace(hostname))
	if hostname == "" || strings.ContainsAny(hostname, "/ \t") {
		return &gitexec.AppError{Message: "Enter a hostname, such as gitlab.example.com."}
	}
	if provider == "" {
		provider = string(hostlink.DefaultStyle(hostname))
	}
	return s.SetHost(hostname, provider, "")
}

func (s *HostService) Remove(hostname string) error {
	if configOrDefault().Hosts[hostname].HasToken {
		ctx, cancel := hostContext()
		defer cancel()
		if err := hostCredentials.Remove(ctx, hostname); err != nil {
			return err
		}
	}
	hostClient.Forget(hostname)
	hostCredentials.Forget(hostname)
	err := updateConfig(func(cfg *config.Config) { delete(cfg.Hosts, hostname) })
	if err == nil {
		hostsChanged(hostname)
	}
	return err
}

// SetHost's empty values return to what the remote URL gives.
func (s *HostService) SetHost(hostname, provider, apiURL string) error {
	switch hostlink.Style(provider) {
	case "", hostlink.GitHub, hostlink.GitLab, hostlink.Gitea, hostlink.Forgejo:
	default:
		return &gitexec.AppError{Message: "Unknown provider.", Detail: provider}
	}
	apiURL = strings.TrimRight(strings.TrimSpace(apiURL), "/")
	if apiURL != "" {
		u, err := url.Parse(apiURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return &gitexec.AppError{Message: "The API address must be an http(s) URL.", Detail: apiURL}
		}
	}
	hostClient.Forget(hostname)
	return setHostFlag(hostname, func(host *config.HostConfig) { host.Provider, host.APIURL = provider, apiURL })
}

// SaveToken hands a pasted API token to Git's credential helper under its
// own key (see hostapi.GitCredentials) and records only that one exists.
func (s *HostService) SaveToken(hostname, token string) error {
	ctx, cancel := hostContext()
	defer cancel()
	if err := hostCredentials.Save(ctx, hostname, token); err != nil {
		return err
	}
	return setHostFlag(hostname, func(host *config.HostConfig) { host.HasToken = true })
}

func (s *HostService) RemoveToken(hostname string) error {
	ctx, cancel := hostContext()
	defer cancel()
	if err := hostCredentials.Remove(ctx, hostname); err != nil {
		return err
	}
	return setHostFlag(hostname, func(host *config.HostConfig) { host.HasToken = false })
}

// A connection test answers quickly or says it couldn't.
const connectionTestTimeout = 15 * time.Second

// TestConnection goes through the same client and rules as every other
// request: the provider where one exists, else the host's user endpoint.
// It tests the host as List shows it for the same repositories, so an
// http:// remote or one under a path is tested at the address it has.
func (s *HostService) TestConnection(repoPaths []string, hostname string) (string, error) {
	infos, err := s.List(repoPaths)
	if err != nil {
		return "", err
	}
	info := infoFor(hostByName(hostname), configOrDefault().Hosts)
	if i := slices.IndexFunc(infos, func(h HostInfo) bool { return h.Hostname == hostname }); i >= 0 {
		info = infos[i]
	}
	ctx, cancel := context.WithTimeout(context.Background(), connectionTestTimeout)
	defer cancel()
	var name string
	if provider := providerFor(info); provider != nil {
		var user hostapi.User
		user, err = provider.CurrentUser(ctx)
		name = user.Username
	} else {
		var user struct {
			Username string `json:"username"`
			Login    string `json:"login"`
		}
		err = hostClient.GetJSON(ctx, hostapi.Host{Name: hostname, API: info.APIURL}, "user", nil, &user)
		name = user.Username
		if name == "" {
			name = user.Login
		}
	}
	if errors.Is(err, hostapi.ErrNotEnabled) {
		return "", &gitexec.AppError{Message: "Integration for " + hostname + " is off."}
	}
	if err != nil {
		return "", err
	}
	if name == "" {
		return "Connected to " + info.APIURL + ".", nil
	}
	return "Connected to " + info.APIURL + " as " + name + ".", nil
}

func setHostFlag(hostname string, set func(*config.HostConfig)) error {
	return updateConfig(func(cfg *config.Config) {
		host := cfg.Hosts[hostname]
		set(&host)
		if host == (config.HostConfig{}) {
			delete(cfg.Hosts, hostname)
			return
		}
		if cfg.Hosts == nil {
			cfg.Hosts = map[string]config.HostConfig{}
		}
		cfg.Hosts[hostname] = host
	})
}

func hostInfoFor(remote git.Remote, hosts map[string]config.HostConfig) (HostInfo, bool) {
	detected, ok := resolveRemote(context.Background(), remoteURL(remote))
	if !ok {
		return HostInfo{}, false
	}
	info := infoFor(detected, hosts)
	info.Remote, info.Project = remote.Name, detected.Project
	return info, true
}

// hostByName is a host with no remote behind it: its style is guessed from
// the name alone.
func hostByName(hostname string) hostlink.Host {
	return hostlink.Host{Root: "https://" + hostname + "/", Style: hostlink.DefaultStyle(hostname)}
}

func infoFor(detected hostlink.Host, hosts map[string]config.HostConfig) HostInfo {
	name := detected.Hostname()
	cfg := hosts[name]
	host := withHostConfig(detected, hosts)
	apiURL := cfg.APIURL
	if apiURL == "" {
		apiURL = host.API()
	}
	httpConfig, _ := git.HTTPConfigFor(context.Background(), "", apiURL)
	enabled, managed := effectiveHostEnabled(name, cfg.Enabled)
	return HostInfo{
		Hostname:         name,
		Provider:         string(host.Style),
		DetectedProvider: string(detected.Style),
		APIURL:           apiURL,
		DefaultAPIURL:    host.API(),
		Enabled:          enabled,
		Managed:          managed,
		HasToken:         cfg.HasToken,
		Dismissed:        cfg.Dismissed,
		SSLVerifyOff:     !httpConfig.SSLVerify,
	}
}
