package app

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/internal/gittest"
)

func TestANewWorktreeWithTheCopyPassesTheSameTask(t *testing.T) {
	repo := taskRepo(t)
	writeIn(t, repo, "ignored.txt", "needed")
	// Fails where the file is missing, in sh and in cmd.
	if err := new(TaskService).AddCustom(repo, "needs", "sort ignored.txt"); err != nil {
		t.Fatal(err)
	}
	var s WorktreeService
	for name, want := range map[string]bool{"bare": false, "copied": true} {
		choices, err := s.CopyChoices(repo)
		if err != nil || len(choices) != 1 {
			t.Fatalf("choices = %+v, %v", choices, err)
		}
		choices[0].Chosen = name == "copied"
		worktree := filepath.Join(t.TempDir(), name)
		if _, err := s.Add(repo, worktree, name, true, choices); err != nil {
			t.Fatal(err)
		}
		runTask(t, worktree, "custom:needs")
		if got := resultOf(t, worktree, "custom:needs"); got.Passed != want {
			t.Errorf("%s: %+v, want passed %v", name, got, want)
		}
	}
}

func TestTheCopyChoiceIsRememberedForTheRepository(t *testing.T) {
	repo := taskRepo(t)
	writeIn(t, repo, ".gitignore", "*.local\n")
	gittest.Run(t, repo, "commit", "-qam", "ignore")
	for _, name := range []string{"a.local", "b.local", "c.local"} {
		writeIn(t, repo, name, name)
	}
	writeIn(t, repo, git.WorktreeIncludeFile, "b.local\n")
	var s WorktreeService
	chosen := func(dir string) map[string]bool {
		t.Helper()
		choices, err := s.CopyChoices(dir)
		if err != nil {
			t.Fatal(err)
		}
		paths := map[string]bool{}
		for i, c := range choices {
			if c.Chosen {
				paths[c.Path] = true
			}
			if i > 0 && c.Chosen && !choices[i-1].Chosen {
				t.Errorf("%s is chosen but listed after one that isn't", c.Path)
			}
		}
		return paths
	}
	if got := chosen(repo); !reflect.DeepEqual(got, map[string]bool{"b.local": true}) {
		t.Fatalf("before any choice = %v", got)
	}
	worktree := filepath.Join(t.TempDir(), "one")
	if _, err := s.Add(repo, worktree, "one", true, []CopyChoice{
		{Path: "a.local", Chosen: true}, {Path: "b.local", Included: true}, {Path: "c.local"},
	}); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(repo, "a.local")); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Add(repo, filepath.Join(t.TempDir(), "two"), "two", true, []CopyChoice{{Path: "b.local", Included: true}, {Path: "c.local"}}); err != nil {
		t.Fatal(err)
	}
	writeIn(t, repo, "a.local", "back")
	if got := chosen(repo); !reflect.DeepEqual(got, map[string]bool{"a.local": true}) {
		t.Errorf("after choosing = %v", got)
	}
	// The same choice from the other worktree, whose own files are listed.
	if got := chosen(worktree); !reflect.DeepEqual(got, map[string]bool{"a.local": true}) {
		t.Errorf("in the new worktree = %v", got)
	}
}
