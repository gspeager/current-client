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
		"gone.txt deleted 0", "moved.txt deleted 0",
	}
	expect(t, "edits", edits(t, &r, dir), want)

	gittest.WriteFile(t, dir, "edited.txt", "one\ntwo\nthree\n")
	wroteAt(t, dir, "edited.txt", time.Minute)
	want[0] = "edited.txt 1m 3"
	expect(t, "written again", edits(t, &r, dir), want)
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
