//go:build !nohost

package app

import (
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/hostlink"
	"github.com/gspeager/current-client/internal/config"
	"github.com/gspeager/current-client/internal/policy"
)

// SetEnabled is the one switch that lets the app contact a tracker. Turning
// it off drops everything held from it.
func (s *TrackerService) SetEnabled(site string, enabled bool) error {
	tracker, err := knownTracker(site)
	if err != nil {
		return err
	}
	name := hostlink.SiteHost(tracker.Site)
	if _, managed := policy.Host(name); managed {
		return &gitexec.AppError{Message: "Integration for " + name + " is managed by organization policy."}
	}
	if !enabled {
		hostClient.Forget(name)
	}
	err = setTrackerAccess(site, func(a *config.TrackerAccess) { a.Enabled = enabled })
	if err == nil {
		hostsChanged(name)
	}
	return err
}

// SaveToken hands the token to Git's credential helper under the app's own
// key. Jira Cloud signs in with the account's email and an API token,
// OpenProject with "apikey" and the user's API key, both as basic auth, and
// Jira Data Center with a personal access token alone.
func (s *TrackerService) SaveToken(site, email, token string) error {
	tracker, err := knownTracker(site)
	if err != nil {
		return err
	}
	secret := strings.TrimSpace(token)
	if tracker.Kind == hostlink.JiraCloud {
		email = strings.TrimSpace(email)
		if email == "" || strings.ContainsAny(email, ":\n\r") {
			return &gitexec.AppError{Message: "Jira Cloud needs the account's email beside the API token."}
		}
		secret = email + ":" + secret
	}
	if tracker.Kind == hostlink.OpenProject {
		secret = "apikey:" + secret
	}
	ctx, cancel := hostContext()
	defer cancel()
	if err := trackerCredentials.Save(ctx, hostlink.SiteHost(tracker.Site), secret); err != nil {
		return err
	}
	return setTrackerAccess(site, func(a *config.TrackerAccess) { a.HasToken = true })
}

func (s *TrackerService) RemoveToken(site string) error {
	tracker, err := knownTracker(site)
	if err != nil {
		return err
	}
	ctx, cancel := hostContext()
	defer cancel()
	if err := trackerCredentials.Remove(ctx, hostlink.SiteHost(tracker.Site)); err != nil {
		return err
	}
	return setTrackerAccess(site, func(a *config.TrackerAccess) { a.HasToken = false })
}

// TestConnection asks the tracker which account the saved token signs in as.
// The host client refuses the request while the tracker is off.
func (s *TrackerService) TestConnection(site string) (string, error) {
	tracker, err := knownTracker(site)
	if err != nil {
		return "", err
	}
	ctx, cancel := hostContext()
	defer cancel()
	me, err := newTrackerProvider(tracker).CurrentUser(ctx)
	if err != nil {
		return "", err
	}
	return "Signed in to " + hostlink.SiteHost(tracker.Site) + " as " + me.Name + ".", nil
}

func knownTracker(site string) (hostlink.Tracker, error) {
	for _, t := range allTrackers() {
		if t.Site == site {
			return t, nil
		}
	}
	return hostlink.Tracker{}, &gitexec.AppError{Message: site + " isn't listed."}
}

func setTrackerAccess(site string, change func(*config.TrackerAccess)) error {
	return updateConfig(func(cfg *config.Config) {
		if cfg.TrackerAccess == nil {
			cfg.TrackerAccess = map[string]config.TrackerAccess{}
		}
		access := cfg.TrackerAccess[site]
		change(&access)
		cfg.TrackerAccess[site] = access
	})
}

// forgetTracker drops what the client and Git's helper hold for a tracker
// being removed.
func forgetTracker(site string, hasToken bool) {
	name := hostlink.SiteHost(site)
	hostClient.Forget(name)
	if hasToken {
		ctx, cancel := hostContext()
		defer cancel()
		trackerCredentials.Remove(ctx, name)
	}
}
