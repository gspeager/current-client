package git

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"github.com/gspeager/current-client/core/filekind"
	"github.com/gspeager/current-client/core/gitexec"
)

// WorktreeIncludeFile lists, with .gitignore's patterns, the ignored files a
// new worktree needs.
const WorktreeIncludeFile = ".worktreeinclude"

// IgnoredPath is a file or a whole folder that Git ignores.
type IgnoredPath struct {
	// Path is relative to the worktree with forward slashes, and ends in one for a folder.
	Path string
	// Included means WorktreeIncludeFile matches it.
	Included bool
}

// IgnoredPaths is what git worktree add leaves behind, except folders that
// hold another worktree. A folder that WorktreeIncludeFile matches only part
// of comes with its matching files listed as well.
func IgnoredPaths(ctx context.Context, repoPath string) ([]IgnoredPath, error) {
	result, err := gitexec.RunChecked(ctx, gitexec.Command{
		Dir:  repoPath,
		Args: []string{"status", "--porcelain", "-z", "--ignored=matching", "--untracked-files=all", "--ignore-submodules=all", "--no-renames"},
		Env:  []string{"GIT_OPTIONAL_LOCKS=0"},
	})
	if err != nil {
		return nil, err
	}
	worktrees, err := ListWorktrees(ctx, repoPath)
	if err != nil {
		return nil, err
	}
	var paths []IgnoredPath
	for _, entry := range strings.Split(result.Stdout, "\x00") {
		ignored, ok := strings.CutPrefix(entry, "!! ")
		if ok && !holdsWorktree(repoPath, ignored, worktrees) {
			paths = append(paths, IgnoredPath{Path: ignored})
		}
	}
	return markIncluded(ctx, repoPath, paths)
}

func holdsWorktree(repoPath, ignored string, worktrees []Worktree) bool {
	if !strings.HasSuffix(ignored, "/") {
		return false
	}
	folder := PathKey(filepath.Join(repoPath, ignored))
	return slices.ContainsFunc(worktrees, func(w Worktree) bool {
		key := PathKey(w.Path)
		return key == folder || strings.HasPrefix(key, folder+string(filepath.Separator))
	})
}

func markIncluded(ctx context.Context, repoPath string, paths []IgnoredPath) ([]IgnoredPath, error) {
	list := filepath.Join(repoPath, WorktreeIncludeFile)
	if info, err := os.Stat(list); err != nil || !info.Mode().IsRegular() || len(paths) == 0 {
		return paths, nil
	}
	files := func(patterns ...string) ([]string, error) {
		result, err := gitexec.RunIn(ctx, repoPath, append([]string{"ls-files", "-z", "--others", "--ignored"}, patterns...)...)
		return strings.FieldsFunc(result.Stdout, func(r rune) bool { return r == 0 }), err
	}
	matching, err := files("--exclude-from=" + list)
	if err != nil {
		return nil, err
	}
	ignored, err := files("--exclude-standard")
	if err != nil {
		return nil, err
	}
	matches := make(map[string]bool, len(matching))
	for _, file := range matching {
		matches[file] = true
	}
	total, wanted := map[string]int{}, map[string][]string{}
	folders := map[string]bool{}
	for _, p := range paths {
		folders[p.Path] = true
	}
	for _, file := range ignored {
		owner := file
		for !folders[owner] && owner != "./" {
			owner = path.Dir(strings.TrimSuffix(owner, "/")) + "/"
		}
		total[owner]++
		if matches[file] {
			wanted[owner] = append(wanted[owner], file)
		}
	}
	var marked []IgnoredPath
	for _, p := range paths {
		p.Included = total[p.Path] > 0 && len(wanted[p.Path]) == total[p.Path]
		marked = append(marked, p)
		if !p.Included {
			for _, file := range wanted[p.Path] {
				marked = append(marked, IgnoredPath{Path: file, Included: true})
			}
		}
	}
	return marked, nil
}

// Why CopyIgnored left something out.
const (
	CopyKept       = "kept"       // the new worktree already has it
	CopyNotIgnored = "notIgnored" // Git doesn't ignore it there, so it could be committed
	CopyOutside    = "outside"    // a link that leads out of the worktree
	CopySpecial    = "special"    // a socket, a device or another repository's worktree
	CopyFailed     = "failed"     // nothing of it is left behind
)

type CopySkip struct {
	Reason string
	// Path is the first of Count.
	Path   string
	Count  int
	Detail string
}

type CopyResult struct {
	Files int
	// Secrets is the copied files whose names say they hold credentials.
	Secrets []string
	Skipped []CopySkip
}

func (r *CopyResult) skip(reason, file, detail string) {
	r.add(CopySkip{Reason: reason, Path: file, Count: 1, Detail: detail})
}

func (r *CopyResult) add(s CopySkip) {
	if i := slices.IndexFunc(r.Skipped, func(old CopySkip) bool { return old.Reason == s.Reason }); i >= 0 {
		r.Skipped[i].Count += s.Count
		return
	}
	r.Skipped = append(r.Skipped, s)
}

// CopyIgnored copies paths, as IgnoredPaths names them, between two worktrees.
// It never replaces a file or reaches outside either worktree, and a path that
// fails halfway is removed again before the next one starts.
func CopyIgnored(ctx context.Context, from, to string, paths []string) (CopyResult, error) {
	var result CopyResult
	if len(paths) == 0 {
		return result, nil
	}
	listed, err := IgnoredPaths(ctx, from)
	if err != nil {
		return result, err
	}
	current := make(map[string]bool, len(listed))
	for _, p := range listed {
		current[p.Path] = true
	}
	paths = slices.DeleteFunc(slices.Clone(paths), func(p string) bool {
		return !current[p] || slices.ContainsFunc(paths, func(folder string) bool {
			return p != folder && strings.HasSuffix(folder, "/") && strings.HasPrefix(p, folder)
		})
	})
	ignoredThere, err := ignoredIn(ctx, to, paths)
	if err != nil {
		return result, err
	}
	source, err := os.OpenRoot(from)
	if err != nil {
		return result, err
	}
	defer source.Close()
	target, err := os.OpenRoot(to)
	if err != nil {
		return result, err
	}
	defer target.Close()

	for _, p := range paths {
		if !ignoredThere[p] {
			result.skip(CopyNotIgnored, p, "")
			continue
		}
		c := copier{source: source, target: target}
		err := c.parents(path.Dir(strings.TrimSuffix(p, "/")))
		if err == nil {
			err = c.copy(ctx, strings.TrimSuffix(p, "/"))
		}
		if err != nil {
			c.undo()
			if ctx.Err() != nil {
				return result, ctx.Err()
			}
			result.skip(CopyFailed, p, err.Error())
			continue
		}
		result.Files += c.result.Files
		result.Secrets = append(result.Secrets, c.result.Secrets...)
		for _, s := range c.result.Skipped {
			result.add(s)
		}
	}
	return result, nil
}

func ignoredIn(ctx context.Context, repoPath string, paths []string) (map[string]bool, error) {
	result, err := gitexec.Run(ctx, gitexec.Command{
		Dir:   repoPath,
		Args:  []string{"check-ignore", "-z", "--stdin"},
		Stdin: strings.NewReader(strings.Join(paths, "\x00")),
	})
	if err != nil {
		return nil, err
	}
	// 1 is none of them.
	if result.ExitCode > 1 {
		return nil, gitexec.WrapResult(result)
	}
	ignored := map[string]bool{}
	for _, p := range strings.Split(result.Stdout, "\x00") {
		ignored[p] = true
	}
	return ignored, nil
}

type copier struct {
	source, target *os.Root
	// made is what undo removes, oldest first.
	made   []string
	result CopyResult
}

func (c *copier) undo() {
	for _, name := range slices.Backward(c.made) {
		_ = c.target.Remove(name)
	}
}

func (c *copier) parents(folder string) error {
	if folder == "." {
		return nil
	}
	if err := c.parents(path.Dir(folder)); err != nil {
		return err
	}
	_, err := c.folder(folder, 0o755)
	return err
}

// folder is false when something other than a folder has its place.
func (c *copier) folder(name string, mode fs.FileMode) (bool, error) {
	err := c.target.Mkdir(name, mode.Perm()|0o700)
	if errors.Is(err, fs.ErrExist) {
		info, err := c.target.Stat(name)
		return err == nil && info.IsDir(), nil
	}
	if err == nil {
		c.made = append(c.made, name)
	}
	return err == nil, err
}

func (c *copier) copy(ctx context.Context, name string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	info, err := c.source.Lstat(name)
	if err != nil {
		return err
	}
	switch {
	case info.IsDir():
		return c.copyFolder(ctx, name, info)
	case info.Mode()&fs.ModeSymlink != 0:
		return c.copyLink(name)
	case !info.Mode().IsRegular():
		c.result.skip(CopySpecial, name, "")
		return nil
	}
	err = c.copyFile(name, info)
	if errors.Is(err, fs.ErrExist) {
		c.result.skip(CopyKept, name, "")
		return nil
	}
	if err != nil {
		return err
	}
	c.result.Files++
	if filekind.IsSecret(name) {
		c.result.Secrets = append(c.result.Secrets, name)
	}
	return nil
}

func (c *copier) copyFolder(ctx context.Context, name string, info fs.FileInfo) error {
	// A .git file ties a folder to one place, and the new worktree itself has one.
	if git, err := c.source.Lstat(path.Join(name, ".git")); err == nil && !git.IsDir() {
		c.result.skip(CopySpecial, name, "")
		return nil
	}
	if ok, err := c.folder(name, info.Mode()); !ok || err != nil {
		if err == nil {
			c.result.skip(CopyKept, name, "")
		}
		return err
	}
	folder, err := c.source.Open(name)
	if err != nil {
		return err
	}
	entries, err := folder.ReadDir(-1)
	folder.Close()
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if err := c.copy(ctx, path.Join(name, entry.Name())); err != nil {
			return err
		}
	}
	return nil
}

func (c *copier) copyLink(name string) error {
	// A Root refuses to follow a link that leads out of it. One to nothing yet is fine.
	if _, err := c.source.Stat(name); err != nil && !errors.Is(err, fs.ErrNotExist) {
		c.result.skip(CopyOutside, name, "")
		return nil
	}
	to, err := c.source.Readlink(name)
	if err != nil {
		return err
	}
	err = c.target.Symlink(to, name)
	if errors.Is(err, fs.ErrExist) {
		c.result.skip(CopyKept, name, "")
		return nil
	}
	if err == nil {
		c.made = append(c.made, name)
	}
	return err
}

func (c *copier) copyFile(name string, info fs.FileInfo) error {
	in, err := c.source.Open(name)
	if err != nil {
		return err
	}
	defer in.Close()
	if cloned, err := cloneFile(in, c.target, name); cloned || errors.Is(err, fs.ErrExist) {
		if cloned {
			c.made = append(c.made, name)
		}
		return err
	}
	out, err := c.target.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, info.Mode().Perm()|0o200)
	if err != nil {
		return err
	}
	c.made = append(c.made, name)
	// On Linux this shares the blocks where the file system can.
	_, err = io.Copy(out, in)
	if err := errors.Join(err, out.Close()); err != nil {
		return err
	}
	return errors.Join(c.target.Chmod(name, info.Mode().Perm()), c.target.Chtimes(name, info.ModTime(), info.ModTime()))
}
