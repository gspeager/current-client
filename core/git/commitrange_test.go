package git

import (
	"context"
	"path/filepath"
	"slices"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

// main:  root - one - two - merge - three
//
//	\- side - side2 -/
//
// apart:        \- apart (from two)
func TestReadCommitRange(t *testing.T) {
	repo := gittest.InitRepo(t)
	commit := func(name, content string) string {
		gittest.CommitFile(t, repo, name, content, "Change "+name+" to "+content)
		return gittest.Output(t, repo, "rev-parse", "HEAD")
	}
	gittest.Run(t, repo, "checkout", "-q", "-b", "trunk")
	root := commit("kept.txt", "1")
	one := commit("passing.txt", "here for now")
	gittest.Run(t, repo, "checkout", "-q", "-b", "side", root)
	side := commit("side.txt", "1")
	side2 := commit("side.txt", "2")
	gittest.Run(t, repo, "checkout", "-q", "trunk")
	gittest.Run(t, repo, "rm", "-q", "passing.txt")
	gittest.Run(t, repo, "commit", "-q", "-m", "Remove passing.txt")
	two := gittest.Output(t, repo, "rev-parse", "HEAD")
	gittest.Run(t, repo, "checkout", "-q", "-b", "apart")
	apart := commit("apart.txt", "1")
	gittest.Run(t, repo, "checkout", "-q", "trunk")
	gittest.Run(t, repo, "merge", "-q", "--no-ff", "-m", "Merge side", "side")
	merge := gittest.Output(t, repo, "rev-parse", "HEAD")
	three := commit("kept.txt", "3")
	const empty = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

	for name, tc := range map[string]struct {
		a, b    string
		base    string
		commits []string
		files   []string
		apart   RangeApart
	}{
		"a plain range leaves out what it undid": {a: two, b: one, base: root, commits: []string{two, one}},
		"either end can come first":              {a: one, b: two, base: root, commits: []string{two, one}},
		"a merge brings its commits": {
			a: three, b: two, base: one, commits: []string{three, merge, side2, side, two}, files: []string{"kept.txt", "passing.txt", "side.txt"},
		},
		"a merge can be the oldest": {
			a: three, b: merge, base: two, commits: []string{three, merge, side2, side}, files: []string{"kept.txt", "side.txt"},
		},
		"from the root commit": {
			a: one, b: root, base: empty, commits: []string{one, root}, files: []string{"kept.txt", "passing.txt"},
		},
		"two branches":                       {a: three, b: apart, apart: ApartBranches},
		"a commit that came through a merge": {a: three, b: side2, apart: ApartMerge},
	} {
		t.Run(name, func(t *testing.T) {
			got, err := ReadCommitRange(context.Background(), repo, tc.a, tc.b)
			if err != nil {
				t.Fatal(err)
			}
			if got.Base != tc.base || got.Apart != tc.apart {
				t.Fatalf("base %q, apart %q; want %q, %q", got.Base, got.Apart, tc.base, tc.apart)
			}
			var shas []string
			for _, c := range got.Commits {
				shas = append(shas, c.SHA)
			}
			slices.Sort(shas)
			slices.Sort(tc.commits)
			if !slices.Equal(shas, tc.commits) {
				t.Errorf("commits %v, want %v", shas, tc.commits)
			}
			if tc.apart != "" {
				return
			}
			changed, err := RefRangeChangedFiles(context.Background(), repo, got.Base, got.Newest)
			if err != nil {
				t.Fatal(err)
			}
			var files []string
			for _, f := range changed {
				files = append(files, f.Path)
			}
			if !slices.Equal(files, tc.files) {
				t.Errorf("files %v, want %v", files, tc.files)
			}
		})
	}
}

func TestReadCommitRangeWhereAShallowCloneStops(t *testing.T) {
	source := gittest.InitRepo(t)
	for _, content := range []string{"1", "2", "3"} {
		gittest.CommitFile(t, source, "a.txt", content, "Change to "+content)
	}
	clone := t.TempDir()
	gittest.Run(t, clone, "clone", "-q", "--depth", "2", "file://"+filepath.ToSlash(source), ".")
	r, err := ReadCommitRange(context.Background(), clone, "HEAD", "HEAD^")
	if err != nil || r.Apart != ApartShallow {
		t.Errorf("range = %+v, %v; want it to stop where the clone does", r, err)
	}
}
