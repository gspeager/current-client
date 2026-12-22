package diff

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func initExternalToolRepo(t *testing.T) string {
	t.Helper()
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "file.txt", "v1\n", "v1")
	return dir
}

// The no-tool case isn't run against real difftool, which can hang probing PATH.
func TestOpenInExternalToolFailsWithoutAConfiguredTool(t *testing.T) {
	dir := initExternalToolRepo(t)
	gittest.WriteFile(t, dir, "file.txt", "v2\n")

	if err := OpenInExternalTool(context.Background(), dir, "file.txt", false); err == nil {
		t.Fatal("expected an error with no diff.tool configured")
	}
}

func TestConfiguredDiffToolFallsBackToMergeTool(t *testing.T) {
	dir := initExternalToolRepo(t)
	gittest.Run(t, dir, "config", "merge.tool", "fakemerge")

	if got := configuredDiffTool(context.Background(), dir); got != "fakemerge" {
		t.Fatalf("configuredDiffTool = %q, want %q", got, "fakemerge")
	}
}

func TestOpenInExternalToolGivesTheToolTheChosenSide(t *testing.T) {
	name := "file[1].txt"
	if runtime.GOOS == "windows" {
		// Git's difftool there gives the tool the file the name matches as a pattern.
		name = "file.txt"
	}
	dir := initExternalToolRepo(t)
	gittest.CommitFile(t, dir, name, "committed\n", "add it")
	// Which the name matches as a pattern.
	gittest.CommitFile(t, dir, "file1.txt", "committed\n", "add another")
	gittest.WriteFile(t, dir, name, "staged\n")
	gittest.WriteFile(t, dir, "file1.txt", "another\n")
	gittest.Run(t, dir, "add", ".")
	gittest.WriteFile(t, dir, name, "working\n")
	gittest.WriteFile(t, dir, "file1.txt", "another again\n")
	seen := filepath.Join(t.TempDir(), "seen")
	gittest.Run(t, dir, "config", "difftool.faketool.cmd", `cat "$REMOTE" >> '`+filepath.ToSlash(seen)+`'`)
	gittest.Run(t, dir, "config", "diff.tool", "faketool")

	for _, tt := range []struct {
		cached bool
		want   string
	}{{false, "working\n"}, {true, "staged\n"}} {
		_ = os.Remove(seen)
		if err := OpenInExternalTool(context.Background(), dir, name, tt.cached); err != nil {
			t.Fatalf("OpenInExternalTool (cached %v): %v", tt.cached, err)
		}
		if got, err := os.ReadFile(seen); err != nil || string(got) != tt.want {
			t.Errorf("cached %v: the tool was given %q, %v; want %q", tt.cached, got, err, tt.want)
		}
	}
}
