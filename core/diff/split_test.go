package diff

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

// Changes 12 lines apart are hunks of their own, and each can be staged and
// unstaged without the others, also at the end of a file with no last newline.
func TestNearbyChangesAreStagedApart(t *testing.T) {
	ctx := context.Background()
	for stage := range 3 {
		dir := gittest.InitRepo(t)
		lines := make([]string, 30)
		for i := range lines {
			lines[i] = fmt.Sprintf("line %d", i+1)
		}
		gittest.CommitFile(t, dir, "file.txt", strings.Join(lines, "\n"), "initial")
		original := strings.Join(lines, "\n")
		lines[3] = "FIRST\nand more"
		lines[16] = "SECOND"
		lines[29] = "THIRD"
		gittest.WriteFile(t, dir, "file.txt", strings.Join(lines, "\n"))

		fd, err := GetWorkingTreeDiff(ctx, dir, "file.txt", false, false)
		if err != nil {
			t.Fatal(err)
		}
		if len(fd.Hunks) != 3 {
			t.Fatalf("got %d hunks, want 3", len(fd.Hunks))
		}
		shown := 0
		for _, h := range fd.Hunks {
			shown += len(h.Lines)
		}
		if shown != 34 {
			t.Errorf("the hunks show %d lines, want all 34", shown)
		}

		if err := StageHunk(ctx, dir, "file.txt", fd.Hunks[stage].Raw); err != nil {
			t.Fatalf("stage hunk %d: %v", stage, err)
		}
		staged := gittest.Run(t, dir, "show", ":file.txt")
		for i, change := range []string{"FIRST", "SECOND", "THIRD"} {
			if strings.Contains(staged, change) != (i == stage) {
				t.Errorf("staging hunk %d: index has %s = %v", stage, change, i != stage)
			}
		}

		index, err := GetIndexDiff(ctx, dir, "file.txt", false)
		if err != nil || len(index.Hunks) != 1 {
			t.Fatalf("index diff: %d hunks, %v", len(index.Hunks), err)
		}
		if err := UnstageHunk(ctx, dir, "file.txt", index.Hunks[0].Raw); err != nil {
			t.Fatalf("unstage hunk %d: %v", stage, err)
		}
		if got := gittest.Run(t, dir, "show", ":file.txt"); strings.TrimSpace(got) != original {
			t.Errorf("unstaging hunk %d left:\n%s", stage, got)
		}
	}
}

// The edit above moves the repeated blocks by one block's height, so a hunk placed by
// the wrong side's line numbers lands on the next block, which reads the same.
func TestAHunkInRepeatedTextIsAppliedToItsOwnCopy(t *testing.T) {
	ctx := context.Background()
	block := func(on bool) string { return fmt.Sprintf("{\n a\n b\n c\n on: %v\n d\n e\n}\n", on) }
	file := func(top string, on ...int) string {
		for i := range 8 {
			top += block(slices.Contains(on, i))
		}
		return top
	}
	top := strings.Repeat("top\n", 8)

	for _, c := range []struct {
		name, before, after, want string
		apply                     func(ctx context.Context, dir, path, hunk string) error
		staged                    bool
	}{
		{"stage", file(""), file(top, 3, 4), file("", 3), StageHunk, false},
		{"unstage", file(top, 3, 4), file(""), file("", 3), UnstageHunk, true},
	} {
		dir := gittest.InitRepo(t)
		gittest.CommitFile(t, dir, "f", c.before, "initial")
		gittest.WriteFile(t, dir, "f", c.after)
		get := func() (FileDiff, error) { return GetWorkingTreeDiff(ctx, dir, "f", false, false) }
		if c.staged {
			gittest.Run(t, dir, "add", "f")
			get = func() (FileDiff, error) { return GetIndexDiff(ctx, dir, "f", false) }
		}
		fd, err := get()
		if err != nil || len(fd.Hunks) != 3 {
			t.Fatalf("%s: %d hunks, %v, want 3", c.name, len(fd.Hunks), err)
		}
		if err := c.apply(ctx, dir, "f", fd.Hunks[1].Raw); err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if got := gittest.Run(t, dir, "show", ":f"); strings.TrimSpace(got) != strings.TrimSpace(c.want) {
			t.Errorf("%s: index is\n%s\nwant\n%s", c.name, got, c.want)
		}
	}
}
