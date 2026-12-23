package app

import (
	"context"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/repository"
	"golang.org/x/sync/errgroup"
)

type StatusService struct{}

type FileStatus struct {
	Path           string `json:"path"`
	OrigPath       string `json:"origPath"`
	IndexStatus    string `json:"indexStatus"`
	WorktreeStatus string `json:"worktreeStatus"`
	Conflicted     bool   `json:"conflicted"`
	IndexAdded     int    `json:"indexAdded"`
	IndexRemoved   int    `json:"indexRemoved"`
	IndexBinary    bool   `json:"indexBinary"`
	WorkAdded      int    `json:"workAdded"`
	WorkRemoved    int    `json:"workRemoved"`
	WorkBinary     bool   `json:"workBinary"`
	// Submodule is set for a submodule: what changed inside it.
	Submodule *SubmoduleState `json:"submodule"`
	// LFS is set when .gitattributes stores the file in Git LFS.
	LFS bool `json:"lfs"`
}

type SubmoduleState struct {
	CommitChanged bool `json:"commitChanged"`
	Modified      bool `json:"modified"`
	Untracked     bool `json:"untracked"`
}

// GetStatus reports staged and unstaged line counts separately, since a
// partially staged file has a diff on each side.
func (s *StatusService) GetStatus(repoPath string) ([]FileStatus, error) {
	// The line counts don't need the status, so they run beside it: the
	// working tree's is the slowest of these on a large change. One failing
	// doesn't cancel the others, since a killed git status would leave
	// .git/index.lock behind.
	var g errgroup.Group
	ctx := context.Background()
	var workStats, indexStats []git.NumstatEntry
	g.Go(func() (err error) {
		workStats, err = git.WorkingTreeNumstat(ctx, repoPath)
		return err
	})
	g.Go(func() (err error) {
		indexStats, err = git.IndexNumstat(ctx, repoPath)
		return err
	})
	var statuses []git.Status
	var lfs map[string]bool
	g.Go(func() (err error) {
		if statuses, err = git.GetStatus(ctx, repoPath); err != nil {
			return err
		}
		lfs, err = git.LFSPaths(ctx, repoPath, mapSlice(statuses, func(st git.Status) string { return st.Path }))
		return err
	})
	if err := g.Wait(); err != nil {
		return nil, err
	}
	workByPath := numstatByPath(workStats)
	indexByPath := numstatByPath(indexStats)

	result := make([]FileStatus, len(statuses))
	for i, st := range statuses {
		fs := FileStatus{
			Path:           st.Path,
			OrigPath:       st.OrigPath,
			IndexStatus:    string(st.IndexStatus),
			WorktreeStatus: string(st.WorktreeStatus),
			Conflicted:     st.Conflicted,
			LFS:            lfs[st.Path],
		}
		if st.Submodule != nil {
			state := SubmoduleState(*st.Submodule)
			fs.Submodule = &state
		}
		if n, ok := workByPath[st.Path]; ok {
			fs.WorkAdded, fs.WorkRemoved, fs.WorkBinary = n.Added, n.Removed, n.Binary
		}
		if n, ok := indexByPath[st.Path]; ok {
			fs.IndexAdded, fs.IndexRemoved, fs.IndexBinary = n.Added, n.Removed, n.Binary
		}
		result[i] = fs
	}
	return result, nil
}

func numstatByPath(entries []git.NumstatEntry) map[string]git.NumstatEntry {
	byPath := make(map[string]git.NumstatEntry, len(entries))
	for _, n := range entries {
		byPath[n.Path] = n
	}
	return byPath
}

func (s *StatusService) StageFile(repoPath, path string) error {
	return git.StageFile(context.Background(), repoPath, path)
}

func (s *StatusService) UnstageFile(repoPath, path string) error {
	return git.UnstageFile(context.Background(), repoPath, path)
}

func (s *StatusService) StageFiles(repoPath string, paths []string) error {
	return git.StageFiles(context.Background(), repoPath, paths)
}

func (s *StatusService) UnstageFiles(repoPath string, paths []string) error {
	return git.UnstageFiles(context.Background(), repoPath, paths)
}

func (s *StatusService) DiscardFile(repoPath, path string) error {
	snapshotBefore(repoPath, "discard")
	return git.DiscardFile(context.Background(), repoPath, path)
}

func (s *StatusService) DiscardFiles(repoPath string, paths []string) error {
	snapshotBefore(repoPath, "discard")
	return git.DiscardFiles(context.Background(), repoPath, paths)
}

func (s *StatusService) ListFiles(repoPath string) ([]string, error) {
	return git.WatchedPaths(context.Background(), repoPath)
}

func (s *StatusService) AddFileToGitignore(repoPath, path string) error {
	return repository.AddFileToGitignore(repoPath, path)
}

func (s *StatusService) AddToGitignore(repoPath, pattern string) error {
	return repository.AddToGitignore(repoPath, pattern)
}
