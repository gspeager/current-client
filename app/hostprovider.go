//go:build !nohost

package app

import (
	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/hostapi"
	"github.com/gspeager/current-client/core/hostapi/gitea"
	"github.com/gspeager/current-client/core/hostapi/github"
	"github.com/gspeager/current-client/core/hostapi/gitlab"
	"github.com/gspeager/current-client/core/hostlink"
)

// capability is the host's provider as T, or an error saying what the host can't do.
func capability[T any](info HostInfo, cannot string) (T, error) {
	found, ok := providerFor(info).(T)
	if !ok {
		return found, &gitexec.AppError{Message: cannot}
	}
	return found, nil
}

func issueTrackerFor(info HostInfo) hostapi.IssueTracker {
	if tracker, ok := providerFor(info).(hostapi.IssueTracker); ok {
		return tracker
	}
	return nil
}

// providerFor is nil for a provider type without an API.
func providerFor(info HostInfo) hostapi.Provider {
	host := hostapi.Host{Name: info.Hostname, API: info.APIURL}
	if factory, ok := extraProvider(info.Hostname); ok {
		return factory(hostClient, host)
	}
	switch hostlink.Style(info.Provider) {
	case hostlink.GitLab:
		return gitlab.New(hostClient, host)
	case hostlink.GitHub:
		return github.New(hostClient, host)
	case hostlink.Gitea, hostlink.Forgejo:
		return gitea.New(hostClient, host)
	}
	return nil
}
