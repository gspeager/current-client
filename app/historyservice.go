package app

import (
	"context"
	"time"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/graph"
)

type HistoryService struct{}

type CommitInfo struct {
	SHA         string       `json:"sha"`
	ParentSHAs  []string     `json:"parentShas"`
	AuthorName  string       `json:"authorName"`
	AuthorEmail string       `json:"authorEmail"`
	Date        string       `json:"date"`
	Subject     string       `json:"subject"`
	Body        string       `json:"body"`
	CoAuthors   []AuthorInfo `json:"coAuthors"`
}

type ChangedFile struct {
	Status   string `json:"status"`
	Path     string `json:"path"`
	OrigPath string `json:"origPath"`
	Added    int    `json:"added"`
	Removed  int    `json:"removed"`
	Binary   bool   `json:"binary"`
}

type HistoryFilterInfo struct {
	Ref         string `json:"ref"`
	Since       string `json:"since"`
	Until       string `json:"until"`
	Author      string `json:"author"`
	Type        string `json:"type"`
	FirstParent bool   `json:"firstParent"`
}

func (s *HistoryService) GetHistory(ctx context.Context, repoPath string, limit, skip int, filter HistoryFilterInfo) ([]CommitInfo, error) {
	entries, err := git.History(ctx, repoPath, limit, skip, git.HistoryFilter(filter))
	if err != nil {
		return nil, err
	}
	return commitInfos(entries), nil
}

type OverviewDayInfo struct {
	Date     string `json:"date"`
	Commits  int    `json:"commits"`
	FirstRow int    `json:"firstRow"`
}

type OverviewMarkerInfo struct {
	Kind string `json:"kind"`
	Name string `json:"name"`
	Date string `json:"date"`
}

type HistoryOverviewInfo struct {
	Days    []OverviewDayInfo    `json:"days"`
	Markers []OverviewMarkerInfo `json:"markers"`
}

// GetHistoryOverview describes every commit GetHistory would list under filter.
func (s *HistoryService) GetHistoryOverview(repoPath string, filter HistoryFilterInfo) (HistoryOverviewInfo, error) {
	overview, err := git.Overview(context.Background(), repoPath, git.HistoryFilter(filter))
	if err != nil {
		return HistoryOverviewInfo{}, err
	}
	return HistoryOverviewInfo{
		Days: mapSlice(overview.Days, func(day git.OverviewDay) OverviewDayInfo {
			return OverviewDayInfo{day.Day.Format(time.RFC3339), day.Commits, day.FirstRow}
		}),
		Markers: mapSlice(overview.Markers, func(marker git.OverviewMarker) OverviewMarkerInfo {
			return OverviewMarkerInfo{marker.Kind, marker.Name, marker.At.Format(time.RFC3339)}
		}),
	}, nil
}

func (s *HistoryService) SearchHistory(repoPath, query string, limit int) ([]CommitInfo, error) {
	entries, err := git.SearchHistory(context.Background(), repoPath, query, limit)
	if err != nil {
		return nil, err
	}
	return commitInfos(entries), nil
}

// RangeCommits reads from what is already fetched, so a change's commits can
// show without asking its host.
func (s *HistoryService) RangeCommits(repoPath, from, to string) ([]CommitInfo, error) {
	entries, err := git.RangeHistory(context.Background(), repoPath, from, to, "")
	if err != nil {
		return nil, err
	}
	return commitInfos(entries), nil
}

// CommitRangeInfo is git.CommitRange. Apart is "" for a range, else why the two
// commits don't end one: "branches", "merge" or "shallow".
type CommitRangeInfo struct {
	Oldest  string       `json:"oldest"`
	Newest  string       `json:"newest"`
	Base    string       `json:"base"`
	Commits []CommitInfo `json:"commits"`
	Apart   string       `json:"apart"`
}

func (s *HistoryService) GetCommitRange(ctx context.Context, repoPath, a, b string) (CommitRangeInfo, error) {
	r, err := git.ReadCommitRange(ctx, repoPath, a, b)
	if err != nil {
		return CommitRangeInfo{}, err
	}
	return CommitRangeInfo{
		Oldest:  r.Oldest,
		Newest:  r.Newest,
		Base:    r.Base,
		Commits: commitInfos(r.Commits),
		Apart:   string(r.Apart),
	}, nil
}

func (s *HistoryService) FollowsConventionalCommits(repoPath string) (bool, error) {
	return git.FollowsConventionalCommits(context.Background(), repoPath)
}

func (s *HistoryService) GetCommitPosition(repoPath, sha string) (int, error) {
	return git.CommitPosition(context.Background(), repoPath, sha)
}

// CommitSignature is "none", "verified" or "unverified". Lists leave it out,
// since checking runs gpg or ssh-keygen for each signed commit.
func (s *HistoryService) CommitSignature(repoPath, sha string) (string, error) {
	status, err := git.CommitSignature(context.Background(), repoPath, sha)
	return string(status), err
}

func (s *HistoryService) BranchesContaining(repoPath, sha string) ([]string, error) {
	return git.BranchesContaining(context.Background(), repoPath, sha)
}

func (s *HistoryService) ResolveCommit(repoPath, ref string) (string, error) {
	return git.ResolveCommit(context.Background(), repoPath, ref)
}

func (s *HistoryService) GetFileHistory(repoPath, path string, limit, skip int) ([]CommitInfo, error) {
	entries, err := git.FileHistory(context.Background(), repoPath, path, limit, skip)
	if err != nil {
		return nil, err
	}
	return commitInfos(entries), nil
}

func commitInfos(entries []git.HistoryEntry) []CommitInfo {
	return mapSlice(entries, func(e git.HistoryEntry) CommitInfo {
		return CommitInfo{
			SHA:         e.SHA,
			ParentSHAs:  e.ParentSHAs,
			AuthorName:  e.AuthorName,
			AuthorEmail: e.AuthorEmail,
			Date:        e.Date.Format(time.RFC3339),
			Subject:     e.Subject,
			Body:        e.Body,
			CoAuthors:   mapSlice(git.CoAuthors(e.Trailers), func(a git.Author) AuthorInfo { return AuthorInfo(a) }),
		}
	})
}

type FileVersionInfo struct {
	SHA        string   `json:"sha"`
	ParentSHAs []string `json:"parentShas"`
	Subject    string   `json:"subject"`
	AuthorName string   `json:"authorName"`
	Date       string   `json:"date"`
	// Path is the file's name as of the commit.
	Path string `json:"path"`
	// OldPath is what the commit renamed or copied it from, or "".
	OldPath string `json:"oldPath"`
	// Copied is whether OldPath was kept.
	Copied bool `json:"copied"`
	// Counted is false where the lines aren't known, as in a partial clone.
	Counted bool `json:"counted"`
	Added   int  `json:"added"`
	Removed int  `json:"removed"`
	Binary  bool `json:"binary"`
}

// GetFileVersions reads every version for a limit of 0.
func (s *HistoryService) GetFileVersions(ctx context.Context, repoPath, path string, limit int, count bool) ([]FileVersionInfo, error) {
	revisions, err := git.FileRevisions(ctx, repoPath, path, limit, count)
	if err != nil {
		return nil, err
	}
	return mapSlice(revisions, func(r git.FileRevision) FileVersionInfo {
		return FileVersionInfo{
			SHA:        r.SHA,
			ParentSHAs: r.ParentSHAs,
			Subject:    r.Subject,
			AuthorName: r.AuthorName,
			Date:       r.Date.Format(time.RFC3339),
			Path:       r.Path,
			OldPath:    r.OldPath,
			Copied:     r.Copied,
			Counted:    r.Counted,
			Added:      r.Added,
			Removed:    r.Removed,
			Binary:     r.Binary,
		}
	}), nil
}

func (s *HistoryService) GetChangedFiles(repoPath, sha string) ([]ChangedFile, error) {
	ctx := context.Background()
	files, err := git.ChangedFiles(ctx, repoPath, sha)
	if err != nil {
		return nil, err
	}
	stats, err := git.CommitNumstat(ctx, repoPath, sha)
	if err != nil {
		return nil, err
	}
	return withLineCounts(files, stats), nil
}

type CommitSizeInfo struct {
	Added   int `json:"added"`
	Removed int `json:"removed"`
	Files   int `json:"files"`
}

// GetCommitSizes leaves out merges, and everything in a partial clone.
func (s *HistoryService) GetCommitSizes(ctx context.Context, repoPath string, shas []string) (map[string]CommitSizeInfo, error) {
	sizes, err := git.CommitSizes(ctx, repoPath, shas)
	if err != nil {
		return nil, err
	}
	infos := make(map[string]CommitSizeInfo, len(sizes))
	for sha, size := range sizes {
		infos[sha] = CommitSizeInfo(size)
	}
	return infos, nil
}

func withLineCounts(files []git.ChangedFile, stats []git.NumstatEntry) []ChangedFile {
	statsByPath := numstatByPath(stats)
	return mapSlice(files, func(f git.ChangedFile) ChangedFile {
		n := statsByPath[f.Path]
		return ChangedFile{
			Status:   f.Status,
			Path:     f.Path,
			OrigPath: f.OrigPath,
			Added:    n.Added,
			Removed:  n.Removed,
			Binary:   n.Binary,
		}
	})
}

type CommitRef struct {
	SHA        string   `json:"sha"`
	ParentSHAs []string `json:"parentShas"`
	// Uncommitted is a worktree's changes, drawn on the commit they're on.
	Uncommitted bool `json:"uncommitted,omitempty"`
}

type GraphNode struct {
	SHA             string `json:"sha"`
	Lane            int    `json:"lane"`
	HasChild        bool   `json:"hasChild"`
	ParentLanes     []int  `json:"parentLanes"`
	ConvergingLanes []int  `json:"convergingLanes"`
	PassThrough     []int  `json:"passThrough"`
}

func (s *HistoryService) ComputeGraphLayout(commits []CommitRef) []GraphNode {
	nodes := graph.Layout(mapSlice(commits, func(c CommitRef) graph.Commit { return graph.Commit(c) }))
	return mapSlice(nodes, func(n graph.Node) GraphNode { return GraphNode(n) })
}

type RefInfo struct {
	Kind string `json:"kind"`
	Name string `json:"name"`
	SHA  string `json:"sha"`
}

func (s *HistoryService) GetRefs(repoPath string) ([]RefInfo, error) {
	refs, err := git.ListRefs(context.Background(), repoPath)
	if err != nil {
		return nil, err
	}
	return mapSlice(refs, func(r git.Ref) RefInfo {
		return RefInfo{Kind: refKindString(r.Kind), Name: r.Name, SHA: r.SHA}
	}), nil
}

func refKindString(k git.RefKind) string {
	switch k {
	case git.RefBranch:
		return "branch"
	case git.RefRemoteBranch:
		return "remote"
	default:
		return "tag"
	}
}
