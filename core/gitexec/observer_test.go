package gitexec

import (
	"context"
	"testing"
)

func TestObserversSeeEveryCommandWithItsResultUntilRemoved(t *testing.T) {
	var seen []Command
	var codes []int
	remove := AddObserver(func(_ context.Context, cmd Command, result Result, _ error) {
		seen = append(seen, cmd)
		codes = append(codes, result.ExitCode)
	})
	other := 0
	removeOther := AddObserver(func(context.Context, Command, Result, error) { other++ })
	defer removeOther()

	dir := t.TempDir()
	_, _ = RunIn(context.Background(), dir, "rev-parse", "--git-dir")
	if len(seen) != 1 || seen[0].Args[0] != "rev-parse" || seen[0].Dir != dir || codes[0] == 0 || other != 1 {
		t.Fatalf("seen = %+v, codes = %v, other = %d", seen, codes, other)
	}

	remove()
	_, _ = RunIn(context.Background(), dir, "version")
	if len(seen) != 1 || other != 2 {
		t.Fatalf("after remove: seen %d, other %d", len(seen), other)
	}
}
