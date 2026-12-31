// Package policy reads the machine-wide managed policy an organization
// installs, which sits above every user's own settings. It is read once, at
// start-up, from one fixed path per platform, and never contacts anything.
package policy

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"
)

// Policy locks a networked feature off, forces it on, or, where a switch is
// absent, leaves it to the user.
type Policy struct {
	// By hostname, as Settings shows them.
	Hosts     map[string]Switch `json:"hosts"`
	AutoFetch *AutoFetch        `json:"autoFetch"`
	Tracker   *Tracker          `json:"tracker"`
	// Off removes the terminal panel and task runner.
	LocalCommands *Switch `json:"localCommands"`
	// On refuses every connection to a remote, host, tracker or update check.
	Offline *Switch `json:"offline"`
}

// Tracker is the organization's issue tracker, the default for every
// repository that has none of its own.
type Tracker struct {
	Site string   `json:"site"`
	Kind string   `json:"kind"`
	Keys []string `json:"keys"`
}

type Switch struct {
	Enabled *bool `json:"enabled"`
}

type AutoFetch struct {
	Switch
	// Zero with the switch forced on is defaultIntervalMinutes.
	IntervalMinutes int `json:"intervalMinutes"`
}

const defaultIntervalMinutes = 5

var (
	mu      sync.Mutex
	path    string
	current Policy
	loadErr error
)

// Path is where the policy file lives: a machine-wide, administrator-owned
// place on each platform.
func Path() string {
	mu.Lock()
	defer mu.Unlock()
	if path != "" {
		return path
	}
	return defaultPath()
}

func defaultPath() string {
	switch runtime.GOOS {
	case "windows":
		programData := os.Getenv("ProgramData")
		if programData == "" {
			programData = `C:\ProgramData`
		}
		return filepath.Join(programData, "Current Client", "policy.json")
	case "darwin":
		return "/Library/Application Support/Current Client/policy.json"
	}
	return "/etc/current-client/policy.json"
}

// SetPath points Load at another file, for tests and embedding apps. It
// clears what was loaded.
func SetPath(p string) {
	mu.Lock()
	defer mu.Unlock()
	path, current, loadErr = p, Policy{}, nil
}

// Load reads the file at Path. A missing file is no policy; one that can't
// be read or parsed is reported, by Err too, and treated the same.
func Load() error {
	loaded, err := read(Path())
	mu.Lock()
	defer mu.Unlock()
	current, loadErr = loaded, err
	return err
}

func read(path string) (Policy, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return Policy{}, nil
	}
	if err != nil {
		return Policy{}, err
	}
	var loaded Policy
	if err := json.Unmarshal(data, &loaded); err != nil {
		return Policy{}, fmt.Errorf("%s: %w", path, err)
	}
	return loaded, nil
}

// Err is why the policy file there is isn't in effect, or nil.
func Err() error {
	mu.Lock()
	defer mu.Unlock()
	return loadErr
}

// Host is what the policy fixes for a host's integration: managed says a
// switch is set, and enabled is its value.
func Host(hostname string) (enabled, managed bool) {
	mu.Lock()
	defer mu.Unlock()
	sw, ok := current.Hosts[hostname]
	if !ok || sw.Enabled == nil {
		return false, false
	}
	return *sw.Enabled, true
}

func LocalCommandsOff() bool {
	mu.Lock()
	defer mu.Unlock()
	lock := current.LocalCommands
	return lock != nil && lock.Enabled != nil && !*lock.Enabled
}

// Offline is the policy's Offline switch when it sets one, else the user's.
func Offline(user bool) (on, managed bool) {
	mu.Lock()
	defer mu.Unlock()
	if sw := current.Offline; sw != nil && sw.Enabled != nil {
		return *sw.Enabled, true
	}
	return user, false
}

// AutoFetchMinutes is the policy's interval when it sets one, else the
// user's. Zero is off.
func AutoFetchMinutes(user int) (minutes int, managed bool) {
	mu.Lock()
	defer mu.Unlock()
	af := current.AutoFetch
	if af == nil || af.Enabled == nil {
		return user, false
	}
	if !*af.Enabled {
		return 0, true
	}
	if af.IntervalMinutes > 0 {
		return af.IntervalMinutes, true
	}
	return defaultIntervalMinutes, true
}

func DefaultTracker() *Tracker {
	mu.Lock()
	defer mu.Unlock()
	if current.Tracker == nil || current.Tracker.Site == "" {
		return nil
	}
	t := *current.Tracker
	return &t
}

// Hosts is every host the policy fixes, with the value it fixes.
func Hosts() map[string]bool {
	mu.Lock()
	defer mu.Unlock()
	fixed := map[string]bool{}
	for name, sw := range current.Hosts {
		if sw.Enabled != nil {
			fixed[name] = *sw.Enabled
		}
	}
	return fixed
}
