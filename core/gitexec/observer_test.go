package gitexec

import (
	"context"
	"errors"
	"os"
	"path/filepath"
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

func TestAGateRefusesACommandBeforeGitStarts(t *testing.T) {
	refusal := errors.New("refused")
	removeGate := AddGate(func(_ context.Context, cmd Command) error {
		if cmd.Args[0] == "init" {
			return refusal
		}
		return nil
	})
	t.Cleanup(removeGate)
	var seen error
	removeObserver := AddObserver(func(_ context.Context, cmd Command, _ Result, err error) {
		if cmd.Args[0] == "init" {
			seen = err
		}
	})
	defer removeObserver()

	dir := t.TempDir()
	if _, err := RunIn(context.Background(), dir, "init", "-q"); err != refusal || seen != refusal {
		t.Fatalf("err = %v, observed %v", err, seen)
	}
	if _, err := os.Stat(filepath.Join(dir, ".git")); err == nil {
		t.Fatal("git ran")
	}
	_, err := Run(context.Background(), Command{Dir: dir, Args: []string{"init", "-q"}})
	if !errors.Is(err, refusal) || WrapRunError(err).Message != "refused" {
		t.Fatalf("Run = %v, wrapped %q", err, WrapRunError(err).Message)
	}
	removeGate()
	if _, err := RunIn(context.Background(), dir, "init", "-q"); err != nil {
		t.Fatalf("after remove: %v", err)
	}
}
