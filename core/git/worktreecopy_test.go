package git

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func put(t *testing.T, dir, name, content string) {
	t.Helper()
	file := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func contentOf(t *testing.T, dir, name string) string {
	t.Helper()
	content, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(name)))
	if err != nil {
		return "missing"
	}
	return string(content)
}

func worktreeCopyRepo(t *testing.T) (repo, worktree string) {
	t.Helper()
	repo = gittest.InitRepo(t)
	put(t, repo, ".gitignore", ".env\nnode_modules/\nbuild/\n.worktrees/\n*.local\n")
	put(t, repo, "build/kept.txt", "tracked")
	gittest.Run(t, repo, "add", "-f", ".gitignore", "build/kept.txt")
	gittest.Run(t, repo, "commit", "-qm", "first")
	put(t, repo, ".env", "TOKEN=1")
	put(t, repo, "conf/.env", "TOKEN=2")
	put(t, repo, "build/out.txt", "built")
	put(t, repo, "node_modules/a/index.js", "a")
	put(t, repo, "node_modules/b/index.js", "b")
	put(t, repo, "notes.txt", "untracked")
	worktree = filepath.Join(repo, ".worktrees", "one")
	if err := AddWorktree(context.Background(), repo, worktree, "one", true, ""); err != nil {
		t.Fatal(err)
	}
	return repo, worktree
}

func TestIgnoredPathsAndTheIncludeFile(t *testing.T) {
	ctx := context.Background()
	repo, _ := worktreeCopyRepo(t)
	for _, tt := range []struct {
		include string
		want    []IgnoredPath
	}{
		// Not .worktrees/, which holds the other worktree, nor the tracked or untracked file.
		{"", []IgnoredPath{{".env", false}, {"build/out.txt", false}, {"conf/.env", false}, {"node_modules/", false}}},
		{"node_modules/\n.env\n!conf/.env\nbuild/\nnotes.txt\n.gitignore\n", []IgnoredPath{{".env", true}, {"build/out.txt", true}, {"conf/.env", false}, {"node_modules/", true}}},
		{"node_modules/a/\n", []IgnoredPath{{".env", false}, {"build/out.txt", false}, {"conf/.env", false}, {"node_modules/", false}, {"node_modules/a/index.js", true}}},
	} {
		put(t, repo, WorktreeIncludeFile, tt.include)
		got, err := IgnoredPaths(ctx, repo)
		if err != nil || !reflect.DeepEqual(got, tt.want) {
			t.Errorf("with %q = %+v, %v\nwant %+v", tt.include, got, err, tt.want)
		}
	}
}

func TestCopyIgnored(t *testing.T) {
	repo, worktree := worktreeCopyRepo(t)
	put(t, worktree, "conf/.env", "its own")
	put(t, repo, "secret.local", "only ignored where it came from")
	put(t, worktree, ".gitignore", ".env\nnode_modules/\nbuild/\n")

	// Itself too: the folder it's in is ignored, and would be copied into itself.
	paths := []string{".env", "conf/.env", "build/out.txt", "build/kept.txt", "notes.txt", "node_modules/", "secret.local", ".worktrees/"}
	got, err := CopyIgnored(context.Background(), repo, worktree, paths)
	want := CopyResult{Files: 4, Secrets: []string{".env"}, Skipped: []CopySkip{
		{Reason: CopyKept, Path: "conf/.env", Count: 1},
		{Reason: CopyNotIgnored, Path: "secret.local", Count: 1},
	}}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Errorf("result = %+v, %v\nwant %+v", got, err, want)
	}
	for name, content := range map[string]string{
		".env": "TOKEN=1", "conf/.env": "its own", "build/out.txt": "built", "node_modules/b/index.js": "b",
		"notes.txt": "missing", "secret.local": "missing", ".worktrees/one/.env": "missing",
	} {
		if got := contentOf(t, worktree, name); got != content {
			t.Errorf("%s = %q, want %q", name, got, content)
		}
	}
	put(t, worktree, ".env", "TOKEN=changed")
	if got := contentOf(t, repo, ".env"); got != "TOKEN=1" {
		t.Errorf("changing the copy changed the original to %q", got)
	}
}

func TestCopyIgnoredLeavesOutWhatLeadsElsewhere(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("links need a privilege there")
	}
	repo, worktree := worktreeCopyRepo(t)
	outside := t.TempDir()
	put(t, outside, "private.txt", "private")
	for link, to := range map[string]string{
		"node_modules/inside":   "a/index.js",
		"node_modules/dangling": "later.js",
		"node_modules/absolute": filepath.Join(outside, "private.txt"),
		"node_modules/up":       "../../elsewhere",
	} {
		if err := os.Symlink(to, filepath.Join(repo, link)); err != nil {
			t.Fatal(err)
		}
	}
	put(t, repo, "node_modules/linked/.git", "gitdir: ../../.git/worktrees/one\n")

	got, err := CopyIgnored(context.Background(), repo, worktree, []string{"node_modules/"})
	if err != nil || got.Files != 2 || !reflect.DeepEqual(got.Skipped, []CopySkip{
		{Reason: CopyOutside, Path: got.Skipped[0].Path, Count: 2},
		{Reason: CopySpecial, Path: "node_modules/linked", Count: 1},
	}) {
		t.Errorf("result = %+v, %v", got, err)
	}
	if got := contentOf(t, worktree, "node_modules/inside"); got != "a" {
		t.Errorf("a link inside reads %q", got)
	}
	if to, err := os.Readlink(filepath.Join(worktree, "node_modules/dangling")); to != "later.js" {
		t.Errorf("a link to nothing yet = %q, %v", to, err)
	}
	for _, name := range []string{"absolute", "up", "linked"} {
		if _, err := os.Lstat(filepath.Join(worktree, "node_modules", name)); !os.IsNotExist(err) {
			t.Errorf("%s was copied: %v", name, err)
		}
	}
}

func TestCopyIgnoredTakesBackAFolderThatFailsHalfway(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a file that can't be read")
	}
	repo, worktree := worktreeCopyRepo(t)
	put(t, repo, "node_modules/z/index.js", "z")
	if err := os.Chmod(filepath.Join(repo, "node_modules/b/index.js"), 0); err != nil {
		t.Fatal(err)
	}
	put(t, worktree, "node_modules/own.js", "own")

	got, err := CopyIgnored(context.Background(), repo, worktree, []string{"node_modules/", ".env"})
	if err != nil || got.Files != 1 || len(got.Skipped) != 1 || got.Skipped[0].Reason != CopyFailed || got.Skipped[0].Path != "node_modules/" || got.Skipped[0].Detail == "" {
		t.Errorf("result = %+v, %v", got, err)
	}
	entries, err := os.ReadDir(filepath.Join(worktree, "node_modules"))
	if err != nil || len(entries) != 1 || entries[0].Name() != "own.js" {
		t.Errorf("left behind = %v, %v", entries, err)
	}
	if got := contentOf(t, worktree, ".env"); got != "TOKEN=1" {
		t.Errorf(".env = %q", got)
	}
}
