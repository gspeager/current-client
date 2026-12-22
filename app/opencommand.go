package app

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/repository"
)

const (
	viewHistory     = "history"
	viewFileHistory = "file-history"
	viewBlame       = "blame"
	viewCommit      = "commit"
	viewHandoff     = "handoff"
)

// openRequest is what was asked for. A command waits as it was typed, since
// finding what it names runs Git and mustn't hold up the launch.
type openRequest struct {
	info    OpenRequestInfo
	command string
	target  string
	dir     string
	tooMany bool
}

var openCommands = []string{"history", "blame", "show", "handoff"}

// parseOpenCommand reads a command and what it's about. Links never get here
// with one: anything beside a link is dropped first.
func parseOpenCommand(args []string, workingDir string) (openRequest, bool) {
	words := slices.DeleteFunc(slices.Clone(args), func(arg string) bool { return arg == "" || strings.HasPrefix(arg, "-") })
	if len(words) == 0 || !slices.Contains(openCommands, words[0]) {
		return openRequest{}, false
	}
	request := openRequest{command: words[0], dir: workingDir, tooMany: len(words) > 2}
	if len(words) > 1 {
		request.target = words[1]
	}
	return request, true
}

func (r openRequest) resolve(ctx context.Context) OpenRequestInfo {
	if r.command == "" {
		return r.info
	}
	problem := func(text string) OpenRequestInfo { return OpenRequestInfo{Problem: text} }
	if r.tooMany {
		return problem("current-client " + r.command + " takes one name. Put quotes around one with spaces.")
	}
	if r.command == "blame" {
		if r.target == "" {
			return problem("Name a file: current-client blame <file>")
		}
		return r.resolveFile(ctx, viewBlame)
	}
	if r.command == "show" && r.target == "" {
		return problem("Name a commit: current-client show <commit>")
	}
	repo, err := repository.Open(ctx, r.dir)
	if err != nil {
		// A file is looked for where it is, which may be in a repository.
		if r.command == "history" && r.target != "" {
			return r.resolveFile(ctx, viewFileHistory)
		}
		return problem(r.dir + ": " + err.Error())
	}
	found := OpenRequestInfo{Path: repo.Path}
	switch r.command {
	case "show":
		found.View = viewCommit
		if found.Target, err = git.ResolveCommit(ctx, repo.Path, r.target); err != nil {
			return problem("There's no commit " + r.target + " in " + repo.Path + ".")
		}
	case "history", "handoff":
		found.View = r.command
		if r.target == "" {
			// Handoff may be showing another branch. Detached, there's none to name.
			if head, err := git.HeadBranch(ctx, repo.Path); err == nil && r.command == "handoff" {
				found.Target = branchRef(ctx, repo.Path, head)
			}
			return found
		}
		found.Target = branchRef(ctx, repo.Path, r.target)
		if found.Target == "" && r.command == "history" {
			return r.resolveFile(ctx, viewFileHistory)
		}
		if found.Target == "" {
			return problem("There's no branch " + r.target + " in " + repo.Path + ".")
		}
	}
	return found
}

func branchRef(ctx context.Context, repoPath, name string) string {
	for _, prefix := range []string{"refs/heads/", "refs/remotes/"} {
		if _, err := git.ResolveCommit(ctx, repoPath, prefix+name); err == nil {
			return prefix + name
		}
	}
	return ""
}

func (r openRequest) resolveFile(ctx context.Context, view string) OpenRequestInfo {
	problem := func(text string) OpenRequestInfo { return OpenRequestInfo{Problem: text} }
	file := r.target
	if !filepath.IsAbs(file) {
		file = filepath.Join(r.dir, file)
	}
	info, err := os.Stat(file)
	if err == nil && info.IsDir() {
		return problem(r.target + " is a folder. Name a file.")
	}
	// A deleted file, or its folder, still has a history.
	folder := filepath.Dir(file)
	for _, err := os.Stat(folder); err != nil && folder != filepath.Dir(folder); _, err = os.Stat(folder) {
		folder = filepath.Dir(folder)
	}
	missing := r.target + " isn't a file here."
	if view == viewFileHistory {
		missing = "There's no branch or file called " + r.target + " here."
	}
	repo, openErr := repository.Open(ctx, folder)
	if openErr != nil {
		if err != nil {
			return problem(missing)
		}
		return problem(folder + ": " + openErr.Error())
	}
	path, pathErr := git.PathFromTop(ctx, folder, file)
	if pathErr != nil {
		return problem(pathErr.Error())
	}
	if !git.HasHistory(ctx, repo.Path, path) {
		if err != nil {
			return problem(missing)
		}
		return problem(r.target + " has no commits yet.")
	}
	return OpenRequestInfo{Path: repo.Path, View: view, Target: path}
}
