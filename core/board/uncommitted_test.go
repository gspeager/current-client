package board

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gspeager/current-client/internal/gittest"
)

func others(t *testing.T, dir string) []string {
	t.Helper()
	found, err := OtherWorktrees(context.Background(), dir)
	if err != nil {
		t.Fatalf("OtherWorktrees: %v", err)
	}
	var all []string
	for _, u := range found {
		all = append(all, fmt.Sprintf("%s %q %d", filepath.Base(u.Path), u.Branch, u.Changed))
	}
	return all
}

func TestOtherWorktrees(t *testing.T) {
	main, one, two := boardRepo(t)
	root := filepath.Dir(main)
	expect(t, "clean ones", others(t, main), nil)

	detached, gone := filepath.Join(root, "detached"), filepath.Join(root, "gone")
	gittest.Run(t, main, "worktree", "add", "-q", "--detach", detached)
	gittest.Run(t, main, "worktree", "add", "-q", "-b", "gone", gone)
	if err := os.RemoveAll(gone); err != nil {
		t.Fatal(err)
	}
	gittest.WriteFile(t, main, "shared.txt", "mine\n")
	gittest.WriteFile(t, one, "shared.txt", "one\n")
	if err := os.Mkdir(filepath.Join(one, "new"), 0o755); err != nil {
		t.Fatal(err)
	}
	gittest.WriteFile(t, one, "new/a.txt", "a\n")
	gittest.WriteFile(t, one, "new/b.txt", "b\n")
	gittest.WriteFile(t, detached, "other.txt", "detached\n")
	expect(t, "from main", others(t, main), []string{`detached "" 1`, `one "one" 3`})
	expect(t, "from one", others(t, one), []string{`main "main" 1`, `detached "" 1`})

	if err := os.WriteFile(filepath.Join(two, ".git"), []byte("gitdir: nowhere"), 0o644); err != nil {
		t.Fatal(err)
	}
	expect(t, "with one that can't be read", others(t, main), []string{`detached "" 1`, `one "one" 3`})
}

func TestOtherWorktreesFromASubmoduleLeavesOutItsOwn(t *testing.T) {
	library, super := gittest.InitRepo(t), gittest.InitRepo(t)
	gittest.CommitFile(t, library, "lib.txt", "a\n", "library")
	gittest.CommitFile(t, super, "app.txt", "a\n", "app")
	gittest.Run(t, super, "-c", "protocol.file.allow=always", "submodule", "add", "-q", library, "lib")
	module := filepath.Join(super, "lib")
	gittest.Run(t, module, "worktree", "add", "-q", "-b", "side", filepath.Join(t.TempDir(), "side"))
	gittest.WriteFile(t, module, "lib.txt", "b\n")

	expect(t, "from the submodule", others(t, module), nil)
}

func TestOtherWorktreesInAPartialCloneFetchNothing(t *testing.T) {
	origin := gittest.InitRepo(t)
	content := strings.Repeat("line\n", 50)
	gittest.CommitFile(t, origin, "old.txt", content, "base")
	gittest.Run(t, origin, "rm", "-q", "old.txt")
	gittest.Run(t, origin, "commit", "-qm", "remove")
	gittest.Run(t, origin, "config", "uploadpack.allowFilter", "true")
	root := t.TempDir()
	gittest.Run(t, root, "clone", "-q", "--filter=blob:none", "file://"+filepath.ToSlash(origin), "partial")
	partial, other := filepath.Join(root, "partial"), filepath.Join(root, "other")
	gittest.Run(t, partial, "worktree", "add", "-q", "-b", "other", other)
	gittest.Run(t, other, "reset", "-q", "--soft", "HEAD~1")
	gittest.WriteFile(t, other, "new.txt", content+"more\n")
	gittest.Run(t, other, "add", "new.txt")
	missing := func() string { return gittest.Run(t, partial, "rev-list", "--objects", "--all", "--missing=print") }
	before := missing()

	expect(t, "a staged rename", others(t, partial), []string{`other "other" 2`})
	if after := missing(); after != before {
		t.Errorf("files were fetched: missing was\n%s\nand is\n%s", before, after)
	}
}

func TestOtherWorktreesLeavesTheIndexAlone(t *testing.T) {
	main, one, _ := boardRepo(t)
	gittest.WriteFile(t, one, "new.txt", "new\n")
	// A file touched but not changed is what makes a plain status write the index.
	touched := time.Now().Add(-time.Hour)
	if err := os.Chtimes(filepath.Join(one, "shared.txt"), touched, touched); err != nil {
		t.Fatal(err)
	}
	index := gittest.Run(t, one, "rev-parse", "--path-format=absolute", "--git-path", "index")
	before, err := os.ReadFile(index)
	if err != nil {
		t.Fatal(err)
	}

	expect(t, "the change", others(t, main), []string{`one "one" 1`})
	if after, err := os.ReadFile(index); err != nil || !bytes.Equal(after, before) {
		t.Errorf("the index was written, or can't be read: %v", err)
	}
}
