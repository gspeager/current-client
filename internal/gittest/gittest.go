// Package gittest runs git in temporary repositories for tests. It's the one
// internal package core's tests may import: tests aren't built into core.
package gittest

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Run fails the test if git does, and returns its trimmed output.
func Run(t testing.TB, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// Output is Run's stdout alone, for a command whose warnings go to stderr.
func Output(t testing.TB, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("git %v: %v", args, err)
	}
	return strings.TrimSpace(string(out))
}

// RunFails fails the test if git succeeds, for a step such as a merge that
// must stop on a conflict.
func RunFails(t testing.TB, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	if out, err := cmd.CombinedOutput(); err == nil {
		t.Fatalf("git %v: expected failure, succeeded:\n%s", args, out)
	}
}

// InitRepo creates a repository on main with a test identity and no line
// ending conversion, so tests see the bytes they wrote.
func InitRepo(t testing.TB) string {
	t.Helper()
	dir := t.TempDir()
	Run(t, dir, "init", "-b", "main")
	Run(t, dir, "config", "user.email", "test@example.com")
	Run(t, dir, "config", "user.name", "Test")
	Run(t, dir, "config", "core.autocrlf", "false")
	return dir
}

func WriteFile(t testing.TB, dir, name, content string) {
	t.Helper()
	file := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
}

// PartialClone clones origin without its files' contents. missing lists what the clone
// still lacks, so a test can tell when something was fetched.
func PartialClone(t testing.TB, origin string, args ...string) (dir string, missing func() string) {
	t.Helper()
	Run(t, origin, "config", "uploadpack.allowFilter", "true")
	dir = filepath.Join(t.TempDir(), "partial")
	args = append([]string{"clone", "-q", "--filter=blob:none"}, args...)
	Run(t, origin, append(args, "file://"+filepath.ToSlash(origin), dir)...)
	return dir, func() string {
		return Output(t, dir, "rev-list", "--objects", "--all", "--missing=print")
	}
}

func CommitFile(t testing.TB, dir, name, content, message string) {
	t.Helper()
	WriteFile(t, dir, name, content)
	Run(t, dir, "add", name)
	Run(t, dir, "commit", "-m", message)
}

// CommitAt commits name with content, or nothing new when name is empty, with
// the author and committer dated when, in any form Git reads.
func CommitAt(t testing.TB, dir, name, content, message, when string) {
	t.Helper()
	args := []string{"commit", "-q", "--allow-empty", "-m", message}
	if name != "" {
		WriteFile(t, dir, name, content)
		Run(t, dir, "add", name)
	}
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_DATE="+when, "GIT_COMMITTER_DATE="+when)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git commit: %v\n%s", err, out)
	}
}

// Main runs a package's tests with the developer's own Git configuration shut
// out. HOME is an empty temporary folder with XDG_CONFIG_HOME at its .config,
// so no ignore or attributes file of the machine's applies; the global config
// is an empty .gitconfig in it; and the system config, which on macOS names the
// osxkeychain credential helper, isn't read. A diff.tool, alias,
// init.defaultBranch, hooks path, signing key or credential helper set on the
// machine can't change a result or reach the real keychain. Every package whose
// tests run git calls it:
//
//	func TestMain(m *testing.M) { gittest.Main(m) }
func Main(m *testing.M) {
	home, err := os.MkdirTemp("", "gittest-home-")
	if err != nil {
		fmt.Fprintln(os.Stderr, "gittest:", err)
		os.Exit(1)
	}
	global := filepath.Join(home, ".gitconfig")
	if err := os.WriteFile(global, nil, 0o600); err != nil {
		fmt.Fprintln(os.Stderr, "gittest:", err)
		os.Exit(1)
	}
	for key, value := range map[string]string{
		"HOME":                home,
		"XDG_CONFIG_HOME":     filepath.Join(home, ".config"),
		"GIT_CONFIG_GLOBAL":   global,
		"GIT_CONFIG_NOSYSTEM": "1",
	} {
		os.Setenv(key, value)
	}
	code := m.Run()
	os.RemoveAll(home)
	os.Exit(code)
}

// Home gives a test its own empty HOME whose .gitconfig is Git's global
// config, for a test that writes global settings, such as a credential helper,
// to that file.
func Home(t testing.TB) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	t.Setenv("GIT_CONFIG_GLOBAL", filepath.Join(home, ".gitconfig"))
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	return home
}

// DaysAgo is a date days before now, as CommitAt takes it.
func DaysAgo(days int) string {
	return fmt.Sprintf("%d +0000", time.Now().AddDate(0, 0, -days).Unix())
}
