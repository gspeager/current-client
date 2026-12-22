package git

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

// As a pattern, "n[1].txt" is "n1.txt".
func TestOnlyTheNamedFileIsActedOn(t *testing.T) {
	const named, other = "n[1].txt", "n1.txt"
	tracked := func(t *testing.T) string {
		dir := gittest.InitRepo(t)
		gittest.CommitFile(t, dir, named, "a\n", "add the named one")
		gittest.CommitFile(t, dir, other, "a\n", "add the other")
		gittest.WriteFile(t, dir, named, "b\n")
		gittest.WriteFile(t, dir, other, "b\n")
		return dir
	}
	staged := func(t *testing.T) string {
		dir := tracked(t)
		gittest.Run(t, dir, "add", ".")
		return dir
	}
	untracked := func(t *testing.T) string {
		dir := gittest.InitRepo(t)
		gittest.CommitFile(t, dir, "a.txt", "a\n", "initial")
		gittest.WriteFile(t, dir, named, "a\n")
		gittest.WriteFile(t, dir, other, "a\n")
		return dir
	}
	conflicted := func(t *testing.T) string {
		dir := tracked(t)
		gittest.Run(t, dir, "commit", "-qam", "ours")
		gittest.Run(t, dir, "switch", "-qc", "feature", "HEAD~1")
		gittest.WriteFile(t, dir, named, "c\n")
		gittest.WriteFile(t, dir, other, "c\n")
		gittest.Run(t, dir, "commit", "-qam", "theirs")
		gittest.RunFails(t, dir, "merge", "main")
		return dir
	}
	deletedByOne := func(t *testing.T) string {
		dir := tracked(t)
		gittest.Run(t, dir, "commit", "-qam", "ours")
		gittest.Run(t, dir, "switch", "-qc", "feature", "HEAD~1")
		if err := os.Remove(filepath.Join(dir, named)); err != nil {
			t.Fatal(err)
		}
		gittest.WriteFile(t, dir, other, "c\n")
		gittest.Run(t, dir, "commit", "-qam", "theirs")
		gittest.RunFails(t, dir, "merge", "main")
		return dir
	}
	keep := func(side ConflictSide) func(*testing.T, string) error {
		return func(t *testing.T, dir string) error {
			gittest.WriteFile(t, dir, other, "settled by hand\n")
			if err := KeepConflictSide(t.Context(), dir, named, side); err != nil {
				return err
			}
			if data, err := os.ReadFile(filepath.Join(dir, other)); err != nil || string(data) != "settled by hand\n" {
				t.Errorf("%s = %q, %v", other, data, err)
			}
			return nil
		}
	}
	stash := func(opts StashOptions) func(*testing.T, string) error {
		opts.Paths = []string{named}
		return func(t *testing.T, dir string) error {
			if err := StashPush(t.Context(), dir, opts); err != nil {
				return err
			}
			files, err := StashChangedFiles(t.Context(), dir, 0)
			if len(files) != 1 || files[0].Path != named {
				t.Errorf("stashed %+v", files)
			}
			return err
		}
	}

	tests := []struct {
		name string
		repo func(*testing.T) string
		act  func(*testing.T, string) error
		// The status of the named file, then of the other. "" is none.
		want [2]string
	}{
		{"discard", tracked, func(t *testing.T, dir string) error { return DiscardFile(t.Context(), dir, named) }, [2]string{"", " M"}},
		{"discard untracked", untracked, func(t *testing.T, dir string) error { return DiscardFile(t.Context(), dir, named) }, [2]string{"", "??"}},
		{"stage", tracked, func(t *testing.T, dir string) error { return StageFile(t.Context(), dir, named) }, [2]string{"M ", " M"}},
		{"unstage", staged, func(t *testing.T, dir string) error { return UnstageFile(t.Context(), dir, named) }, [2]string{" M", "M "}},
		{"stash", tracked, stash(StashOptions{}), [2]string{"", " M"}},
		{"stash staged", staged, stash(StashOptions{}), [2]string{"", "M "}},
		{"stash untracked", untracked, stash(StashOptions{IncludeUntracked: true}), [2]string{"", "??"}},
		{"keep a side", conflicted, keep(Theirs), [2]string{"M ", "UU"}},
		{"keep the side that deleted it", deletedByOne, keep(Ours), [2]string{"", "UU"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := tt.repo(t)
			if err := tt.act(t, dir); err != nil {
				t.Fatal(err)
			}
			statuses, err := GetStatus(t.Context(), dir)
			if err != nil {
				t.Fatal(err)
			}
			var got [2]string
			for _, s := range statuses {
				state := strings.ReplaceAll(string([]rune{rune(s.IndexStatus), rune(s.WorktreeStatus)}), ".", " ")
				got[map[string]int{named: 0, other: 1}[s.Path]] = state
			}
			if got != tt.want {
				t.Errorf("status = %q, want %q", got, tt.want)
			}
		})
	}

	t.Run("export a patch", func(t *testing.T) {
		patch, err := DiffPatchForPaths(t.Context(), tracked(t), []string{named})
		if err != nil || !strings.Contains(patch, named) || strings.Contains(patch, other) {
			t.Errorf("got %q, %v", patch, err)
		}
	})
	t.Run("history", func(t *testing.T) {
		entries, err := FileHistory(t.Context(), tracked(t), named, 10, 0)
		if err != nil || len(entries) != 1 || entries[0].Subject != "add the named one" {
			t.Errorf("got %+v, %v", entries, err)
		}
	})
}

func TestAnEmptyPathIsNotEveryFile(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "a.txt", "a\n", "initial")
	gittest.WriteFile(t, dir, "a.txt", "b\n")
	if err := DiscardFile(t.Context(), dir, ""); err == nil {
		t.Error("discarded without an error")
	}
	if got := gittest.Output(t, dir, "diff", "--name-only"); got != "a.txt" {
		t.Errorf("changed files = %q, want a.txt", got)
	}
}
