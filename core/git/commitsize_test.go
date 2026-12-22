package git

import (
	"context"
	"maps"
	"path/filepath"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestCommitSizes(t *testing.T) {
	ctx := context.Background()
	dir := gittest.InitRepo(t)
	head := func() string { return gittest.Run(t, dir, "rev-parse", "HEAD") }
	want := map[string]CommitSize{}

	gittest.CommitFile(t, dir, "a.txt", "1\n2\n3\n4\n5\n6\n", "root")
	root := head()
	want[root] = CommitSize{Added: 6, Files: 1}

	gittest.Run(t, dir, "mv", "a.txt", "b.txt")
	gittest.WriteFile(t, dir, "b.txt", "1\n2\n3\n4\n5\nsix\n")
	gittest.WriteFile(t, dir, "c.txt", "c\n")
	gittest.Run(t, dir, "add", ".")
	gittest.Run(t, dir, "commit", "-m", "rename and add")
	want[head()] = CommitSize{Added: 2, Removed: 1, Files: 3}

	gittest.CommitFile(t, dir, "image.bin", "\x00\x01\x02", "binary only")
	want[head()] = CommitSize{Files: 1}

	gittest.Run(t, dir, "checkout", "-b", "side", root)
	gittest.CommitFile(t, dir, "side.txt", "side\n", "side")
	want[head()] = CommitSize{Added: 1, Files: 1}
	gittest.Run(t, dir, "checkout", "-")
	gittest.Run(t, dir, "merge", "--no-ff", "-m", "merge", "side")

	shas := []string{head()}
	for sha := range want {
		shas = append(shas, sha)
	}
	got, err := CommitSizes(ctx, dir, shas)
	if err != nil {
		t.Fatal(err)
	}
	if !maps.Equal(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
	for sha, size := range got {
		if files, err := ChangedFiles(ctx, dir, sha); err != nil || len(files) != size.Files {
			t.Errorf("%s: %d files, but its details list %v, %v", sha, size.Files, files, err)
		}
	}
}

func TestCommitSizesFetchNothingInAPartialClone(t *testing.T) {
	origin := gittest.InitRepo(t)
	gittest.CommitFile(t, origin, "a.txt", "a\n", "base")
	gittest.CommitFile(t, origin, "a.txt", "b\n", "edit")
	gittest.Run(t, origin, "config", "uploadpack.allowFilter", "true")
	root := t.TempDir()
	gittest.Run(t, root, "clone", "-q", "--no-checkout", "--filter=blob:none", "file://"+filepath.ToSlash(origin), "partial")
	partial := filepath.Join(root, "partial")
	missing := func() string { return gittest.Run(t, partial, "rev-list", "--objects", "--all", "--missing=print") }
	before := missing()

	sizes, err := CommitSizes(context.Background(), partial, []string{gittest.Run(t, partial, "rev-parse", "HEAD")})
	if err != nil || len(sizes) != 0 {
		t.Errorf("got %v, %v, want nothing", sizes, err)
	}
	if after := missing(); after != before {
		t.Errorf("files were fetched: missing was\n%s\nand is\n%s", before, after)
	}
}
