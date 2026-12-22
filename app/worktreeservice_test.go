package app

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gspeager/current-client/core/board"
	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/internal/gittest"
)

func TestAWorktreeBeingCopiedIntoIsNotRemoved(t *testing.T) {
	useTempSettings(t)
	repo := gittest.InitRepo(t)
	gittest.CommitFile(t, repo, "a.txt", "a", "first")
	writeIn(t, repo, ".gitignore", "*.log\n")
	var choices []CopyChoice
	for i := range 300 {
		name := fmt.Sprintf("%d.log", i)
		writeIn(t, repo, name, "log")
		choices = append(choices, CopyChoice{Path: name, Chosen: true})
	}
	service := &WorktreeService{}
	path := filepath.Join(t.TempDir(), "one")
	added := make(chan error)
	go func() {
		_, err := service.Add(repo, path, "one", true, choices)
		added <- err
	}()
	marked := false
	for done := false; !done; {
		service.copying.Range(func(any, any) bool { marked = true; return false })
		select {
		case err := <-added:
			if err != nil {
				t.Fatal(err)
			}
			done = true
		case <-time.After(time.Millisecond):
		}
	}
	if !marked {
		t.Error("a copy isn't marked while it runs")
	}
	service.copying.Store(git.PathKey(path), true)
	if err := service.Remove(repo, path, true); err == nil || !strings.Contains(err.Error(), "still being copied") {
		t.Errorf("removing it during a copy = %v", err)
	}
	service.copying.Clear()
	taskResults.Started(git.PathKey(path), "npm:setup")
	if err := service.Remove(repo, path, true); err == nil || !strings.Contains(err.Error(), "still running") {
		t.Errorf("removing it during its setup = %v", err)
	}
	taskResults.Ended(git.PathKey(path), "npm:setup", nil)
	if err := new(TaskService).AddCustom(path, "pass", "exit 0"); err != nil {
		t.Fatal(err)
	}
	approveTask(t, path, "custom:pass")
	removingWorktrees.Store(git.PathKey(path), true)
	if err := new(TaskService).Run(path, "custom:pass", "r"); err == nil || !strings.Contains(err.Error(), "being removed") {
		t.Errorf("running a task as it's removed = %v", err)
	}
	removingWorktrees.Clear()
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
