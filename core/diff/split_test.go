package diff

import (
	"context"
	"fmt"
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
