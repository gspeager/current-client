package app

import (
	"context"
	"errors"
	"slices"
	"sync"

	"github.com/gspeager/current-client/core/board"
	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/overlap"
	"github.com/gspeager/current-client/internal/config"
	"github.com/gspeager/current-client/internal/policy"
	"github.com/gspeager/current-client/internal/tasks"
)

type WorktreeService struct {
	board board.Reader
	// copying is the worktrees being copied into, by git.PathKey.
	copying sync.Map
}

type WorktreeInfo struct {
	Path    string `json:"path"`
	Branch  string `json:"branch"`
	Head    string `json:"head"`
	Main    bool   `json:"main"`
	Current bool   `json:"current"`
	Locked  bool   `json:"locked"`
	Missing bool   `json:"missing"`
	Bare    bool   `json:"bare"`
}

func (s *WorktreeService) List(repoPath string) ([]WorktreeInfo, error) {
	worktrees, err := git.ListWorktrees(context.Background(), repoPath)
	if err != nil {
		return nil, err
	}
	return mapSlice(worktrees, func(w git.Worktree) WorktreeInfo { return WorktreeInfo(w) }), nil
}

// CopyChoice is an ignored file or folder a new worktree can be given.
type CopyChoice struct {
	Path string `json:"path"`
	// Included means .worktreeinclude lists it.
	Included bool `json:"included"`
	Chosen   bool `json:"chosen"`
}

// CopyGroupInfo is what was left out for one reason.
type CopyGroupInfo struct {
	Reason string `json:"reason"`
	Count  int    `json:"count"`
	// Items is the first mostCopyItems of Count.
	Items []CopyItem `json:"items"`
}

type CopyItem struct {
	Path   string `json:"path"`
	Detail string `json:"detail"`
}

const mostCopyItems = 200

type WorktreeCopyInfo struct {
	Files   int             `json:"files"`
	Secrets []string        `json:"secrets"`
	Skipped []CopyGroupInfo `json:"skipped"`
	// Problem is why nothing more was copied into the worktree, which was still added.
	Problem string `json:"problem"`
}

// CopyChoices is the open worktree's ignored files, chosen ones first: the last
// choice, or .worktreeinclude for what it hasn't covered.
func (s *WorktreeService) CopyChoices(repoPath string) ([]CopyChoice, error) {
	paths, err := git.IgnoredPaths(context.Background(), repoPath)
	if err != nil {
		return nil, err
	}
	last := configOrDefault().WorktreeCopies[tasksKey(repoPath)]
	choices := mapSlice(paths, func(p git.IgnoredPath) CopyChoice {
		chosen := slices.Contains(last.Copy, p.Path) || p.Included && !slices.Contains(last.Skip, p.Path)
		return CopyChoice{Path: p.Path, Included: p.Included, Chosen: chosen}
	})
	slices.SortStableFunc(choices, func(a, b CopyChoice) int {
		rank := func(c CopyChoice) int {
			switch {
			case c.Chosen:
				return 0
			case c.Included:
				return 1
			}
			return 2
		}
		return rank(a) - rank(b)
	})
	return choices, nil
}

// Add checks out branch in a new worktree at path, creating the branch from
// HEAD first when create is set, then copies the chosen ignored files into it
// and remembers the choice. choices is nil where they were never shown.
func (s *WorktreeService) Add(repoPath, path, branch string, create bool, choices []CopyChoice) (WorktreeCopyInfo, error) {
	ctx := context.Background()
	if err := git.AddWorktree(ctx, repoPath, path, branch, create, ""); err != nil {
		return WorktreeCopyInfo{}, err
	}
	var chosen []string
	for _, c := range choices {
		if c.Chosen {
			chosen = append(chosen, c.Path)
		}
	}
	key := git.PathKey(path)
	s.copying.Store(key, true)
	defer s.copying.Delete(key)
	result, err := git.CopyIgnored(ctx, repoPath, path, chosen)
	info := WorktreeCopyInfo{
		Files:   result.Files,
		Secrets: append([]string{}, result.Secrets...),
		Skipped: groupSkips(result.Skipped),
	}
	if err == nil {
		err = rememberCopies(repoPath, choices)
	}
	if err != nil {
		info.Problem = err.Error()
	}
	return info, nil
}

func groupSkips(skipped []git.CopySkip) []CopyGroupInfo {
	groups := []CopyGroupInfo{}
	for _, skip := range skipped {
		i := slices.IndexFunc(groups, func(g CopyGroupInfo) bool { return g.Reason == skip.Reason })
		if i < 0 {
			i = len(groups)
			groups = append(groups, CopyGroupInfo{Reason: skip.Reason})
		}
		groups[i].Count++
		if len(groups[i].Items) < mostCopyItems {
			groups[i].Items = append(groups[i].Items, CopyItem{Path: skip.Path, Detail: skip.Detail})
		}
	}
	return groups
}

// rememberCopies keeps earlier choices about files that aren't there now.
func rememberCopies(repoPath string, choices []CopyChoice) error {
	if len(choices) == 0 {
		return nil
	}
	return updateConfig(func(cfg *config.Config) {
		key := tasksKey(repoPath)
		last := cfg.WorktreeCopies[key]
		shown := func(path string) bool {
			return slices.ContainsFunc(choices, func(c CopyChoice) bool { return c.Path == path })
		}
		next := config.WorktreeCopy{
			Copy: slices.DeleteFunc(slices.Clone(last.Copy), shown),
			Skip: slices.DeleteFunc(slices.Clone(last.Skip), shown),
		}
		for _, c := range choices {
			switch {
			case c.Chosen:
				next.Copy = append(next.Copy, c.Path)
			case c.Included:
				next.Skip = append(next.Skip, c.Path)
			}
		}
		if cfg.WorktreeCopies == nil {
			cfg.WorktreeCopies = map[string]config.WorktreeCopy{}
		}
		cfg.WorktreeCopies[key] = next
	})
}

// removingWorktrees is by git.PathKey. Remove marks it and then looks for a task, and a
// task the other way around, so one of them always sees the other.
var removingWorktrees sync.Map

func (s *WorktreeService) Remove(repoPath, path string, force bool) error {
	if _, copying := s.copying.Load(git.PathKey(path)); copying {
		return errors.New("Files are still being copied into this worktree. Remove it when that is done.")
	}
	key := git.PathKey(path)
	removingWorktrees.Store(key, true)
	defer removingWorktrees.Delete(key)
	if taskResults.Running(key) {
		return errors.New("A task is still running in this worktree. Stop it before removing the worktree.")
	}
	ctx := context.Background()
	if err := git.RemoveWorktree(ctx, repoPath, path, force); err != nil {
		return err
	}
	forgetMarks(ctx, repoPath)
	return nil
}

type WorktreeChanges struct {
	Path    string `json:"path"`
	Branch  string `json:"branch"`
	Head    string `json:"head"`
	Changed int    `json:"changed"`
}

// OtherChanges is the other worktrees that have uncommitted changes.
func (s *WorktreeService) OtherChanges(repoPath string) ([]WorktreeChanges, error) {
	others, err := board.OtherWorktrees(context.Background(), repoPath)
	if err != nil {
		return nil, err
	}
	return mapSlice(others, func(u board.Uncommitted) WorktreeChanges {
		return WorktreeChanges{Path: u.Path, Branch: u.Branch, Head: u.Head, Changed: u.Changed}
	}), nil
}

// BoardInfo is every worktree side by side.
type BoardInfo struct {
	Base       string             `json:"base"`
	Columns    []BoardColumn      `json:"columns"`
	Collisions []GridConflictInfo `json:"collisions"`
	Unchecked  [][2]int           `json:"unchecked"`
	// Unpredicted is "", "git" where Git is too old to predict collisions, or
	// "partial" in a partial clone, where predicting would fetch.
	Unpredicted string `json:"unpredicted"`
	More        int    `json:"more"`
}

type BoardColumn struct {
	Worktree WorktreeInfo `json:"worktree"`
	Changed  int          `json:"changed"`
	// Files is the first mostBoardFiles changed files, colliding ones first.
	Files   []BoardFile `json:"files"`
	Added   int         `json:"added"`
	Removed int         `json:"removed"`
	Skipped int         `json:"skipped"`
	Ahead   int         `json:"ahead"`
	Behind  int         `json:"behind"`
	// BaseConflicts is the files that would conflict if the work were merged into Base.
	BaseConflicts []string `json:"baseConflicts"`
	// Tree is the worktree's files, committed or not: when it changes, so does the work.
	Tree    string `json:"tree"`
	Problem string `json:"problem"`
	// Running is whether something is running in the worktree's terminal.
	Running bool `json:"running"`
	// Tasks is the tasks chosen for the board that this worktree has.
	Tasks []BoardTask `json:"tasks"`
}

type BoardTask struct {
	Task    TaskInfo        `json:"task"`
	Running bool            `json:"running"`
	Result  *TaskResultInfo `json:"result"`
}

type BoardFile struct {
	Path   string `json:"path"`
	Status string `json:"status"`
}

func (s *WorktreeService) Board(repoPath string) (BoardInfo, error) {
	read, err := s.board.Read(context.Background(), repoPath)
	if err != nil {
		return BoardInfo{}, err
	}
	info := BoardInfo{
		Base:       read.Base,
		Collisions: mapSlice(read.Collisions, func(c overlap.GridConflict) GridConflictInfo { return GridConflictInfo(c) }),
		Unchecked:  read.Unchecked,
		More:       read.More,
	}
	colliding := make([]map[string]bool, len(read.Columns))
	for _, c := range read.Collisions {
		for _, i := range []int{c.A, c.B} {
			if colliding[i] == nil {
				colliding[i] = map[string]bool{}
			}
			for _, file := range c.Files {
				colliding[i][file] = true
			}
		}
	}
	cfg := configOrDefault()
	key := tasksKey(repoPath)
	for i, c := range read.Columns {
		column := boardColumn(c, colliding[i])
		column.Tasks = boardTasks(cfg, key, c)
		info.Columns = append(info.Columns, column)
	}
	switch {
	case errors.Is(read.Unpredicted, git.ErrMergeTreeUnsupported):
		info.Unpredicted = "git"
	case errors.Is(read.Unpredicted, overlap.ErrPartialClone):
		info.Unpredicted = "partial"
	}
	return info, nil
}

// mostBoardFiles is what a column has room for. Every read sends the files
// again, so the cap also bounds each read's size.
const mostBoardFiles = 100

func boardColumn(c board.Column, colliding map[string]bool) BoardColumn {
	column := BoardColumn{
		Worktree:      WorktreeInfo(c.Worktree),
		Tree:          c.Tree,
		Skipped:       c.Skipped,
		Ahead:         c.Ahead,
		Behind:        c.Behind,
		BaseConflicts: append([]string{}, c.BaseConflicts...),
		Problem:       c.Problem,
		Running:       !policy.LocalCommandsOff() && terminals.AnyBusyWhere(func(path string) bool { return git.SamePath(path, c.Path) }),
		Changed:       len(c.Files),
		Files:         []BoardFile{},
	}
	var rest []BoardFile
	for _, f := range c.Files {
		column.Added += f.Added
		column.Removed += f.Removed
		if file := (BoardFile{Path: f.Path, Status: f.Status[:1]}); colliding[f.Path] {
			column.Files = append(column.Files, file)
		} else {
			rest = append(rest, file)
		}
	}
	if room := mostBoardFiles - len(column.Files); room > 0 {
		column.Files = append(column.Files, rest[:min(room, len(rest))]...)
	}
	return column
}

func boardTasks(cfg config.Config, key string, c board.Column) []BoardTask {
	shown := []BoardTask{}
	onBoard := cfg.BoardTasks[key]
	if len(onBoard) == 0 || c.Missing {
		return shown
	}
	worktree := git.PathKey(c.Path)
	for _, task := range tasks.Discover(c.Path, customTasks(cfg, c.Path)) {
		if !slices.Contains(onBoard, task.ID) {
			continue
		}
		outcome, has, running := taskResults.Of(worktree, task.ID)
		one := BoardTask{Task: taskInfo(cfg, c.Path, key, task), Running: running}
		if has {
			result := resultInfo(outcome, c.Tree, task.Command)
			one.Result = &result
		}
		shown = append(shown, one)
	}
	return shown
}
