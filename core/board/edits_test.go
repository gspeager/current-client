package board

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/gspeager/current-client/internal/gittest"
)

func wroteAt(t *testing.T, dir, name string, ago time.Duration) {
	t.Helper()
	at := time.Now().Add(-ago)
	if err := os.Chtimes(filepath.Join(dir, name), at, at); err != nil {
		t.Fatal(err)
	}
}

func words(edits []Edit) []string {
	var all []string
	for _, e := range edits {
		what := fmt.Sprintf("%dm", int(time.Since(e.Written).Minutes()))
		if e.Deleted {
			what = "deleted"
		}
		if e.Committed {
			what += " committed"
		}
		if e.Binary {
			what += " binary"
		}
		all = append(all, fmt.Sprintf("%s %s %d", e.Path, what, e.Lines))
	}
	return all
}

func edits(t *testing.T, r *EditReader, dir string) []string {
	t.Helper()
	found, err := r.In(context.Background(), dir, time.Now().Add(-10*time.Minute))
	if err != nil {
		t.Fatalf("In: %v", err)
	}
	return words(found)
}

func TestEditsAreWhatWasWrittenAndNotWhatGitWrote(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.WriteFile(t, dir, ".gitignore", "build.log\n")
	for _, name := range []string{"edited", "earlier", "moved", "gone", "committed"} {
		gittest.WriteFile(t, dir, name+".txt", name+"\n"+name+"\n"+name+"\n")
	}
	gittest.Run(t, dir, "add", "-A")
	gittest.CommitAt(t, dir, "base.txt", "base\n", "base", gittest.DaysAgo(3))
	var r EditReader
	expect(t, "files a checkout wrote", edits(t, &r, dir), nil)

	gittest.WriteFile(t, dir, "committed.txt", "again\n")
	wroteAt(t, dir, "committed.txt", 4*time.Minute)
	gittest.Run(t, dir, "commit", "-qam", "again")
	gittest.WriteFile(t, dir, "edited.txt", "one\ntwo")
	wroteAt(t, dir, "edited.txt", 2*time.Minute)
	gittest.WriteFile(t, dir, "earlier.txt", "x\n")
	// Uncommitted, so listed however long ago it was written.
	wroteAt(t, dir, "earlier.txt", 11*time.Minute)
	gittest.WriteFile(t, dir, "tomorrow.txt", "x\n")
	wroteAt(t, dir, "tomorrow.txt", -24*time.Hour)
	gittest.WriteFile(t, dir, "build.log", "x\n")
	gittest.WriteFile(t, dir, "new [1].bin", "a\x00b\n")
	wroteAt(t, dir, "new [1].bin", 3*time.Minute)
	gittest.Run(t, dir, "mv", "moved.txt", "moved here.txt")
	wroteAt(t, dir, "moved here.txt", 5*time.Minute)
	if err := os.Remove(filepath.Join(dir, "gone.txt")); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"edited.txt 2m 2", "new [1].bin 3m binary 0", "committed.txt 4m committed 1", "moved here.txt 5m 3",
		"earlier.txt 11m 1", "gone.txt deleted 0", "moved.txt deleted 0",
	}
	expect(t, "edits", edits(t, &r, dir), want)

	gittest.WriteFile(t, dir, "edited.txt", "one\ntwo\nthree\n")
	wroteAt(t, dir, "edited.txt", time.Minute)
	want[0] = "edited.txt 1m 3"
	expect(t, "written again", edits(t, &r, dir), want)
}

func TestCommittedEditsAndCommitsGitReplayed(t *testing.T) {
	agoOf := func(minutes int) string {
		return time.Now().Add(-time.Duration(minutes) * time.Minute).Format(time.RFC3339)
	}
	hook := func(t *testing.T, dir, script string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Join(dir, ".git", "hooks"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, ".git", "hooks", "pre-commit"), []byte("#!/bin/sh\n"+script), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, test := range []struct {
		name string
		do   func(t *testing.T, dir string)
		want []string
	}{
		{"rebased", func(t *testing.T, dir string) { gittest.Run(t, dir, "rebase", "-q", "main") }, nil},
		{"rebased, then amended", func(t *testing.T, dir string) {
			gittest.Run(t, dir, "rebase", "-q", "main")
			gittest.WriteFile(t, dir, "other.txt", "amended\n")
			gittest.Run(t, dir, "commit", "-qa", "--amend", "-m", "again")
		}, []string{"other.txt 0m committed 1"}},
		{"committed again after an amend and a switch", func(t *testing.T, dir string) {
			edit := func(content string, commit ...string) {
				gittest.WriteFile(t, dir, "feature.txt", content)
				gittest.Run(t, dir, append([]string{"commit", "-qa"}, commit...)...)
			}
			edit("one\n", "-m", "one")
			edit("two\n", "--amend", "-m", "two")
			gittest.Run(t, dir, "switch", "-q", "main")
			gittest.Run(t, dir, "switch", "-q", "feature")
			edit("three\n", "-m", "three")
		}, []string{"feature.txt 0m committed 1"}},
		{"cherry-picked", func(t *testing.T, dir string) {
			gittest.Run(t, dir, "switch", "-q", "main")
			gittest.Run(t, dir, "cherry-pick", "feature")
		}, nil},
		{"committed, then switched away from and back", func(t *testing.T, dir string) {
			gittest.WriteFile(t, dir, "feature.txt", "x\n")
			gittest.Run(t, dir, "commit", "-qam", "edit")
			gittest.Run(t, dir, "switch", "-q", "main")
			gittest.Run(t, dir, "switch", "-q", "feature")
		}, nil},
		{"written by a hook that takes a while", func(t *testing.T, dir string) {
			hook(t, dir, "sleep 1.1\necho formatted >> feature.txt\ngit add feature.txt\n")
			gittest.WriteFile(t, dir, "feature.txt", "x\n")
			gittest.Run(t, dir, "commit", "-qam", "edit")
		}, []string{"feature.txt 0m committed 2"}},
		{"resolved by hand in a merge", func(t *testing.T, dir string) {
			gittest.CommitAt(t, dir, "main.txt", "ours\n", "ours", agoOf(260))
			gittest.RunFails(t, dir, "merge", "-q", "main")
			gittest.WriteFile(t, dir, "main.txt", "both\n")
			gittest.Run(t, dir, "commit", "-qam", "merge")
		}, []string{"main.txt 0m committed 1"}},
		{"a file where a folder was", func(t *testing.T, dir string) {
			if err := os.RemoveAll(filepath.Join(dir, "in")); err != nil {
				t.Fatal(err)
			}
			gittest.WriteFile(t, dir, "in", "file\n")
		}, []string{"in 0m 1", "in/folder.txt deleted 0"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := gittest.InitRepo(t)
			if err := os.Mkdir(filepath.Join(dir, "in"), 0o755); err != nil {
				t.Fatal(err)
			}
			gittest.CommitAt(t, dir, "in/folder.txt", "in\n", "base", agoOf(300))
			gittest.Run(t, dir, "branch", "feature")
			gittest.CommitAt(t, dir, "main.txt", "main\n", "main", agoOf(290))
			gittest.CommitAt(t, dir, "other.txt", "other\n", "other", agoOf(280))
			gittest.Run(t, dir, "switch", "-q", "feature")
			gittest.CommitAt(t, dir, "feature.txt", "feature\n", "feature", agoOf(270))
			test.do(t, dir)
			expect(t, "edits", edits(t, &EditReader{}, dir), test.want)
		})
	}
}

func TestARecentCommitCheckedOutIsNotAnEdit(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitAt(t, dir, "a.txt", "a\n", "recent", time.Now().Add(-5*time.Minute).Format(time.RFC3339))
	other := filepath.Join(t.TempDir(), "other")
	gittest.Run(t, dir, "worktree", "add", "-q", "-b", "other", other)
	expect(t, "edits", edits(t, &EditReader{}, other), nil)
}

func TestEditsBeforeTheFirstCommit(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.WriteFile(t, dir, "a.txt", "a\n")
	expect(t, "edits", edits(t, &EditReader{}, dir), []string{"a.txt 0m 1"})
}

func TestEditsInOtherWorktrees(t *testing.T) {
	main, one, two := boardRepo(t)
	gittest.WriteFile(t, main, "shared.txt", "main\n")
	gittest.WriteFile(t, one, "shared.txt", "one\n")
	// Its files are written by Git just now, from commits just made.
	gittest.Run(t, main, "worktree", "add", "-q", "-b", "three", filepath.Join(filepath.Dir(main), "three"), "one")
	if err := os.WriteFile(filepath.Join(two, ".git"), []byte("gitdir: nowhere"), 0o644); err != nil {
		t.Fatal(err)
	}
	var r EditReader
	found, err := r.InOthers(context.Background(), main, time.Now().Add(-time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, w := range found {
		for _, e := range w.Files {
			if !e.Committed {
				got = append(got, w.Branch+" "+e.Path)
			}
		}
	}
	slices.Sort(got)
	expect(t, "edits", got, []string{"one shared.txt"})
}
