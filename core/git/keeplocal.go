package git

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
)

// Kept in the branch's own config section, which Git renames and deletes with it.
const keepLocalKey = "currentclientkeeplocal"

// keptBranch has the branch's own name and the one Git shows, which is
// "heads/<name>" while a tag or a remote has the same name.
type keptBranch struct {
	name, shown string
}

func (b keptBranch) ref() string { return "refs/heads/" + b.name }

// SetKeepLocal marks a branch as not to be pushed. Git itself doesn't read it:
// callers check KeptLocal, KeptLocalInPush or KeptLocalInTags before pushing.
func SetKeepLocal(ctx context.Context, repoPath, branch string, on bool) error {
	if name, ok := strings.CutPrefix(branch, "heads/"); ok {
		if _, err := ResolveCommit(ctx, repoPath, "refs/heads/"+branch); err != nil {
			branch = name
		}
	}
	key := "branch." + branch + "." + keepLocalKey
	if on {
		_, err := gitexec.RunIn(ctx, repoPath, "config", "--local", key, "true")
		return err
	}
	result, err := gitexec.Run(ctx, gitexec.Command{Dir: repoPath, Args: []string{"config", "--local", "--unset-all", key}})
	// 5 is a key that isn't set.
	if err != nil || result.ExitCode == 0 || result.ExitCode == 5 {
		return err
	}
	return gitexec.WrapResult(result)
}

// KeptLocal is the branches marked with SetKeepLocal, as ListBranches names them.
func KeptLocal(ctx context.Context, repoPath string) ([]string, error) {
	kept, err := keptBranches(ctx, repoPath)
	return shownNames(kept), err
}

// KeptLocalNamed is the ones among names.
func KeptLocalNamed(ctx context.Context, repoPath string, names []string) ([]string, error) {
	kept, err := keptBranches(ctx, repoPath)
	return shownNames(slices.DeleteFunc(kept, func(b keptBranch) bool {
		return !slices.Contains(names, b.name) && !slices.Contains(names, b.shown)
	})), err
}

func shownNames(kept []keptBranch) []string {
	var names []string
	for _, b := range kept {
		names = append(names, b.shown)
	}
	return names
}

func keptBranches(ctx context.Context, repoPath string) ([]keptBranch, error) {
	kept, err := cachedByRefs(ctx, repoPath, "kept-local", func() ([]keptBranch, error) { return readKeptBranches(ctx, repoPath) })
	return slices.Clone(kept), err
}

func readKeptBranches(ctx context.Context, repoPath string) ([]keptBranch, error) {
	// Most repositories have no mark, and need no process to say so.
	if common, err := CommonDir(ctx, repoPath); err == nil {
		config, err := os.ReadFile(filepath.Join(common, "config"))
		if err == nil && !bytes.Contains(bytes.ToLower(config), []byte(keepLocalKey)) {
			return nil, nil
		}
	}
	result, err := gitexec.Run(ctx, gitexec.Command{
		Dir:  repoPath,
		Args: []string{"config", "--local", "-z", "--get-regexp", `^branch\..*\.` + keepLocalKey + "$"},
	})
	if err != nil {
		return nil, err
	}
	// 1 is no such key.
	if result.ExitCode > 1 {
		return nil, gitexec.WrapResult(result)
	}
	marked := map[string]bool{}
	for _, entry := range strings.Split(result.Stdout, "\x00") {
		if key, value, _ := strings.Cut(entry, "\n"); configTrue(value) {
			marked[strings.TrimSuffix(strings.TrimPrefix(key, "branch."), "."+keepLocalKey)] = true
		}
	}
	// A section can outlive a branch that something other than `git branch` deleted.
	branches, err := gitexec.RunIn(ctx, repoPath, "for-each-ref", "--format=%(refname:lstrip=2)%09%(refname:short)", "refs/heads")
	if err != nil {
		return nil, err
	}
	var kept []keptBranch
	for _, line := range lines(branches.Stdout) {
		if name, shown, _ := strings.Cut(line, "\t"); marked[name] {
			kept = append(kept, keptBranch{name, shown})
		}
	}
	return kept, nil
}

// KeptLocalInPush is the branches kept local whose commits a plain `git push`
// would send: the current one, and any that push.default=matching, a remote's
// push refspecs or a mirror add to it. What can't be told counts as sent.
func KeptLocalInPush(ctx context.Context, repoPath string) ([]string, error) {
	kept, err := keptBranches(ctx, repoPath)
	if err != nil || len(kept) == 0 {
		return nil, err
	}
	head, _ := gitexec.OutputIn(ctx, repoPath, nil, "symbolic-ref", "--quiet", "HEAD")
	remotes, err := pushRemotes(ctx, repoPath, head)
	if err != nil {
		return nil, err
	}
	matching := configValue(ctx, repoPath, "push.default") == "matching"
	along := map[keptBranch]bool{}
	for _, b := range kept {
		along[b] = b.ref() == head
	}
	for _, remote := range remotes {
		refspecs, err := configValues(ctx, repoPath, "remote."+remote+".push")
		if err != nil {
			return nil, err
		}
		fetched, err := configValues(ctx, repoPath, "remote."+remote+".fetch")
		if err != nil {
			return nil, err
		}
		tracksAll := slices.ContainsFunc(fetched, func(refspec string) bool {
			return strings.TrimPrefix(refspec, "+") == "refs/heads/*:refs/remotes/"+remote+"/*"
		})
		mirror := configTrue(configValue(ctx, repoPath, "--bool", "remote."+remote+".mirror"))
		for _, b := range kept {
			// As of the last fetch.
			_, err := ResolveCommit(ctx, repoPath, "refs/remotes/"+remote+"/"+b.name)
			if mirror || sentBy(refspecs, b.name, matching, err == nil || !tracksAll) {
				along[b] = true
			}
		}
		for _, refspec := range refspecs {
			from := otherSource(ctx, repoPath, refspec)
			if from == "" {
				continue
			}
			in, err := keptInRevs(ctx, repoPath, remote, from, kept)
			if err != nil {
				return nil, err
			}
			for _, b := range in {
				along[b] = true
			}
		}
	}
	return shownNames(slices.DeleteFunc(kept, func(b keptBranch) bool { return !along[b] })), nil
}

// pushRemotes is where a plain push from the branch at ref goes.
func pushRemotes(ctx context.Context, repoPath, ref string) ([]string, error) {
	if ref != "" {
		remote, err := gitexec.OutputIn(ctx, repoPath, nil, "for-each-ref", "--format=%(push:remotename)", ref)
		if err != nil {
			return nil, err
		}
		if remote != "" {
			return []string{remote}, nil
		}
	}
	out, err := gitexec.RunIn(ctx, repoPath, "remote")
	remotes := strings.Fields(out.Stdout)
	if len(remotes) > 1 && slices.Contains(remotes, "origin") {
		remotes = []string{"origin"}
	}
	return remotes, err
}

func configValues(ctx context.Context, repoPath, key string) ([]string, error) {
	result, err := gitexec.Run(ctx, gitexec.Command{Dir: repoPath, Args: []string{"config", "--get-all", key}})
	return lines(result.Stdout), err
}

// sentBy reports whether a remote's push refspecs send the branch. With none,
// or for ":", Git pushes the branches the remote has too.
func sentBy(refspecs []string, branch string, matching, onRemote bool) bool {
	if len(refspecs) == 0 {
		return matching && onRemote
	}
	sent := false
	for _, refspec := range refspecs {
		if excluded, ok := strings.CutPrefix(refspec, "^"); ok {
			// Git takes a short name here without a word, and excludes nothing.
			if strings.HasPrefix(excluded, "refs/heads/") && refMatches(excluded, branch) {
				return false
			}
			continue
		}
		source := refspecSource(refspec)
		sent = sent || refMatches(source, branch) || source == "" && onRemote
	}
	return sent
}

func refspecSource(refspec string) string {
	source, _, _ := strings.Cut(strings.TrimPrefix(refspec, "+"), ":")
	return source
}

// otherSource is what a push refspec sends besides branches, for rev-list: a
// tag or any commit by name, or --tags for a pattern that takes in tags.
func otherSource(ctx context.Context, repoPath, refspec string) string {
	source := refspecSource(refspec)
	if source == "" || strings.HasPrefix(refspec, "^") {
		return ""
	}
	if before, _, glob := strings.Cut(source, "*"); glob {
		if strings.HasPrefix("refs/tags/", before) || strings.HasPrefix(before, "refs/tags/") {
			return "--tags"
		}
		return ""
	}
	sha, err := ResolveCommit(ctx, repoPath, source)
	if err != nil {
		return ""
	}
	return sha
}

// refMatches reports whether a refspec's side, which may hold one *, names the branch.
func refMatches(pattern, branch string) bool {
	before, after, glob := strings.Cut(pattern, "*")
	for _, ref := range []string{"refs/heads/" + branch, "heads/" + branch, branch} {
		if ref == pattern || glob && len(ref) >= len(before)+len(after) && strings.HasPrefix(ref, before) && strings.HasSuffix(ref, after) {
			return true
		}
	}
	return false
}

// KeptLocalInTags is the branches kept local with commits that pushing a tag to
// remote would publish: ones the remote doesn't have, as of the last fetch, and
// no other branch does either. An empty tag is every tag.
func KeptLocalInTags(ctx context.Context, repoPath, remote, tag string) ([]string, error) {
	kept, err := keptBranches(ctx, repoPath)
	if err != nil || len(kept) == 0 {
		return nil, err
	}
	from := "--tags"
	if tag != "" {
		from = "refs/tags/" + tag
	}
	in, err := keptInRevs(ctx, repoPath, remote, from, kept)
	return shownNames(in), err
}

func keptInRevs(ctx context.Context, repoPath, remote, from string, kept []keptBranch) ([]keptBranch, error) {
	others := []string{"--not", "--remotes=" + remote}
	for _, b := range kept {
		others = append(others, "--exclude="+b.name)
	}
	others = append(others, "--branches")
	published, err := revList(ctx, repoPath, append([]string{from}, others...)...)
	if err != nil || len(published) == 0 {
		return nil, err
	}
	sent := map[string]bool{}
	for _, sha := range published {
		sent[sha] = true
	}
	var in []keptBranch
	for _, b := range kept {
		// With the ones it had before an amend, a rebase or a reset.
		had, err := reflogCommits(ctx, repoPath, b.ref())
		if err != nil {
			return nil, err
		}
		commits, err := gitexec.RunChecked(ctx, gitexec.Command{
			Dir:   repoPath,
			Args:  append([]string{"rev-list", "--ignore-missing", "--stdin"}, others...),
			Stdin: strings.NewReader(strings.Join(append(had, b.ref()), "\n") + "\n"),
		})
		if err != nil {
			return nil, err
		}
		if slices.ContainsFunc(strings.Fields(commits.Stdout), func(sha string) bool { return sent[sha] }) {
			in = append(in, b)
		}
	}
	return in, nil
}

func revList(ctx context.Context, repoPath string, args ...string) ([]string, error) {
	out, err := gitexec.RunIn(ctx, repoPath, append([]string{"rev-list"}, args...)...)
	return strings.Fields(out.Stdout), err
}

// HasUnpublished reports whether pushing ref to remote sends commits, as of the
// last fetch.
func HasUnpublished(ctx context.Context, repoPath, remote, ref string) (bool, error) {
	found, err := revList(ctx, repoPath, "-1", ref, "--not", "--remotes="+remote)
	return len(found) > 0, err
}

// reflogCommits is where a ref has been, newest first.
func reflogCommits(ctx context.Context, repoPath, ref string) ([]string, error) {
	out, err := gitexec.RunIn(ctx, repoPath, "reflog", "show", "--format=%H", ref, "--")
	return strings.Fields(out.Stdout), err
}

// keptCallouts names the branches kept local whose own commits are among what
// a push of another branch sends.
func keptCallouts(ctx context.Context, repoPath, pushed string, sendRange []string) []string {
	kept, err := keptBranches(ctx, repoPath)
	if err != nil || len(kept) == 0 {
		return nil
	}
	commits, err := revList(ctx, repoPath, sendRange...)
	if err != nil {
		return nil
	}
	sent := map[string]bool{}
	for _, sha := range commits {
		sent[sha] = true
	}
	// Committed on the pushed branch itself, and merged or rebased into the kept one.
	made, _ := gitexec.RunIn(ctx, repoPath, "reflog", "show", "--format=%H %gs", "refs/heads/"+pushed, "--")
	for _, line := range lines(made.Stdout) {
		if sha, action, _ := strings.Cut(line, " "); strings.HasPrefix(action, "commit") {
			delete(sent, sha)
		}
	}
	var callouts []string
	for _, b := range kept {
		if b.name == pushed {
			continue
		}
		own := []string{b.ref()}
		// Not the ones it started from, which belong to another branch.
		if had, err := reflogCommits(ctx, repoPath, b.ref()); err == nil && len(had) > 0 {
			own = append(own, "^"+had[len(had)-1])
		}
		commits, err := revList(ctx, repoPath, own...)
		if err != nil {
			continue
		}
		count := 0
		for _, sha := range commits {
			if sent[sha] {
				count++
			}
		}
		switch {
		case count == 1:
			callouts = append(callouts, "1 commit is from "+b.shown+", which is kept local.")
		case count > 1:
			callouts = append(callouts, fmt.Sprintf("%d commits are from %s, which is kept local.", count, b.shown))
		}
	}
	return callouts
}

// push runs git push. Git may push submodules along, and one with commits no
// remote has and a branch kept local stops that before anything is sent.
func push(ctx context.Context, repoPath string, args ...string) (gitexec.Result, error) {
	if pushesSubmodules(ctx, repoPath) {
		if err := refuseKeptInSubmodules(ctx, repoPath, args); err != nil {
			return gitexec.Result{}, err
		}
	}
	return gitexec.RunIn(ctx, repoPath, append([]string{"push"}, args...)...)
}

func pushesSubmodules(ctx context.Context, repoPath string) bool {
	settings, err := gitexec.Run(ctx, gitexec.Command{Dir: repoPath, Args: []string{"config", "--get-regexp", `^(push\.recursesubmodules|submodule\.recurse)$`}})
	set := lines(settings.Stdout)
	if err != nil || len(set) == 0 {
		return false
	}
	// Whichever of the two Git reads last wins. A key alone is true.
	_, value, hasValue := strings.Cut(set[len(set)-1], " ")
	return !hasValue || configTrue(value) && value != "check"
}

func refuseKeptInSubmodules(ctx context.Context, repoPath string, args []string) error {
	submodules, err := ListSubmodules(ctx, repoPath)
	if err != nil {
		return err
	}
	var marked []string
	for _, submodule := range submodules {
		if !submodule.Initialized {
			continue
		}
		kept, err := keptBranches(ctx, filepath.Join(repoPath, filepath.FromSlash(submodule.Path)))
		if err != nil {
			return err
		}
		if len(kept) > 0 {
			marked = append(marked, submodule.Path)
		}
	}
	if len(marked) == 0 {
		return nil
	}
	// Git names the submodules it would push.
	_, err = gitexec.RunIn(ctx, repoPath, append([]string{"push", "--dry-run", "--no-verify", "--recurse-submodules=check"}, args...)...)
	var appErr *gitexec.AppError
	if !errors.As(err, &appErr) || !strings.Contains(appErr.Detail, "not be found on any remote") {
		return err
	}
	for _, line := range lines(appErr.Detail) {
		if path := strings.TrimSpace(line); slices.Contains(marked, path) {
			return &gitexec.AppError{
				Message: "The submodule " + path + " has a branch kept local and commits no remote has, so nothing was sent. Push them from the submodule first.",
				Detail:  appErr.Detail,
			}
		}
	}
	return nil
}
