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
	CopyOutside    = "outside"    // a link out of the worktree, or in a circle
	CopySpecial    = "special"    // a socket, a device, a Windows junction or another repository's worktree
	CopyGone       = "gone"       // no longer ignored where it was, or it holds a worktree now
	CopyFailed     = "failed"     // nothing of it is left behind
	CopyStuck      = "stuck"      // it failed, and what was copied couldn't be removed again
	CopyExposed    = "exposed"    // Git doesn't ignore it there, and it couldn't be removed again
)

type CopySkip struct {
	Reason string
	Path   string
	Detail string
}

type CopyResult struct {
	Files int
	// Secrets is the copied files whose names say they hold credentials.
	Secrets []string
	Skipped []CopySkip
}

// CopyIgnored copies paths, as IgnoredPaths names them, between two worktrees.
// It never replaces a file or reaches outside either worktree. A path that
// fails halfway is removed again before the next one starts, and so is every
// file that Git turns out not to ignore in the new worktree.
func CopyIgnored(ctx context.Context, from, to string, paths []string) (CopyResult, error) {
	var none CopyResult
	if len(paths) == 0 {
		return none, nil
	}
	listed, err := IgnoredPaths(ctx, from)
	if err != nil {
		return none, err
	}
	source, err := os.OpenRoot(from)
	if err != nil {
		return none, err
	}
	defer source.Close()
	target, err := os.OpenRoot(to)
	if err != nil {
		return none, err
	}
	defer target.Close()
	c := copier{source: source, target: target}
	if c.submodules, err = submodulePaths(ctx, to); err != nil {
		return none, err
	}

	rules, rest := c.plan(listed, paths)
	for _, p := range rules {
		if err := c.path(ctx, p); err != nil {
			return none, errors.Join(err, c.undo(0))
		}
	}
	// Spares copying a large folder only to remove it again.
	var folders []string
	for _, p := range rest {
		if strings.HasSuffix(p, "/") {
			folders = append(folders, p)
		}
	}
	ignored, unclear, err := ignoredIn(ctx, to, folders)
	if err != nil {
		return none, errors.Join(err, c.undo(0))
	}
	for _, p := range rest {
		if detail, ok := unclear[p]; ok {
			c.skip(CopyFailed, p, detail)
			continue
		}
		if _, err := source.Lstat(path.Join(p, ".gitignore")); strings.HasSuffix(p, "/") && !ignored[p] && err != nil {
			c.skip(CopyNotIgnored, p, "")
			continue
		}
		if err := c.path(ctx, p); err != nil {
			return none, errors.Join(err, c.undo(0))
		}
	}
	if err := c.takeBackUnignored(ctx, to); err != nil {
		return none, errors.Join(err, c.undo(0))
	}
	result := CopyResult{Skipped: c.skipped}
	for _, made := range c.made {
		if made.kind != madeFile {
			continue
		}
		result.Files++
		if filekind.IsSecret(made.name) {
			result.Secrets = append(result.Secrets, made.name)
		}
	}
	return result, nil
}

// ignoredIn is which of paths Git ignores, and why for those it can't say it
// of, such as one behind a link.
func ignoredIn(ctx context.Context, repoPath string, paths []string) (ignored map[string]bool, unclear map[string]string, err error) {
	ignored, unclear = map[string]bool{}, map[string]string{}
	var ask func(paths []string) error
	ask = func(paths []string) error {
		if len(paths) == 0 {
			return nil
		}
		result, err := gitexec.Run(ctx, gitexec.Command{
			Dir:  repoPath,
			Args: []string{"check-ignore", "-z", "--stdin"},
			// check-ignore has no literal pathspecs, and a leading colon has a meaning.
			Stdin: strings.NewReader("./" + strings.Join(paths, "\x00./")),
		})
		if err != nil {
			return err
		}
		// 1 is none of them.
		if result.ExitCode <= 1 {
			for _, p := range strings.Split(result.Stdout, "\x00") {
				ignored[strings.TrimPrefix(p, "./")] = true
			}
			return nil
		}
		if len(paths) == 1 {
			unclear[paths[0]] = gitexec.WrapResult(result).Error()
			return nil
		}
		// One bad path fails them all.
		half := len(paths) / 2
		return errors.Join(ask(paths[:half]), ask(paths[half:]))
	}
	err = ask(paths)
	return ignored, unclear, err
}

func submodulePaths(ctx context.Context, repoPath string) (map[string]bool, error) {
	result, err := gitexec.RunIn(ctx, repoPath, "ls-files", "--stage", "-z")
	if err != nil {
		return nil, err
	}
	paths := map[string]bool{}
	for _, entry := range nulFields(result.Stdout) {
		if _, name, ok := strings.Cut(entry, "\t"); ok && strings.HasPrefix(entry, "160000 ") {
			paths[name] = true
		}
	}
	return paths, nil
}

type madeKind int

const (
	madeFile madeKind = iota
	madeLink
	madeFolder
)

type madeEntry struct {
	name string
	kind madeKind
}

type copier struct {
	source, target *os.Root
	// submodules is where the new worktree has them, set up or not. A file in the
	// place of one would keep it from being set up, and git status doesn't show it.
	submodules map[string]bool
	// made is everything created, oldest first.
	made    []madeEntry
	skipped []CopySkip
}

func (c *copier) skip(reason, name, detail string) {
	c.skipped = append(c.skipped, CopySkip{Reason: reason, Path: name, Detail: detail})
}

// plan leaves out paths inside a chosen folder, and puts the ignored .gitignore
// files first, with those above a path added: a folder of tools often has one
// that ignores all of it, itself included.
func (c *copier) plan(listed []IgnoredPath, paths []string) (rules, rest []string) {
	current := make(map[string]bool, len(listed))
	for _, p := range listed {
		current[p.Path] = true
	}
	chosen := make(map[string]bool, len(paths))
	for _, p := range paths {
		chosen[p] = true
	}
	planned := map[string]bool{}
	for _, p := range paths {
		inside := false
		var above []string
		for folder := path.Dir(strings.TrimSuffix(p, "/")); folder != "."; folder = path.Dir(folder) {
			inside = inside || chosen[folder+"/"] && current[folder+"/"]
			above = append(above, folder+"/.gitignore")
		}
		if inside {
			continue
		}
		if !current[p] {
			c.skip(CopyGone, p, "")
			continue
		}
		for _, rule := range append(above, p) {
			if planned[rule] || !current[rule] {
				continue
			}
			planned[rule] = true
			if path.Base(rule) == ".gitignore" {
				rules = append(rules, rule)
			} else {
				rest = append(rest, rule)
			}
		}
	}
	return rules, rest
}

// path copies one of the chosen paths, and fails only when ctx is done.
func (c *copier) path(ctx context.Context, p string) error {
	name, before, skipped := strings.TrimSuffix(p, "/"), len(c.made), len(c.skipped)
	err := c.parents(path.Dir(name))
	if err == nil {
		err = c.copy(ctx, name)
	}
	if err == nil || ctx.Err() != nil {
		return ctx.Err()
	}
	c.skipped = c.skipped[:skipped]
	c.skip(CopyFailed, p, err.Error())
	_ = c.undo(before)
	return nil
}

// undo removes what was made after the first keep entries.
func (c *copier) undo(keep int) error {
	var failed error
	for _, made := range slices.Backward(c.made[keep:]) {
		if err := c.target.Remove(made.name); err != nil && !errors.Is(err, fs.ErrNotExist) {
			failed = errors.Join(failed, err)
			if made.kind != madeFolder {
				c.skip(CopyStuck, made.name, err.Error())
			}
		}
	}
	c.made = c.made[:keep]
	return failed
}

// takeBackUnignored goes by git status, which decides what could be committed.
// check-ignore takes another spelling of a name for another file.
func (c *copier) takeBackUnignored(ctx context.Context, repoPath string) error {
	for again := true; again; {
		again = false
		listed, err := c.listed(ctx, repoPath)
		if err != nil {
			return err
		}
		var kept []madeEntry
		var skipped []CopySkip
		emptied := map[string]bool{}
		// A folder was made before what's in it.
		for _, made := range slices.Backward(c.made) {
			exposed := isIn(listed, made.name)
			if made.kind == madeFolder {
				if (exposed || emptied[made.name]) && c.target.Remove(made.name) == nil {
					emptied[path.Dir(made.name)] = true
				} else {
					kept = append(kept, made)
				}
				continue
			}
			if !exposed {
				kept = append(kept, made)
				continue
			}
			if err := c.target.Remove(made.name); err != nil && !errors.Is(err, fs.ErrNotExist) {
				skipped = append(skipped, CopySkip{Reason: CopyExposed, Path: made.name, Detail: err.Error()})
				continue
			}
			skipped = append(skipped, CopySkip{Reason: CopyNotIgnored, Path: made.name})
			emptied[path.Dir(made.name)] = true
			// What it ignored may not be any more. Where the disk ignores case, so does Git.
			again = again || strings.EqualFold(path.Base(made.name), ".gitignore")
		}
		slices.Reverse(kept)
		slices.Reverse(skipped)
		c.made, c.skipped = kept, append(c.skipped, skipped...)
	}
	return nil
}

func isIn(folders map[string]bool, name string) bool {
	for ; name != "."; name = path.Dir(name) {
		if folders[name] {
			return true
		}
	}
	return false
}

// listed is what git status shows in the new worktree, by the names in made. A
// nested repository is shown as its folder.
func (c *copier) listed(ctx context.Context, repoPath string) (map[string]bool, error) {
	result, err := gitexec.RunChecked(ctx, gitexec.Command{
		Dir:  repoPath,
		Args: []string{"status", "--porcelain", "-z", "--untracked-files=all", "--no-renames"},
		Env:  []string{"GIT_OPTIONAL_LOCKS=0"},
	})
	if err != nil {
		return nil, err
	}
	names := make(map[string]bool, len(c.made))
	for _, made := range c.made {
		names[made.name] = true
	}
	listed := map[string]bool{}
	var bySize map[int64][]madeInfo
	for _, entry := range strings.Split(result.Stdout, "\x00") {
		if len(entry) < 4 {
			continue
		}
		name := strings.TrimSuffix(entry[3:], "/")
		listed[name] = true
		if names[name] {
			continue
		}
		// Git may spell it another way than the disk, in case or in accents.
		info, err := c.target.Lstat(name)
		if err != nil {
			continue
		}
		if bySize == nil {
			bySize = c.madeBySize()
		}
		for _, made := range bySize[info.Size()] {
			if os.SameFile(info, made.info) {
				listed[made.name] = true
			}
		}
	}
	return listed, nil
}

type madeInfo struct {
	name string
	info fs.FileInfo
}

func (c *copier) madeBySize() map[int64][]madeInfo {
	bySize := map[int64][]madeInfo{}
	for _, made := range c.made {
		if info, err := c.target.Lstat(made.name); err == nil {
			bySize[info.Size()] = append(bySize[info.Size()], madeInfo{made.name, info})
		}
	}
	return bySize
}

func (c *copier) parents(folder string) error {
	if folder == "." {
		return nil
	}
	if err := c.parents(path.Dir(folder)); err != nil {
		return err
	}
	ok, err := c.folder(folder, 0o755)
	if err == nil && !ok {
		err = &fs.PathError{Op: "copy into", Path: folder, Err: errors.New("not a folder there")}
	}
	return err
}

// folder is false when something other than a plain folder has its place, such
// as a link to one or a submodule.
func (c *copier) folder(name string, mode fs.FileMode) (bool, error) {
	if c.submodules[name] {
		return false, nil
	}
	err := c.target.Mkdir(name, mode.Perm()|0o700)
	if errors.Is(err, fs.ErrExist) {
		info, err := c.target.Lstat(name)
		return err == nil && info.IsDir(), nil
	}
	if err == nil {
		c.made = append(c.made, madeEntry{name, madeFolder})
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
		err = c.copyLink(name)
	case info.Mode().IsRegular():
		err = c.copyFile(name, info)
	default:
		c.skip(CopySpecial, name, "")
	}
	if errors.Is(err, fs.ErrExist) {
		c.skip(CopyKept, name, "")
		return nil
	}
	return err
}

func (c *copier) copyFolder(ctx context.Context, name string, info fs.FileInfo) error {
	// A .git file ties a folder to one place, and the new worktree itself has one.
	if git, err := c.source.Lstat(path.Join(name, ".git")); err == nil && !git.IsDir() {
		c.skip(CopySpecial, name, "")
		return nil
	}
	if ok, err := c.folder(name, info.Mode()); !ok || err != nil {
		if err == nil {
			c.skip(CopyKept, name, "")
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
		c.skip(CopyOutside, name, "")
		return nil
	}
	to, err := c.source.Readlink(name)
	if err != nil {
		return err
	}
	if err := c.target.Symlink(to, name); err != nil {
		return err
	}
	c.made = append(c.made, madeEntry{name, madeLink})
	return nil
}

func (c *copier) copyFile(name string, info fs.FileInfo) error {
	in, err := c.source.Open(name)
	if err != nil {
		return err
	}
	defer in.Close()
	if cloned, err := cloneFile(in, c.target, name); cloned || errors.Is(err, fs.ErrExist) {
		if cloned {
			c.made = append(c.made, madeEntry{name, madeFile})
		}
		return err
	}
	return c.writeFile(in, name, info)
}

func (c *copier) writeFile(in io.Reader, name string, info fs.FileInfo) error {
	out, err := c.target.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, info.Mode().Perm()|0o200)
	if err != nil {
		return err
	}
	c.made = append(c.made, madeEntry{name, madeFile})
	// On Linux this shares the blocks where the file system can.
	_, err = io.Copy(out, in)
	if err := errors.Join(err, out.Close()); err != nil {
		return err
	}
	return errors.Join(c.target.Chmod(name, info.Mode().Perm()), c.target.Chtimes(name, info.ModTime(), info.ModTime()))
}
