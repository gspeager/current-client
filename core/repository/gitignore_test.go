package repository

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestAddFileToGitignoreIgnoresOnlyThatFile(t *testing.T) {
	for _, tt := range []struct {
		name, path, other string
		notOnWindows      bool
	}{
		{"a pattern", "n[1].txt", "n1.txt", false},
		{"the same name in a folder", "a.txt", "sub/a.txt", false},
		{"in a folder", "sub/n[1].txt", "sub/n1.txt", false},
		{"a comment", "#a.txt", "a.txt", false},
		{"an exception", "!a.txt", "a.txt", false},
		{"other pattern characters", `a*b?c\d.txt`, `axb1c\d.txt`, true},
		{"the file macOS keeps a folder's icon in", "Icon\r", "Icon", true},
		{"a space at the end", "a.txt ", "a.txt", true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if tt.notOnWindows && runtime.GOOS == "windows" {
				t.Skip("not a name on Windows")
			}
			dir := gittest.InitRepo(t)
			if err := os.Mkdir(filepath.Join(dir, "sub"), 0o755); err != nil {
				t.Fatal(err)
			}
			gittest.WriteFile(t, dir, tt.path, "a")
			gittest.WriteFile(t, dir, tt.other, "a")
			if err := AddFileToGitignore(dir, tt.path); err != nil {
				t.Fatal(err)
			}
			got := gittest.Output(t, dir, "ls-files", "-z", "--others", "--exclude-standard")
			if want := ".gitignore\x00" + tt.other + "\x00"; got != want {
				t.Errorf("not ignored: %q, want %q", got, want)
			}
		})
	}
}

func TestAddToGitignoreCreatesFile(t *testing.T) {
	dir := t.TempDir()

	if err := AddToGitignore(dir, "*.log"); err != nil {
		t.Fatalf("AddToGitignore: %v", err)
	}

	content, err := os.ReadFile(filepath.Join(dir, ".gitignore"))
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(content) != "*.log\n" {
		t.Fatalf("got %q, want %q", content, "*.log\n")
	}
}

func TestAddToGitignoreAppendsToExisting(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ".gitignore"), []byte("node_modules/\n"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	if err := AddToGitignore(dir, "*.log"); err != nil {
		t.Fatalf("AddToGitignore: %v", err)
	}

	content, err := os.ReadFile(filepath.Join(dir, ".gitignore"))
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(content) != "node_modules/\n*.log\n" {
		t.Fatalf("got %q, want %q", content, "node_modules/\n*.log\n")
	}
}

func TestAddToGitignoreSkipsDuplicate(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ".gitignore"), []byte("*.log\n"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	if err := AddToGitignore(dir, "*.log"); err != nil {
		t.Fatalf("AddToGitignore: %v", err)
	}

	content, err := os.ReadFile(filepath.Join(dir, ".gitignore"))
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(content) != "*.log\n" {
		t.Fatalf("got %q, want no duplicate: %q", content, "*.log\n")
	}
}

func TestAddToGitignoreHandlesMissingTrailingNewline(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ".gitignore"), []byte("node_modules/"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	if err := AddToGitignore(dir, "*.log"); err != nil {
		t.Fatalf("AddToGitignore: %v", err)
	}

	content, err := os.ReadFile(filepath.Join(dir, ".gitignore"))
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if string(content) != "node_modules/\n*.log\n" {
		t.Fatalf("got %q, want %q", content, "node_modules/\n*.log\n")
	}
}
