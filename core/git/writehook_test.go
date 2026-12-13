package git

import (
	"os"
	"path/filepath"
	"testing"
)

// writeHook is shared with tests built on Windows, unlike the rest of
// hooks_test.go.
func writeHook(t *testing.T, dir, name, script string) string {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}
