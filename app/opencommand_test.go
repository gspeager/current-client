package app

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestOpenCommands(t *testing.T) {
	useTempSettings(t)
	repo, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	gittest.Run(t, repo, "init", "-q", "-b", "main")
	gittest.Run(t, repo, "config", "user.name", "T")
	gittest.Run(t, repo, "config", "user.email", "t@example.com")
	src := filepath.Join(repo, "src")
	for _, dir := range []string{"history", "src/old"} {
		if err := os.MkdirAll(filepath.Join(repo, dir), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"top.txt", "src/a file.txt", "src/gone.txt", "src/old/x.txt", "src/was.txt", "src/topic", "history/x.txt"} {
		writeIn(t, repo, name, name)
	}
	gittest.Run(t, repo, "add", ".")
	gittest.Run(t, repo, "commit", "-qm", "first")
	first := gittest.Run(t, repo, "rev-parse", "HEAD")
	gittest.Run(t, repo, "rm", "-q", "src/gone.txt", "src/old/x.txt")
	gittest.Run(t, repo, "commit", "-qm", "second")
	gittest.Run(t, repo, "branch", "topic")
	gittest.Run(t, repo, "update-ref", "refs/remotes/origin/review", "HEAD")
	writeIn(t, repo, "src/new.txt", "new")
	// As a pattern, it would match was.txt, which has a commit.
	writeIn(t, repo, "src/[w]as.txt", "new")
	outside := t.TempDir()
	writeIn(t, outside, "loose.txt", "loose")

	at := func(view, target string) OpenRequestInfo {
		return OpenRequestInfo{Path: repo, View: view, Target: target}
	}
	var s RepositoryService
	for _, tt := range []struct {
		name string
		dir  string
		args []string
		want OpenRequestInfo
	}{
		{"history", src, []string{"history"}, at(viewHistory, "")},
		{"history of a branch, before a file of its name", src, []string{"history", "topic"}, at(viewHistory, "refs/heads/topic")},
		{"history of that file", src, []string{"history", "./topic"}, at(viewFileHistory, "src/topic")},
		{"history of a remote's branch", src, []string{"history", "origin/review"}, at(viewHistory, "refs/remotes/origin/review")},
		{"history of a deleted file", src, []string{"history", "gone.txt"}, at(viewFileHistory, "src/gone.txt")},
		{"history of a file in a deleted folder", src, []string{"history", "old/x.txt"}, at(viewFileHistory, "src/old/x.txt")},
		{"blame of a path with spaces", src, []string{"blame", "a file.txt"}, at(viewBlame, "src/a file.txt")},
		{"blame of a relative path", src, []string{"blame", "../top.txt"}, at(viewBlame, "top.txt")},
		{"blame from outside the repository", outside, []string{"blame", filepath.Join(src, "a file.txt")}, at(viewBlame, "src/a file.txt")},
		{"history of a file from outside the repository", outside, []string{"history", filepath.Join(repo, "top.txt")}, at(viewFileHistory, "top.txt")},
		{"show", src, []string{"show", first[:8]}, at(viewCommit, first)},
		{"handoff", repo, []string{"handoff"}, at(viewHandoff, "refs/heads/main")},
		{"handoff of a branch, with a flag", repo, []string{"--x", "handoff", "topic"}, at(viewHandoff, "refs/heads/topic")},
		{"a folder named like a command", repo, []string{"./history"}, OpenRequestInfo{Path: filepath.Join(repo, "history")}},
	} {
		s.TakeOpenRequests()
		QueueOpenArgs(tt.args, tt.dir)
		if taken := s.TakeOpenRequests(); len(taken) != 1 || taken[0] != tt.want {
			t.Errorf("%s: %+v, want %+v", tt.name, taken, tt.want)
		}
	}

	for _, tt := range []struct {
		dir     string
		args    []string
		problem string
	}{
		{src, []string{"blame"}, "Name a file"},
		{src, []string{"show"}, "Name a commit"},
		{src, []string{"blame", "a", "file.txt"}, "quotes"},
		{src, []string{"blame", "missing.txt"}, "missing.txt isn't a file here"},
		{src, []string{"blame", "gone.txt"}, "gone.txt isn't a file here"},
		{src, []string{"blame", "[w]as.txt"}, "[w]as.txt has no commits on the current branch"},
		{src, []string{"blame", "new.txt"}, "new.txt has no commits on the current branch"},
		{repo, []string{"history", "src"}, "src is a folder"},
		{repo, []string{"history", "nothing"}, "no branch or file called nothing"},
		{repo, []string{"show", "abcdef1"}, "no commit abcdef1"},
		{repo, []string{"show", "^HEAD"}, "no commit ^HEAD"},
		{repo, []string{"handoff", "topic~1"}, "no branch topic~1"},
		{repo, []string{"handoff", "TOPIC"}, "no branch TOPIC"},
		{repo, []string{"handoff", "nothing"}, "no branch nothing"},
		{outside, []string{"blame", "loose.txt"}, "Not a Git repository"},
		{outside, []string{"handoff"}, "Not a Git repository"},
		// A web page can only offer a link, which only ever opens a repository.
		{repo, []string{"current-client://show?commit=" + first}, "link isn't one"},
	} {
		s.TakeOpenRequests()
		QueueOpenArgs(tt.args, tt.dir)
		taken := s.TakeOpenRequests()
		if len(taken) != 1 || taken[0].Path != "" || taken[0].View != "" || !strings.Contains(taken[0].Problem, tt.problem) {
			t.Errorf("%v: %+v, want %q", tt.args, taken, tt.problem)
		}
	}

	s.TakeOpenRequests()
	QueueOpenArgs([]string{"show", first, link(repo)}, repo)
	if taken := s.TakeOpenRequests(); len(taken) != 1 || taken[0].View != "" || !taken[0].Confirm {
		t.Errorf("a command beside a link: %+v", taken)
	}
}

func TestOpenCommandsKnowAFileByAnotherPath(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("links need a privilege there")
	}
	useTempSettings(t)
	repo := gittest.InitRepo(t)
	if err := os.MkdirAll(filepath.Join(repo, "src", "deep"), 0o755); err != nil {
		t.Fatal(err)
	}
	gittest.CommitFile(t, repo, "src/deep/a.txt", "a", "first")
	gittest.CommitFile(t, repo, "top.txt", "top", "second")
	linked := filepath.Join(t.TempDir(), "linked")
	if err := os.Symlink(filepath.Join(repo, "src", "deep"), linked); err != nil {
		t.Fatal(err)
	}
	type command struct{ dir, file, want string }
	commands := []command{{linked, "a.txt", "src/deep/a.txt"}, {linked, "../../top.txt", "top.txt"}}
	if _, err := os.Stat(filepath.Join(repo, "TOP.TXT")); err == nil {
		commands = append(commands, command{repo, "TOP.TXT", "top.txt"}, command{repo, "SRC/deep/A.txt", "src/deep/a.txt"})
	}
	var s RepositoryService
	for _, tt := range commands {
		s.TakeOpenRequests()
		QueueOpenArgs([]string{"blame", tt.file}, tt.dir)
		if taken := s.TakeOpenRequests(); len(taken) != 1 || taken[0].Target != tt.want {
			t.Errorf("%s in %s: %+v, want %s", tt.file, tt.dir, taken, tt.want)
		}
	}
}

func TestACommandOnAFileOpensALinkedRepositoryAsTheOthersDo(t *testing.T) {
	useTempSettings(t)
	repo := gittest.InitRepo(t)
	gittest.CommitFile(t, repo, "a.txt", "a", "first")
	linked := filepath.Join(t.TempDir(), "linked")
	if err := os.Symlink(repo, linked); err != nil {
		if runtime.GOOS == "windows" {
			t.Skip("links need a privilege there")
		}
		t.Fatal(err)
	}
	var s RepositoryService
	for _, command := range [][]string{{"show", "HEAD"}, {"blame", "a.txt"}, {"history", "a.txt"}} {
		s.TakeOpenRequests()
		QueueOpenArgs(command, linked)
		if taken := s.TakeOpenRequests(); len(taken) != 1 || taken[0].Path != linked {
			t.Errorf("%v: %+v, want %s", command, taken, linked)
		}
	}
}

// macOS delivers every word of the command line again as a file to open.
func TestLaunchArgumentsAreNotOpenedTwice(t *testing.T) {
	useTempSettings(t)
	repo := gittest.InitRepo(t)
	gittest.CommitFile(t, repo, "a.txt", "a", "first")
	var s RepositoryService
	s.TakeOpenRequests()
	launch := []string{"handoff", "main"}
	QueueOpenArgs(launch, repo)
	// A flag takes the word after it along, and macOS delivers neither.
	opened := openedByOS(append([]string{"-flag", filepath.Join(repo, "main")}, launch...), repo)
	for _, word := range launch {
		opened(word)
	}
	if taken := s.TakeOpenRequests(); len(taken) != 1 || taken[0].View != viewHandoff {
		t.Errorf("launching = %+v, want only Handoff", taken)
	}
	// Dropped on the app later, a folder of that name opens, and isn't a command.
	opened(filepath.Join(repo, "main"))
	opened("handoff")
	want := []OpenRequestInfo{{Path: filepath.Join(repo, "main")}, {Path: filepath.Join(repo, "handoff")}}
	if taken := s.TakeOpenRequests(); !slices.Equal(taken, want) {
		t.Errorf("opening later = %+v, want %+v", taken, want)
	}
}
