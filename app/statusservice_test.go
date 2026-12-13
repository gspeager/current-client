package app

import (
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestGetStatusCountsEachSideAndMarksLFSFiles(t *testing.T) {
	repo := gittest.InitRepo(t)
	gittest.CommitFile(t, repo, ".gitattributes", "*.bin filter=lfs diff=lfs merge=lfs -text\n", "lfs")
	gittest.CommitFile(t, repo, "a.txt", "one\ntwo\n", "a")
	writeIn(t, repo, "a.txt", "one\ntwo\nthree\n")
	gittest.Run(t, repo, "add", "a.txt")
	writeIn(t, repo, "a.txt", "one\n")
	writeIn(t, repo, "new.bin", "x\n")

	statuses, err := (&StatusService{}).GetStatus(repo)
	if err != nil {
		t.Fatal(err)
	}
	byPath := map[string]FileStatus{}
	for _, st := range statuses {
		byPath[st.Path] = st
	}
	a := byPath["a.txt"]
	if a.IndexAdded != 1 || a.IndexRemoved != 0 || a.WorkAdded != 0 || a.WorkRemoved != 2 || a.LFS {
		t.Errorf("a.txt = %+v", a)
	}
	if bin := byPath["new.bin"]; bin.WorktreeStatus != "?" || !bin.LFS {
		t.Errorf("new.bin = %+v", bin)
	}
}
