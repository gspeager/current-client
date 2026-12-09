package git

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestComputeRepoDiskUsage(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "a.txt", "v1", "initial")

	usage, err := ComputeRepoDiskUsage(context.Background(), dir)
	if err != nil {
		t.Fatalf("ComputeRepoDiskUsage: %v", err)
	}
	if usage.LooseObjectCount == 0 {
		t.Error("LooseObjectCount = 0, want at least the objects from one commit")
	}
	if usage.TotalSizeKB != usage.LooseSizeKB+usage.PackedSizeKB {
		t.Errorf("TotalSizeKB = %d, want LooseSizeKB(%d) + PackedSizeKB(%d)", usage.TotalSizeKB, usage.LooseSizeKB, usage.PackedSizeKB)
	}
}

func TestFsckCheckCleanRepoHasNoIssues(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "a.txt", "v1", "initial")

	issues, err := FsckCheck(context.Background(), dir)
	if err != nil {
		t.Fatalf("FsckCheck: %v", err)
	}
	if len(issues) != 0 {
		t.Fatalf("issues = %v, want none for a healthy repo", issues)
	}
}

func TestFsckCheckDetectsCorruptedObject(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "a.txt", "v1", "initial")

	blobSHA := gittest.Run(t, dir, "rev-parse", "HEAD:a.txt")
	objPath := filepath.Join(dir, ".git", "objects", blobSHA[:2], blobSHA[2:])
	// Git writes loose objects read-only, which Windows enforces on overwrite.
	if err := os.Chmod(objPath, 0o644); err != nil {
		t.Fatalf("Chmod: %v", err)
	}
	if err := os.WriteFile(objPath, []byte("not a valid git object"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	issues, err := FsckCheck(context.Background(), dir)
	if err != nil {
		t.Fatalf("FsckCheck: %v", err)
	}
	if len(issues) == 0 {
		t.Fatal("expected fsck to report the corrupted object, got no issues")
	}
}
