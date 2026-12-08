package gitexec

import (
	"context"
	"testing"
)

func TestObserverSeesEveryCommandWithItsResult(t *testing.T) {
	var seen []Command
	var codes []int
	SetObserver(func(_ context.Context, cmd Command, result Result, _ error) {
		seen = append(seen, cmd)
		codes = append(codes, result.ExitCode)
	})
	t.Cleanup(func() { SetObserver(nil) })

	dir := t.TempDir()
	_, _ = RunIn(context.Background(), dir, "rev-parse", "--git-dir")
	if len(seen) != 1 || seen[0].Args[0] != "rev-parse" || seen[0].Dir != dir || codes[0] == 0 {
		t.Fatalf("seen = %+v, codes = %v", seen, codes)
	}

	SetObserver(nil)
	_, _ = RunIn(context.Background(), dir, "version")
	if len(seen) != 1 {
		t.Fatalf("observed after SetObserver(nil): %+v", seen)
	}
}
