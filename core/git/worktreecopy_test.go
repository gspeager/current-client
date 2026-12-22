package git

import (
	"context"
	"errors"
	"maps"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/gspeager/current-client/internal/gittest"
)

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
	gittest.WriteFile(t, repo, ".gitignore", ".env\nnode_modules/\nbuild/\n.worktrees/\n*.local\n")
	gittest.WriteFile(t, repo, "build/kept.txt", "tracked")
	gittest.Run(t, repo, "add", "-f", ".gitignore", "build/kept.txt")
	gittest.Run(t, repo, "commit", "-qm", "first")
	gittest.WriteFile(t, repo, ".env", "TOKEN=1")
	gittest.WriteFile(t, repo, "conf/.env", "TOKEN=2")
	gittest.WriteFile(t, repo, "build/out.txt", "built")
	gittest.WriteFile(t, repo, "node_modules/a/index.js", "a")
	gittest.WriteFile(t, repo, "node_modules/b/index.js", "b")
	gittest.WriteFile(t, repo, "notes.txt", "untracked")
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
		gittest.WriteFile(t, repo, WorktreeIncludeFile, tt.include)
		got, err := IgnoredPaths(ctx, repo)
		if err != nil || !reflect.DeepEqual(got, tt.want) {
			t.Errorf("with %q = %+v, %v\nwant %+v", tt.include, got, err, tt.want)
		}
	}
}

func TestCopyIgnored(t *testing.T) {
	repo, worktree := worktreeCopyRepo(t)
	gittest.WriteFile(t, worktree, "conf/.env", "its own")
	gittest.WriteFile(t, repo, "secret.local", "only ignored where it came from")
	gittest.WriteFile(t, worktree, ".gitignore", ".env\nnode_modules/\nbuild/\n")

	// Itself too: the folder it's in is ignored, and would be copied into itself.
	paths := []string{".env", "conf/.env", "build/out.txt", "build/kept.txt", "notes.txt", "node_modules/a/index.js", "node_modules/", "secret.local", ".worktrees/"}
	gittest.WriteFile(t, repo, WorktreeIncludeFile, "node_modules/a/\n")
	got, err := CopyIgnored(context.Background(), repo, worktree, paths)
	want := CopyResult{Files: 4, Secrets: []string{".env"}, Skipped: []CopySkip{
		{Reason: CopyGone, Path: "build/kept.txt"},
		{Reason: CopyGone, Path: "notes.txt"},
		{Reason: CopyGone, Path: ".worktrees/"},
		{Reason: CopyKept, Path: "conf/.env"},
		{Reason: CopyNotIgnored, Path: "secret.local"},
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
	gittest.WriteFile(t, worktree, ".env", "TOKEN=changed")
	if got := contentOf(t, repo, ".env"); got != "TOKEN=1" {
		t.Errorf("changing the copy changed the original to %q", got)
	}
}

func reasons(skipped []CopySkip) map[string]string {
	byPath := map[string]string{}
	for _, s := range skipped {
		byPath[s.Path] = s.Reason
	}
	return byPath
}

func TestCopyIgnoredFollowsTheNewBranchsRules(t *testing.T) {
	repo, worktree := worktreeCopyRepo(t)
	gittest.WriteFile(t, repo, ".gitignore", "data/\nmixed/\nn/\n")
	gittest.WriteFile(t, repo, "data/out.bin", "built")
	gittest.WriteFile(t, repo, "data/sub/keep.env", "TOKEN=1")
	gittest.WriteFile(t, repo, "mixed/.gitignore", "*.env\n")
	gittest.WriteFile(t, repo, "mixed/a.env", "TOKEN=2")
	// Ignores itself and all beside it, as Python's and Husky's folders do.
	gittest.WriteFile(t, repo, ".venv/.gitignore", "*\n")
	gittest.WriteFile(t, repo, ".venv/lib/a.py", "a")
	gittest.WriteFile(t, repo, "n/repo/a.txt", "a")
	gittest.Run(t, filepath.Join(repo, "n/repo"), "init", "-q")
	gittest.WriteFile(t, worktree, ".gitignore", "data/*\n!data/sub/\ndata/sub/*\n!data/sub/keep.env\nn/*\n!n/repo/\n")

	got, err := CopyIgnored(context.Background(), repo, worktree, []string{"data/", "mixed/", "n/", ".venv/lib/a.py", ".venv/lib/"})
	if err != nil {
		t.Fatal(err)
	}
	left := gittest.Run(t, worktree, "status", "--porcelain", "--untracked-files=all")
	if left != "M .gitignore" || got.Files != 3 || len(got.Secrets) != 0 {
		t.Errorf("result = %+v, with changes\n%s", got, left)
	}
	want := map[string]string{"data/sub/keep.env": CopyNotIgnored, "mixed/.gitignore": CopyNotIgnored, "mixed/a.env": CopyNotIgnored}
	why := reasons(got.Skipped)
	if why["n/repo/a.txt"] != CopyNotIgnored || why["n/repo/.git/HEAD"] != CopyNotIgnored {
		t.Errorf("a nested repository: %v", why)
	}
	maps.DeleteFunc(why, func(name, _ string) bool { return strings.HasPrefix(name, "n/repo/") })
	if !reflect.DeepEqual(why, want) {
		t.Errorf("left out %v, want %v", why, want)
	}
	for _, emptied := range []string{"n", "mixed", "data/sub"} {
		if _, err := os.Lstat(filepath.Join(worktree, emptied)); err == nil {
			t.Errorf("%s was left behind, empty", emptied)
		}
	}
	if got := contentOf(t, worktree, ".venv/lib/a.py"); got != "a" {
		t.Errorf("a folder that ignores itself = %q", got)
	}
}

func TestCopyIgnoredLeavesASubmodulesPlaceEmpty(t *testing.T) {
	repo, worktree := worktreeCopyRepo(t)
	gittest.WriteFile(t, repo, ".gitignore", "lib/\n.worktrees/\n")
	gittest.WriteFile(t, repo, "lib/.gitignore", "*\n")
	gittest.WriteFile(t, repo, "lib/one/s.env", "TOKEN=1")
	gittest.WriteFile(t, repo, "lib/two.txt", "two")
	head := gittest.Run(t, repo, "rev-parse", "HEAD")
	gittest.Run(t, worktree, "update-index", "--add", "--cacheinfo", "160000,"+head+",lib/one")
	gittest.Run(t, worktree, "commit", "-qm", "a submodule")

	got, err := CopyIgnored(context.Background(), repo, worktree, []string{"lib/"})
	if why := reasons(got.Skipped); err != nil || why["lib/one"] != CopyKept || contentOf(t, worktree, "lib/one/s.env") != "missing" {
		t.Errorf("result = %+v, %v", got, err)
	}
	if got := contentOf(t, worktree, "lib/two.txt"); got != "two" {
		t.Errorf("beside it = %q", got)
	}
}

func TestCopyIgnoredKnowsAFileByAnotherSpelling(t *testing.T) {
	if runtime.GOOS != "darwin" {
		t.Skip("needs a disk that ignores case and how accents are written")
	}
	repo, worktree := worktreeCopyRepo(t)
	gittest.WriteFile(t, worktree, "Conf/app.env", "example")
	gittest.Run(t, worktree, "add", "-f", "Conf/app.env")
	gittest.Run(t, worktree, "commit", "-qm", "an example")
	gittest.Run(t, worktree, "sparse-checkout", "set", "--no-cone", "/*", "!/Conf/")
	gittest.WriteFile(t, worktree, ".gitignore", "conf/\ndata/*\n!data/caf\u00e9.env\n")
	gittest.WriteFile(t, repo, ".gitignore", "conf/\ndata/\nmixed/\n")
	gittest.WriteFile(t, repo, "mixed/.GITIGNORE", "*.env\n")
	gittest.WriteFile(t, repo, "mixed/a.env", "TOKEN=3")
	gittest.WriteFile(t, repo, "conf/app.env", "TOKEN=1")
	gittest.WriteFile(t, repo, "data/cafe\u0301.env", "TOKEN=2")

	got, err := CopyIgnored(context.Background(), repo, worktree, []string{"conf/", "data/", "mixed/"})
	want := map[string]string{
		"conf/app.env": CopyNotIgnored, "data/cafe\u0301.env": CopyNotIgnored,
		"mixed/.GITIGNORE": CopyNotIgnored, "mixed/a.env": CopyNotIgnored,
	}
	if why := reasons(got.Skipped); err != nil || !reflect.DeepEqual(why, want) || !reflect.DeepEqual(got.Secrets, []string{"conf/.env"}) {
		t.Errorf("result = %+v, %v", got, err)
	}
}

func TestCopyIgnoredCarriesOnPastAPathGitRefuses(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("links need a privilege there, and names can't hold a colon")
	}
	repo, worktree := worktreeCopyRepo(t)
	gittest.WriteFile(t, repo, ".gitignore", ".env\n:*\nnode_modules/\nconf/keys/\nkit/\n")
	gittest.WriteFile(t, worktree, ".gitignore", ".env\n:*\nnode_modules/\nconf/keys/\n")
	gittest.WriteFile(t, repo, "conf/keys/a.pem", "key")
	gittest.WriteFile(t, repo, "kit/a.txt", "not ignored there")
	gittest.WriteFile(t, repo, ":memory:", "db")
	gittest.WriteFile(t, repo, ":(x)y", "odd")
	gittest.WriteFile(t, worktree, "other/own.txt", "own")
	if err := os.Symlink("other", filepath.Join(worktree, "conf")); err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(os.Mkdir(filepath.Join(worktree, "node_modules"), 0o755), os.Symlink("../other", filepath.Join(worktree, "node_modules/a"))); err != nil {
		t.Fatal(err)
	}
	got, err := CopyIgnored(context.Background(), repo, worktree, []string{"conf/.env", "conf/keys/", "kit/", ".env", ":memory:", ":(x)y", "node_modules/"})
	if err != nil || got.Files != 4 {
		t.Errorf("result = %+v, %v", got, err)
	}
	if why := reasons(got.Skipped); why["conf/.env"] != CopyFailed || why["conf/keys/"] != CopyFailed || why["kit/"] != CopyNotIgnored || why["node_modules/a"] != CopyKept {
		t.Errorf("left out %v", why)
	}
	if entries, _ := os.ReadDir(filepath.Join(worktree, "other")); len(entries) != 1 {
		t.Errorf("copied through a link: %v", entries)
	}
}

func TestCopyIgnoredLeavesOutWhatLeadsElsewhere(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("links need a privilege there")
	}
	repo, worktree := worktreeCopyRepo(t)
	outside := t.TempDir()
	gittest.WriteFile(t, outside, "private.txt", "private")
	for link, to := range map[string]string{
		"node_modules/inside":   "a/index.js",
		"node_modules/dangling": "later.js",
		"node_modules/absolute": filepath.Join(outside, "private.txt"),
		"node_modules/up":       "../../elsewhere",
		"node_modules/circle":   "circle",
	} {
		if err := os.Symlink(to, filepath.Join(repo, link)); err != nil {
			t.Fatal(err)
		}
	}
	gittest.WriteFile(t, repo, "node_modules/linked/.git", "gitdir: ../../.git/worktrees/one\n")
	if err := os.Chmod(filepath.Join(repo, "node_modules/a"), 0o700); err != nil {
		t.Fatal(err)
	}
	// A socket's whole path has a short limit.
	t.Chdir(filepath.Join(repo, "node_modules"))
	socket, err := net.Listen("unix", "socket")
	if err != nil {
		t.Fatal(err)
	}
	defer socket.Close()

	got, err := CopyIgnored(context.Background(), repo, worktree, []string{"node_modules/"})
	want := map[string]string{
		"node_modules/absolute": CopyOutside, "node_modules/up": CopyOutside, "node_modules/circle": CopyOutside,
		"node_modules/linked": CopySpecial, "node_modules/socket": CopySpecial,
	}
	if err != nil || got.Files != 2 || !reflect.DeepEqual(reasons(got.Skipped), want) {
		t.Errorf("result = %+v, %v", got, err)
	}
	if info, err := os.Stat(filepath.Join(worktree, "node_modules/a")); err != nil {
		t.Error(err)
	} else if info.Mode().Perm() != 0o700 {
		t.Errorf("a private folder became %v", info.Mode())
	}
	if got := contentOf(t, worktree, "node_modules/inside"); got != "a" {
		t.Errorf("a link inside reads %q", got)
	}
	if to, err := os.Readlink(filepath.Join(worktree, "node_modules/dangling")); to != "later.js" {
		t.Errorf("a link to nothing yet = %q, %v", to, err)
	}
	for _, name := range []string{"absolute", "up", "circle", "linked", "socket"} {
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
	gittest.WriteFile(t, repo, "node_modules/z/index.js", "z")
	if err := os.Chmod(filepath.Join(repo, "node_modules/b/index.js"), 0); err != nil {
		t.Fatal(err)
	}
	// Kept, but nothing is said of it: the whole folder failed.
	gittest.WriteFile(t, worktree, "node_modules/a/index.js", "own")

	got, err := CopyIgnored(context.Background(), repo, worktree, []string{"node_modules/", ".env"})
	if err != nil || got.Files != 1 || len(got.Skipped) != 1 || got.Skipped[0].Reason != CopyFailed || got.Skipped[0].Path != "node_modules/" || got.Skipped[0].Detail == "" {
		t.Errorf("result = %+v, %v", got, err)
	}
	entries, err := os.ReadDir(filepath.Join(worktree, "node_modules"))
	if err != nil || len(entries) != 1 || entries[0].Name() != "a" {
		t.Errorf("left behind = %v, %v", entries, err)
	}
	if got := contentOf(t, worktree, ".env"); got != "TOKEN=1" {
		t.Errorf(".env = %q", got)
	}
}

func TestAnOrdinaryCopyKeepsModeAndTime(t *testing.T) {
	from, to := t.TempDir(), t.TempDir()
	gittest.WriteFile(t, from, "run.sh", "#!/bin/sh\n")
	when := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	file := filepath.Join(from, "run.sh")
	if err := errors.Join(os.Chmod(file, 0o500), os.Chtimes(file, when, when)); err != nil {
		t.Fatal(err)
	}
	in, err := os.Open(file)
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	target, err := os.OpenRoot(to)
	if err != nil {
		t.Fatal(err)
	}
	defer target.Close()
	info, err := in.Stat()
	if err != nil {
		t.Fatal(err)
	}
	c := copier{target: target}
	if err := c.writeFile(in, "run.sh", info); err != nil {
		t.Fatal(err)
	}
	copied, err := os.Stat(filepath.Join(to, "run.sh"))
	if err != nil || copied.Mode() != info.Mode() || !copied.ModTime().Equal(when) {
		t.Errorf("copy = %v %v, %v", copied.Mode(), copied.ModTime(), err)
	}
}

func TestRemovingAgainSaysWhatItCouldNotRemove(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder that can't be changed")
	}
	dir := gittest.InitRepo(t)
	gittest.WriteFile(t, dir, "locked/.env", "TOKEN=1")
	if err := os.Chmod(filepath.Join(dir, "locked"), 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(filepath.Join(dir, "locked"), 0o700) })
	target, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer target.Close()
	c := copier{target: target, made: []madeEntry{{"locked/.env", madeFile}}}
	if err := c.takeBackUnignored(context.Background(), dir); err != nil || reasons(c.skipped)["locked/.env"] != CopyExposed {
		t.Errorf("taking back = %v, %+v", err, c.skipped)
	}
	c = copier{target: target, made: []madeEntry{{"locked/.env", madeFile}}}
	if err := c.undo(0); err == nil || reasons(c.skipped)["locked/.env"] != CopyStuck {
		t.Errorf("undo = %v, %+v", err, c.skipped)
	}
}
