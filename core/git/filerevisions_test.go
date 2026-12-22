package git

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestFileRevisionsNameTheFileAsEachCommitDid(t *testing.T) {
	dir := gittest.InitRepo(t)
	lines := strings.Repeat("line\n", 20)
	gittest.CommitFile(t, dir, "old name.txt", lines, "create")
	gittest.CommitFile(t, dir, "other.txt", "other\n", "elsewhere")
	gittest.CommitFile(t, dir, "old name.txt", lines+"more\n", "edit")
	if err := os.Mkdir(filepath.Join(dir, "dir"), 0o755); err != nil {
		t.Fatal(err)
	}
	gittest.Run(t, dir, "mv", "old name.txt", "dir/né.txt")
	gittest.CommitFile(t, dir, "dir/né.txt", lines+"most\n", "rename")
	gittest.CommitFile(t, dir, "dir/né.txt", "\x00\x01", "binary")

	want := []string{
		"binary | dir/né.txt |  | binary",
		"rename | dir/né.txt | old name.txt | +1 -1",
		"edit | old name.txt |  | +1 -0",
		"create | old name.txt |  | +20 -0",
	}
	for _, count := range []bool{true, false} {
		revisions, err := FileRevisions(context.Background(), dir, "dir/né.txt", 0, count)
		if err != nil {
			t.Fatal(err)
		}
		var got, expected []string
		for i, r := range revisions {
			line := fmt.Sprintf("%s | %s | %s | ", r.Subject, r.Path, r.OldPath)
			switch {
			case r.Binary:
				line += "binary"
			case r.Counted:
				line += fmt.Sprintf("+%d -%d", r.Added, r.Removed)
			}
			got = append(got, line)
			if i < len(want) {
				expected = append(expected, want[i])
				if !count {
					expected[i] = want[i][:strings.LastIndex(want[i], "| ")+2]
				}
			}
		}
		if len(got) != len(want) || !reflect.DeepEqual(got, expected) {
			t.Errorf("count %v: got\n%s\nwant\n%s", count, strings.Join(got, "\n"), strings.Join(expected, "\n"))
		}
	}
}

func TestFileRevisionsTellACopyFromARenameAndAGlobFromAName(t *testing.T) {
	dir := gittest.InitRepo(t)
	content := strings.Repeat("line\n", 20)
	gittest.CommitFile(t, dir, "old.txt", content, "create")
	gittest.WriteFile(t, dir, "[ab].txt", content)
	gittest.WriteFile(t, dir, "a.txt", "matches the name as a pattern\n")
	gittest.WriteFile(t, dir, "old.txt", content+"more\n")
	gittest.Run(t, dir, "add", ".")
	gittest.Run(t, dir, "commit", "-q", "-m", "copy")

	for _, count := range []bool{true, false} {
		revisions, err := FileRevisions(context.Background(), dir, "[ab].txt", 0, count)
		if err != nil {
			t.Fatal(err)
		}
		if len(revisions) != 2 || revisions[0].Path != "[ab].txt" || revisions[0].OldPath != "old.txt" || !revisions[0].Copied {
			t.Errorf("count %v: got %+v, want [ab].txt copied from old.txt", count, revisions)
		}
	}
}

func TestFileRevisionsAreNotCountedInAPartialClone(t *testing.T) {
	origin := gittest.InitRepo(t)
	gittest.CommitFile(t, origin, "a.txt", "a\n", "base")
	gittest.CommitFile(t, origin, "a.txt", "b\n", "edit")
	gittest.Run(t, origin, "config", "uploadpack.allowFilter", "true")
	root := t.TempDir()
	gittest.Run(t, root, "clone", "-q", "--no-checkout", "--filter=blob:none", "file://"+filepath.ToSlash(origin), "partial")
	partial := filepath.Join(root, "partial")
	missing := func() string { return gittest.Run(t, partial, "rev-list", "--objects", "--all", "--missing=print") }
	before := missing()

	revisions, err := FileRevisions(context.Background(), partial, "a.txt", 0, true)
	if err != nil || len(revisions) != 2 || revisions[0].Counted {
		t.Errorf("got %+v, %v, want two commits, not counted", revisions, err)
	}
	if after := missing(); after != before {
		t.Errorf("old versions were fetched: missing was\n%s\nand is\n%s", before, after)
	}
}
