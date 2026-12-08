package ledger

import (
	"context"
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

	tests := []struct {
		args        []string
		destination string
	}{
		{[]string{"fetch", "team"}, "/srv/git/team.git"},
		{[]string{"fetch"}, "https://" + gitexec.RedactedSecret + "@git.example.com/a.git"},
		{[]string{"push"}, "https://push.example.com/a.git"},
		{[]string{"fetch", "--all"}, "https://" + gitexec.RedactedSecret + "@git.example.com/a.git, /srv/git/team.git"},
		{[]string{"clone", "--", "https://me:tok@example.com/b.git", "b"}, "https://" + gitexec.RedactedSecret + "@example.com/b.git"},
	}
	for _, tt := range tests {
		e, ok := GitEntry(context.Background(), gitexec.Command{Dir: repo, Args: tt.args}, gitexec.Result{}, nil)
		if !ok || e.Kind != Git || e.Destination != tt.destination || e.Outcome != "Done" {
			t.Errorf("GitEntry(%q) = %+v, want destination %q", tt.args, e, tt.destination)
		}
		if strings.Contains(e.Action, "s3cret") || strings.Contains(e.Action, "tok@") {
			t.Errorf("action keeps a password: %q", e.Action)
		}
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
