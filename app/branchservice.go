package app

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"time"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/readthrough"
	"github.com/gspeager/current-client/internal/notes"
)

type BranchService struct{}

type BranchInfo struct {
	Name           string `json:"name"`
	Current        bool   `json:"current"`
	Upstream       string `json:"upstream"`
	Ahead          int    `json:"ahead"`
	Behind         int    `json:"behind"`
	LastCommitDate string `json:"lastCommitDate"`
	WorktreePath   string `json:"worktreePath"`
	Tip            string `json:"tip"`
	// KeptLocal branches aren't pushed by the app; see keeplocal.go.
	KeptLocal bool `json:"keptLocal"`
}

type BranchStatusInfo struct {
	Current    string `json:"current"`
	Upstream   string `json:"upstream"`
	Ahead      int    `json:"ahead"`
	Behind     int    `json:"behind"`
	DetachedAt string `json:"detachedAt"`
	KeptLocal  bool   `json:"keptLocal"`
}

func (s *BranchService) ListLocal(repoPath string) ([]BranchInfo, error) {
	ctx := context.Background()
	branches, err := git.ListBranches(ctx, repoPath)
	if err != nil {
		return nil, err
	}
	kept, err := git.KeptLocal(ctx, repoPath)
	if err != nil {
		return nil, err
	}
	return mapSlice(branches, func(b git.Branch) BranchInfo {
		return BranchInfo{
			Name:           b.Name,
			Current:        b.Current,
			Upstream:       b.Upstream,
			Ahead:          b.Ahead,
			Behind:         b.Behind,
			LastCommitDate: b.LastCommitDate,
			WorktreePath:   b.WorktreePath,
			Tip:            b.Tip,
			KeptLocal:      slices.Contains(kept, b.Name),
		}
	}), nil
}

func (s *BranchService) ListRemote(repoPath string) ([]string, error) {
	return git.ListRemote(context.Background(), repoPath)
}

func (s *BranchService) CreateBranch(repoPath, name string) error {
	return git.CreateBranch(context.Background(), repoPath, name)
}

func (s *BranchService) CheckoutCommit(repoPath, sha string) error {
	snapshotBefore(repoPath, "checkout")
	return git.CheckoutCommit(context.Background(), repoPath, sha)
}

func (s *BranchService) CheckoutBranch(repoPath, name string) error {
	snapshotBefore(repoPath, "checkout")
	return git.CheckoutBranch(context.Background(), repoPath, name)
}

func (s *BranchService) CreateBranchAt(repoPath, name, startPoint string) error {
	if err := git.CreateBranchAt(context.Background(), repoPath, name, startPoint); err != nil {
		return err
	}
	if _, kept := deletedKept.LoadAndDelete(deletedKeptKey(repoPath, name, startPoint)); kept {
		return s.SetKeepLocal(repoPath, name, true)
	}
	return nil
}

func (s *BranchService) SetUpstream(repoPath, branch, remoteBranch string) error {
	return git.SetUpstream(context.Background(), repoPath, branch, remoteBranch)
}

func (s *BranchService) UnsetUpstream(repoPath, branch string) error {
	return git.UnsetUpstream(context.Background(), repoPath, branch)
}

func (s *BranchService) RenameBranch(repoPath, oldName, newName string) error {
	ctx := context.Background()
	if err := git.RenameBranch(ctx, repoPath, oldName, newName); err != nil {
		return err
	}
	return errors.Join(
		renameInStacks(repoPath, oldName, newName),
		readthrough.Rename(ctx, repoPath, "refs/heads/"+oldName, "refs/heads/"+newName),
		notes.Rename(notesKey(ctx, repoPath), "refs/heads/"+oldName, "refs/heads/"+newName),
	)
}

// DeleteBranch returns the deleted branch's tip, so it can be recreated.
func (s *BranchService) DeleteBranch(repoPath, name string, force bool) (string, error) {
	ctx := context.Background()
	tip, err := git.ResolveCommit(ctx, repoPath, "refs/heads/"+name)
	if err != nil {
		return "", err
	}
	// Only when deleting it would leave its commits unreachable.
	if force && !git.CommitOnAnotherRef(ctx, repoPath, tip, "refs/heads/"+name) {
		snapshotTip(repoPath, "branch delete", name, tip)
	}
	kept, err := git.KeptLocalNamed(ctx, repoPath, []string{name})
	if err != nil {
		return "", err
	}
	if err := git.DeleteBranch(ctx, repoPath, name, force); err != nil {
		return tip, err
	}
	if len(kept) > 0 {
		deletedKept.Store(deletedKeptKey(repoPath, name, tip), true)
	}
	forgetMarks(ctx, repoPath)
	return tip, nil
}

// MergeBranch takes mode "" (fast-forward when possible), "no-ff" or "squash".
func (s *BranchService) MergeBranch(repoPath, branch, mode string) error {
	m := git.MergeMode(mode)
	if m != git.MergeFastForward && m != git.MergeCommit && m != git.MergeSquash {
		return &gitexec.AppError{Message: "Unknown merge option.", Detail: mode}
	}
	return git.MergeBranchMode(context.Background(), repoPath, branch, m)
}

func (s *BranchService) DefaultBranch(repoPath string) (string, error) {
	return git.DefaultBranch(context.Background(), repoPath)
}

type RebasePreviewCommitInfo struct {
	SHA     string   `json:"sha"`
	Subject string   `json:"subject"`
	Outcome string   `json:"outcome"`
	Files   []string `json:"files"`
}

type RebasePreviewInfo struct {
	Current       string                    `json:"current"`
	Onto          string                    `json:"onto"`
	Commits       []RebasePreviewCommitInfo `json:"commits"`
	Predicted     bool                      `json:"predicted"`
	DroppedMerges int                       `json:"droppedMerges"`
	ForcePush     bool                      `json:"forcePush"`
	Upstream      string                    `json:"upstream"`
	Dirty         bool                      `json:"dirty"`
	Command       string                    `json:"command"`
}

func previewCommitInfo(commit git.PreviewCommit) RebasePreviewCommitInfo {
	return RebasePreviewCommitInfo{commit.SHA, commit.Subject, string(commit.Outcome), append([]string{}, commit.Files...)}
}

func (s *BranchService) PreviewRebase(repoPath, onto string) (RebasePreviewInfo, error) {
	preview, err := git.PreviewRebase(context.Background(), repoPath, onto)
	if err != nil {
		return RebasePreviewInfo{}, err
	}
	return RebasePreviewInfo{
		Current:       preview.Current,
		Onto:          preview.Onto,
		Commits:       mapSlice(preview.Commits, previewCommitInfo),
		Predicted:     preview.Predicted,
		DroppedMerges: preview.DroppedMerges,
		ForcePush:     preview.ForcePush,
		Upstream:      preview.Upstream,
		Dirty:         preview.Dirty,
		Command:       preview.Command,
	}, nil
}

func (s *BranchService) RebaseOnto(repoPath, onto string) error {
	return git.RebaseOnto(context.Background(), repoPath, onto)
}

func (s *BranchService) CurrentBranchStatus(repoPath string) (BranchStatusInfo, error) {
	ctx := context.Background()
	status, err := git.CurrentBranchStatus(ctx, repoPath)
	if err != nil {
		return BranchStatusInfo{}, err
	}
	kept, err := git.KeptLocal(ctx, repoPath)
	return BranchStatusInfo{
		Current:    status.Current,
		Upstream:   status.Upstream,
		Ahead:      status.Ahead,
		Behind:     status.Behind,
		DetachedAt: status.DetachedAt,
		KeptLocal:  slices.Contains(kept, status.Current),
	}, err
}

// MergedBranchInfo is a local branch whose work is already in Base, found
// with Git alone, or merged on the host when the cache knows that.
var longLived = map[string]bool{"develop": true, "dev": true, "staging": true, "production": true, "release": true}

type MergedBranchInfo struct {
	Name     string `json:"name"`
	Current  bool   `json:"current"`
	Upstream string `json:"upstream"`
	Tip      string `json:"tip"`
	// Newer means the branch has commits past what was merged.
	Newer bool `json:"newer"`
	// LongLived is a branch most teams keep on purpose, such as develop.
	LongLived bool `json:"longLived"`
	// Number is the host's change that merged it, 0 when Git alone found it.
	Number int    `json:"number"`
	Prefix string `json:"prefix"`
}

type MergedBranches struct {
	Default  string             `json:"default"`
	Base     string             `json:"base"`
	Branches []MergedBranchInfo `json:"branches"`
}

func (s *BranchService) MergedBranches(repoPath string) (MergedBranches, error) {
	ctx := context.Background()
	report, err := git.MergedBranches(ctx, repoPath)
	if err != nil {
		return MergedBranches{}, err
	}
	def, err := git.DefaultBranch(ctx, repoPath)
	if err != nil {
		return MergedBranches{}, err
	}
	result := MergedBranches{Default: def, Base: report.Base}
	listed := map[string]int{}
	for _, b := range report.Branches {
		listed[b.Name] = len(result.Branches)
		result.Branches = append(result.Branches, MergedBranchInfo{
			Name: b.Name, Current: b.Current, Upstream: b.Upstream, Tip: b.Tip, Newer: b.Newer, LongLived: longLived[b.Name],
		})
	}
	onHost := mergedOnHost(repoPath)
	if len(onHost) == 0 {
		return result, nil
	}
	branches, err := git.ListBranches(ctx, repoPath)
	if err != nil {
		return MergedBranches{}, err
	}
	for _, b := range branches {
		change, ok := onHost[b.Upstream]
		if !ok || b.Name == def {
			continue
		}
		if i, ok := listed[b.Name]; ok {
			result.Branches[i].Number, result.Branches[i].Prefix = change.Number, change.Prefix
			continue
		}
		result.Branches = append(result.Branches, MergedBranchInfo{
			Name: b.Name, Current: b.Current, Upstream: b.Upstream, Tip: b.Tip,
			Newer: b.Tip != change.HeadSHA, LongLived: longLived[b.Name], Number: change.Number, Prefix: change.Prefix,
		})
	}
	return result, nil
}

type BranchReviewRowInfo struct {
	Name           string       `json:"name"`
	Current        bool         `json:"current"`
	Upstream       string       `json:"upstream"`
	Ahead          int          `json:"ahead"`
	Behind         int          `json:"behind"`
	AheadBase      int          `json:"aheadBase"`
	BehindBase     int          `json:"behindBase"`
	Merged         bool         `json:"merged"`
	MergedChange   string       `json:"mergedChange"`
	OpenChange     string       `json:"openChange"`
	Stale          bool         `json:"stale"`
	Unpushed       bool         `json:"unpushed"`
	LastCommitDate string       `json:"lastCommitDate"`
	AuthorName     string       `json:"authorName"`
	AuthorEmail    string       `json:"authorEmail"`
	Author         IdentityInfo `json:"author"`
	// Deletable is false for the current branch, the default branch and a
	// branch checked out in a worktree.
	Deletable bool `json:"deletable"`
}

type BranchReviewInfo struct {
	Base string                `json:"base"`
	Rows []BranchReviewRowInfo `json:"rows"`
}

func (s *BranchService) ReviewBranches(repoPath string) (BranchReviewInfo, error) {
	review, err := git.ReviewBranches(context.Background(), repoPath)
	if err != nil {
		return BranchReviewInfo{}, err
	}
	info := BranchReviewInfo{Base: review.Base, Rows: []BranchReviewRowInfo{}}
	merged, open := mergedOnHost(repoPath), openChangesByBranch(repoPath)
	cfgIdentities := identitiesOf(context.Background(), repoPath, mapSlice(review.Rows, func(row git.BranchReviewRow) IdentityRef {
		return IdentityRef{Name: row.AuthorName, Email: row.AuthorEmail}
	}))
	now := time.Now()
	for i, row := range review.Rows {
		last, err := time.Parse(time.RFC3339, row.LastCommitDate)
		mergedChange := ""
		// Commits added since it merged aren't merged, so they aren't called so.
		if change, ok := merged[row.Upstream]; ok && row.Tip == change.HeadSHA {
			mergedChange = change.Prefix + strconv.Itoa(change.Number)
		}
		info.Rows = append(info.Rows, BranchReviewRowInfo{
			Name:           row.Name,
			Current:        row.Current,
			Upstream:       row.Upstream,
			Ahead:          row.Ahead,
			Behind:         row.Behind,
			AheadBase:      row.AheadBase,
			BehindBase:     row.BehindBase,
			Merged:         row.Name != review.Default && (row.Merged || mergedChange != ""),
			MergedChange:   mergedChange,
			OpenChange:     open[row.Name],
			Stale:          err == nil && !row.Current && now.Sub(last) > staleAfter,
			Unpushed:       row.Upstream == "" || row.Ahead > 0,
			LastCommitDate: row.LastCommitDate,
			AuthorName:     row.AuthorName,
			AuthorEmail:    row.AuthorEmail,
			Author:         cfgIdentities[i],
			Deletable:      !row.Current && row.Name != review.Default && row.WorktreePath == "",
		})
	}
	return info, nil
}

// hostMergedChange is what the cache knows of a merged change, by its
// source branch's remote-tracking name.
type hostMergedChange struct {
	Number  int
	Prefix  string
	HeadSHA string
}
