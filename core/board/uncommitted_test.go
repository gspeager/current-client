package board

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"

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
