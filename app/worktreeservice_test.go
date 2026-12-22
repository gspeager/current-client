package app

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/board"
	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/internal/gittest"
)

func TestAWorktreeBeingCopiedIntoIsNotRemoved(t *testing.T) {
	repo := gittest.InitRepo(t)
	gittest.CommitFile(t, repo, "a.txt", "a", "first")
	service := &WorktreeService{}
	path := filepath.Join(t.TempDir(), "one")
	if _, err := service.Add(repo, path, "one", true, nil); err != nil {
		t.Fatal(err)
	}
	service.copying.Store(git.PathKey(path), true)
	if err := service.Remove(repo, path, true); err == nil || !strings.Contains(err.Error(), "still being copied") {
		t.Errorf("removing it during a copy = %v", err)
	}
	service.copying.Clear()
	if err := service.Remove(repo, path, true); err != nil {
		t.Errorf("removing it after = %v", err)
	}
}

func TestBoardColumnListsWhatCollidesFirst(t *testing.T) {
	var column board.Column
	for i := range 3 * mostBoardFiles {
		change := git.TreeChange{Added: 2, Removed: 1}
		change.Path, change.Status = fmt.Sprintf("file-%d", i), "M"
		column.Files = append(column.Files, change)
	}
	last := column.Files[len(column.Files)-1].Path
	info := boardColumn(column, map[string]bool{last: true, "committed": true})
	if info.Changed != 300 || len(info.Files) != mostBoardFiles || info.Added != 600 || info.Removed != 300 {
		t.Errorf("%d changed, %d listed, +%d -%d", info.Changed, len(info.Files), info.Added, info.Removed)
	}
	if info.Files[0].Path != last || info.Files[1].Path != "file-0" {
		t.Errorf("listed %v first, want %s", info.Files[:2], last)
	}
	if none := boardColumn(board.Column{}, nil); none.Files == nil || none.Changed != 0 {
		t.Errorf("a clean column = %+v", none)
	}
}
