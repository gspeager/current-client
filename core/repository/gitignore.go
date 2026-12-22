package repository

import (
	"os"
	"path/filepath"
	"strings"
)

// Git drops a carriage return at the end of a line, even an escaped one.
var patternCharacters = strings.NewReplacer(`\`, `\\`, `*`, `\*`, `?`, `\?`, `[`, `\[`, "\r", "[\r]")

// AddFileToGitignore ignores that file alone, not those its name matches as a pattern or
// ones with the same name in other folders.
func AddFileToGitignore(repoPath, path string) error {
	pattern := "/" + patternCharacters.Replace(path)
	if name, spaced := strings.CutSuffix(pattern, " "); spaced {
		pattern = name + `\ `
	}
	return AddToGitignore(repoPath, pattern)
}

// AddToGitignore does nothing when the pattern is already listed.
func AddToGitignore(repoPath, pattern string) error {
	path := filepath.Join(repoPath, ".gitignore")

	existing, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		return err
	}

	lines := strings.Split(string(existing), "\n")
	for _, line := range lines {
		if strings.TrimSpace(line) == pattern {
			return nil
		}
	}

	content := string(existing)
	if content != "" && !strings.HasSuffix(content, "\n") {
		content += "\n"
	}
	content += pattern + "\n"

	return os.WriteFile(path, []byte(content), 0o644)
}
