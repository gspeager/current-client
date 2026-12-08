package ledger

import (
	"context"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/internal/gittest"
)

func TestEntriesAreNewestFirstAndKeepTheLatest(t *testing.T) {
	var l Ledger
	for i := range Limit + 5 {
		l.Add(Entry{Action: strconv.Itoa(i)})
	}
	entries := l.Entries()
	if len(entries) != Limit || entries[0].Action != strconv.Itoa(Limit+4) || entries[Limit-1].Action != "5" {
		t.Fatalf("%d entries, first %q, last %q", len(entries), entries[0].Action, entries[len(entries)-1].Action)
	}
}

func TestOnlyCommandsThatCanReachARemoteAreEntries(t *testing.T) {
	tests := []struct {
		args []string
		want bool
	}{
		{[]string{"fetch", "--all"}, true},
		{[]string{"-c", "credential.helper=", "push", "origin", "main"}, true},
		{[]string{"clone", "--", "https://example.com/a.git", "a"}, true},
		{[]string{"ls-remote", "--refs", "origin"}, true},
		{[]string{"pull", "--no-rebase"}, true},
		{[]string{"remote", "update"}, true},
		{[]string{"submodule", "update", "--init", "--recursive"}, true},
		{[]string{"lfs", "fetch"}, true},
		{[]string{"remote", "-v"}, false},
		{[]string{"remote", "add", "origin", "https://example.com/a.git"}, false},
		{[]string{"submodule", "update", "--no-fetch"}, false},
		{[]string{"submodule", "status"}, false},
		{[]string{"lfs", "version"}, false},
		{[]string{"-c", "log.showRoot=true", "log"}, false},
		{[]string{"status"}, false},
		{nil, false},
	}
	for _, tt := range tests {
		if _, _, ok := networkCommand(tt.args); ok != tt.want {
			t.Errorf("networkCommand(%q) = %v, want %v", tt.args, ok, tt.want)
		}
	}
}

func TestGitEntryNamesTheAddressGitContactsWithoutItsPassword(t *testing.T) {
	repo := gittest.InitRepo(t)
	gittest.CommitFile(t, repo, "a.txt", "a", "first")
	gittest.Run(t, repo, "remote", "add", "origin", "https://deploy:s3cret@git.example.com/a.git")
	gittest.Run(t, repo, "remote", "set-url", "--push", "origin", "https://push.example.com/a.git")
	gittest.Run(t, repo, "remote", "add", "team", "/srv/git/team.git")
	gittest.Run(t, repo, "remote", "add", "fork", "https://git.example.com/fork.git?key=hidden")

	tests := []struct {
		args        []string
		destination string
	}{
		{[]string{"fetch", "team"}, "/srv/git/team.git"},
		{[]string{"fetch"}, "https://" + gitexec.RedactedSecret + "@git.example.com/a.git"},
		{[]string{"push"}, "https://push.example.com/a.git"},
		{[]string{"push", "--all", "team"}, "/srv/git/team.git"},
		{[]string{"fetch", "fork"}, "https://git.example.com/fork.git?" + gitexec.RedactedSecret},
		{[]string{"fetch", "--all"}, "https://git.example.com/fork.git?" + gitexec.RedactedSecret + ", https://" + gitexec.RedactedSecret + "@git.example.com/a.git, /srv/git/team.git"},
		{[]string{"remote", "update"}, "https://git.example.com/fork.git?" + gitexec.RedactedSecret + ", https://" + gitexec.RedactedSecret + "@git.example.com/a.git, /srv/git/team.git"},
		{[]string{"clone", "--", "https://me:tok@example.com/b.git?key=k", "b"}, "https://" + gitexec.RedactedSecret + "@example.com/b.git?" + gitexec.RedactedSecret},
	}
	for _, tt := range tests {
		e, ok := GitEntry(context.Background(), gitexec.Command{Dir: repo, Args: tt.args}, gitexec.Result{}, nil)
		if !ok || e.Kind != Git || e.Destination != tt.destination || e.Outcome != "Done" {
			t.Errorf("GitEntry(%q) = %+v, want destination %q", tt.args, e, tt.destination)
		}
	}
	clone, _ := GitEntry(context.Background(), gitexec.Command{Args: []string{"clone", "--", "https://me:tok@example.com/b.git?key=k", "b"}}, gitexec.Result{}, nil)
	if strings.Contains(clone.Action, "tok@") || strings.Contains(clone.Action, "key=k") {
		t.Errorf("action keeps a secret: %q", clone.Action)
	}

	gittest.Run(t, repo, "config", "branch.main.remote", "origin")
	gittest.Run(t, repo, "config", "branch.main.merge", "refs/heads/main")
	gittest.Run(t, repo, "config", "remote.pushDefault", "team")
	if e, _ := GitEntry(context.Background(), gitexec.Command{Dir: repo, Args: []string{"push"}}, gitexec.Result{}, nil); e.Destination != "/srv/git/team.git" {
		t.Errorf("push with remote.pushDefault went to %q", e.Destination)
	}
}

func TestGitEntrySaysHowTheCommandEnded(t *testing.T) {
	cmd := gitexec.Command{Dir: t.TempDir(), Args: []string{"clone", "--", "/nowhere", "b"}}
	if e, _ := GitEntry(context.Background(), cmd, gitexec.Result{ExitCode: 128}, nil); e.Outcome != "Failed, exit 128" {
		t.Errorf("exit 128: %q", e.Outcome)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if e, _ := GitEntry(ctx, cmd, gitexec.Result{}, context.Canceled); e.Outcome != "Stopped" {
		t.Errorf("cancelled: %q", e.Outcome)
	}
}

func TestReachesGivesTheAddressesAsGitHasThem(t *testing.T) {
	repo := gittest.InitRepo(t)
	gittest.Run(t, repo, "remote", "add", "origin", "https://deploy:s3cret@git.example.com/a.git")
	tests := []struct {
		args      []string
		addresses []string
		network   bool
	}{
		{[]string{"fetch", "origin"}, []string{"https://deploy:s3cret@git.example.com/a.git"}, true},
		{[]string{"submodule", "update", "--init"}, nil, true},
		{[]string{"submodule", "update", "--no-fetch"}, nil, false},
		{[]string{"status"}, nil, false},
	}
	for _, tt := range tests {
		addresses, network := Reaches(context.Background(), gitexec.Command{Dir: repo, Args: tt.args})
		if network != tt.network || !slices.Equal(addresses, tt.addresses) {
			t.Errorf("Reaches(%q) = %q, %v", tt.args, addresses, network)
		}
	}
	e, _ := GitEntry(context.Background(), gitexec.Command{Dir: repo, Args: []string{"fetch"}}, gitexec.Result{}, &Blocked{Message: "Offline."})
	if e.Outcome != "Blocked" {
		t.Errorf("a refused fetch ended %q", e.Outcome)
	}
}
