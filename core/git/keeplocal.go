package git

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
)

// Kept in the branch's own config section, which Git renames and deletes with it.
const keepLocalKey = "currentclientkeeplocal"

// SetKeepLocal marks a branch as not to be pushed. Git itself doesn't read it:
// callers check KeptLocal, KeptLocalInPush or KeptLocalInTags before pushing.
func SetKeepLocal(ctx context.Context, repoPath, branch string, on bool) error {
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

// KeptLocal is the branches marked with SetKeepLocal.
func KeptLocal(ctx context.Context, repoPath string) ([]string, error) {
	kept, err := cachedByRefs(ctx, repoPath, "kept-local", func() ([]string, error) { return readKeptLocal(ctx, repoPath) })
	return slices.Clone(kept), err
}

func readKeptLocal(ctx context.Context, repoPath string) ([]string, error) {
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
	var marked []string
	for _, entry := range strings.Split(result.Stdout, "\x00") {
		if key, value, _ := strings.Cut(entry, "\n"); configTrue(value) {
			marked = append(marked, strings.TrimSuffix(strings.TrimPrefix(key, "branch."), "."+keepLocalKey))
		}
	}
	branches, err := ListBranches(ctx, repoPath)
	if err != nil {
		return nil, err
	}
	// A section can outlive a branch that something other than `git branch` deleted.
	return slices.DeleteFunc(marked, func(name string) bool {
		return !slices.ContainsFunc(branches, func(b Branch) bool { return b.Name == name })
	}), nil
}

// KeptLocalInPush is the branches kept local that a plain `git push` would
// send: the current one, and any that push.default=matching, a remote's push
// refspecs or a mirror add to it.
func KeptLocalInPush(ctx context.Context, repoPath string) ([]string, error) {
	kept, err := KeptLocal(ctx, repoPath)
	if err != nil || len(kept) == 0 {
		return nil, err
	}
	head, _ := HeadBranch(ctx, repoPath)
	remotes, err := pushRemotes(ctx, repoPath, head)
	if err != nil {
		return nil, err
	}
	matching := configValue(ctx, repoPath, "push.default") == "matching"
	along := map[string]bool{head: true}
	for _, remote := range remotes {
		mirror := configTrue(configValue(ctx, repoPath, "--bool", "remote."+remote+".mirror"))
		refspecs, err := gitexec.Run(ctx, gitexec.Command{Dir: repoPath, Args: []string{"config", "--get-all", "remote." + remote + ".push"}})
		if err != nil {
			return nil, err
		}
		for _, name := range kept {
			// Only a branch the remote has too, as of the last fetch.
			_, err := ResolveCommit(ctx, repoPath, "refs/remotes/"+remote+"/"+name)
			if mirror || sentBy(lines(refspecs.Stdout), name, matching, err == nil) {
				along[name] = true
			}
		}
	}
	return slices.DeleteFunc(kept, func(name string) bool { return !along[name] }), nil
}

// pushRemotes is where a plain push from branch goes, or every remote it might.
func pushRemotes(ctx context.Context, repoPath, branch string) ([]string, error) {
	out, err := gitexec.RunIn(ctx, repoPath, "for-each-ref", "--format=%(push:remotename)", "refs/heads/"+branch)
	if err != nil {
		return nil, err
	}
	if remote := strings.TrimSpace(out.Stdout); remote != "" && branch != "" {
		return []string{remote}, nil
	}
	out, err = gitexec.RunIn(ctx, repoPath, "remote")
	return strings.Fields(out.Stdout), err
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
			if refMatches(excluded, branch) {
				return false
			}
			continue
		}
		source, _, _ := strings.Cut(strings.TrimPrefix(refspec, "+"), ":")
		sent = sent || refMatches(source, branch) || source == "" && onRemote
	}
	return sent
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
	kept, err := KeptLocal(ctx, repoPath)
	if err != nil || len(kept) == 0 {
		return nil, err
	}
	tags := "--tags"
	if tag != "" {
		tags = "refs/tags/" + tag
	}
	others := []string{"--not", "--remotes=" + remote}
	for _, name := range kept {
		others = append(others, "--exclude="+name)
	}
	others = append(others, "--branches")
	only := func(from string) ([]string, error) {
		out, err := gitexec.RunIn(ctx, repoPath, append([]string{"rev-list", from}, others...)...)
		return strings.Fields(out.Stdout), err
	}
	tagged, err := only(tags)
	if err != nil || len(tagged) == 0 {
		return nil, err
	}
	published := map[string]bool{}
	for _, sha := range tagged {
		published[sha] = true
	}
	var in []string
	for _, name := range kept {
		commits, err := only("refs/heads/" + name)
		if err != nil {
			return nil, err
		}
		if slices.ContainsFunc(commits, func(sha string) bool { return published[sha] }) {
			in = append(in, name)
		}
	}
	return in, nil
}
