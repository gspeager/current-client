package git

import (
	"context"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestStageFilesStagesEveryPathInOneCall(t *testing.T) {
	dir := t.TempDir()
	gittest.Run(t, dir, "init")
	gittest.Run(t, dir, "config", "user.email", "test@example.com")
	gittest.Run(t, dir, "config", "user.name", "Test")
	gittest.WriteFile(t, dir, "a.txt", "a")
	gittest.WriteFile(t, dir, "b.txt", "b")

	if err := StageFiles(context.Background(), dir, []string{"a.txt", "b.txt"}); err != nil {
		t.Fatalf("StageFiles: %v", err)
	}

	statuses, err := GetStatus(context.Background(), dir)
	if err != nil {
		t.Fatalf("GetStatus: %v", err)
	}
	if len(statuses) != 2 || statuses[0].IndexStatus != 'A' || statuses[1].IndexStatus != 'A' {
		t.Fatalf("got %+v, want both files staged as additions", statuses)
	}
}

func TestUnstageFilesUnstagesEveryPathInOneCall(t *testing.T) {
	dir := t.TempDir()
	gittest.Run(t, dir, "init")
	gittest.Run(t, dir, "config", "user.email", "test@example.com")
	gittest.Run(t, dir, "config", "user.name", "Test")
	gittest.WriteFile(t, dir, "a.txt", "a")
	gittest.WriteFile(t, dir, "b.txt", "b")
	gittest.Run(t, dir, "add", "a.txt", "b.txt")

	if err := UnstageFiles(context.Background(), dir, []string{"a.txt", "b.txt"}); err != nil {
		t.Fatalf("UnstageFiles: %v", err)
	}

	statuses, err := GetStatus(context.Background(), dir)
	if err != nil {
		t.Fatalf("GetStatus: %v", err)
	}
	if len(statuses) != 2 || statuses[0].IndexStatus != '?' || statuses[1].IndexStatus != '?' {
		t.Fatalf("got %+v, want both files back to untracked", statuses)
	}
}

func TestUnstageFilesWithNoPathsKeepsTheIndex(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "a.txt", "v1", "initial")
	gittest.WriteFile(t, dir, "a.txt", "v2")
	gittest.Run(t, dir, "add", "a.txt")

	if err := UnstageFiles(context.Background(), dir, nil); err != nil {
		t.Fatalf("UnstageFiles: %v", err)
	}

	statuses, err := GetStatus(context.Background(), dir)
	if err != nil {
		t.Fatalf("GetStatus: %v", err)
	}
	if len(statuses) != 1 || statuses[0].IndexStatus != 'M' {
		t.Fatalf("got %+v, want a.txt still staged", statuses)
	}
}
