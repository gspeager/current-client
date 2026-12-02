package risk

import (
	"context"
	"path"
	"regexp"
	"strings"

	"github.com/gspeager/current-client/core/deps"
	"github.com/gspeager/current-client/core/git"
)

// newDependencies names each package a manifest lists that it didn't before, on
// the line that adds it. Lockfiles aren't read: they list what those packages bring.
// Lines moved from elsewhere in the change don't count.
func newDependencies(ctx context.Context, c change, files []git.ChangedFile, sizes map[string]int64, lines changedLines) ([]Finding, error) {
	var manifests []string
	var wanted []git.RevPath
	for _, file := range files {
		if file.Status == "D" || sizes[file.Path] >= largeFileBytes || !deps.Recognized(file.Path) || deps.ManifestOf(path.Base(file.Path)) != "" {
			continue
		}
		manifests = append(manifests, file.Path)
		wanted = append(wanted, git.RevPath{Rev: c.from, Path: file.Path}, git.RevPath{Rev: c.to, Path: file.Path})
	}
	contents, err := git.FilesAtWith(ctx, c.repoPath, c.env, wanted)
	if err != nil {
		return nil, err
	}
	fresh := lines.newlyAdded()
	var findings []Finding
	for _, file := range manifests {
		changes, err := deps.Summarize(file, contents[git.RevPath{Rev: c.from, Path: file}], contents[git.RevPath{Rev: c.to, Path: file}])
		if err != nil {
			continue
		}
		listed := map[string]bool{}
		for _, change := range changes {
			if change.Kind != deps.Added {
				listed[change.Name] = true
			}
		}
		for _, change := range changes {
			if change.Kind != deps.Added || listed[change.Name] {
				continue
			}
			// With no line of its own, it moved here with its manifest.
			line, found := addedLineNaming(fresh, file, change.Name)
			if !found || strings.Contains(line.text, "// indirect") {
				continue
			}
			findings = append(findings, Finding{
				Rule: RuleNewDependency, Path: file, Line: line.line,
				Message: "New dependency: " + strings.TrimSpace(change.Name+" "+change.To) + ".",
			})
		}
	}
	return findings, nil
}

func addedLineNaming(lines []addedLine, file, name string) (addedLine, bool) {
	// Python's names are compared lowercased, with -, _ and . alike.
	pattern := strings.ReplaceAll(regexp.QuoteMeta(name), "-", `[-_.]`)
	word := regexp.MustCompile(`(?i)(^|[^\w.@/-])` + pattern + `($|[^\w./-])`)
	for _, line := range lines {
		if line.path == file && word.MatchString(line.text) {
			return line, true
		}
	}
	return addedLine{}, false
}
