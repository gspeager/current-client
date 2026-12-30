package app

import (
	"context"

	"github.com/gspeager/current-client/core/diff"
	"github.com/gspeager/current-client/core/fixup"
	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/risk"
)

type CommitService struct{}

type RiskFindingInfo struct {
	Rule    string `json:"rule"`
	Path    string `json:"path"`
	Line    int    `json:"line"`
	Message string `json:"message"`
	OldLine int    `json:"oldLine"`
}

type RiskReportInfo struct {
	Findings []RiskFindingInfo `json:"findings"`
	// LeftOut counts, by rule, the findings that aren't listed.
	LeftOut        map[string]int `json:"leftOut"`
	CommitsNotRead bool           `json:"commitsNotRead"`
}

func riskReportInfo(report risk.Report, err error) (RiskReportInfo, error) {
	return RiskReportInfo{
		Findings:       mapSlice(report.Findings, func(finding risk.Finding) RiskFindingInfo { return RiskFindingInfo(finding) }),
		LeftOut:        report.LeftOut,
		CommitsNotRead: report.CommitsNotRead,
	}, err
}

// GetRiskReport warns about what's staged. Nothing it finds blocks a commit.
func (s *CommitService) GetRiskReport(repoPath string) (RiskReportInfo, error) {
	return riskReportInfo(risk.CheckStaged(context.Background(), repoPath, configOrDefault().RiskRulesOff))
}

func (s *CommitService) Commit(repoPath, message string, amend, allowEmpty, sign bool) error {
	return git.Commit(context.Background(), repoPath, message, git.CommitOptions{Amend: amend, AllowEmpty: allowEmpty, Sign: sign})
}

func (s *CommitService) GetLastCommitMessage(repoPath string) (string, error) {
	return git.LastCommitMessage(context.Background(), repoPath)
}

// GetSquashedSubjects lists the commits a pending squash merge staged, newest
// first, or nothing when no squash is pending.
func (s *CommitService) GetSquashedSubjects(repoPath string) ([]string, error) {
	return git.SquashedSubjects(context.Background(), repoPath)
}

func (s *CommitService) GetGPGSignDefault(repoPath string) bool {
	return git.GPGSignDefault(context.Background(), repoPath)
}

func (s *CommitService) UndoLastCommit(repoPath string) error {
	return git.UndoLastCommit(context.Background(), repoPath)
}

func (s *CommitService) IsLastCommitPushed(repoPath string) (bool, error) {
	return git.IsLastCommitPushed(context.Background(), repoPath)
}

func (s *CommitService) CherryPick(repoPath, sha string) error {
	return git.CherryPick(context.Background(), repoPath, sha)
}

func (s *CommitService) Revert(repoPath, sha string) error {
	return git.Revert(context.Background(), repoPath, sha)
}

// CherryPickAll takes the commits oldest first, and RevertAll newest first.
func (s *CommitService) CherryPickAll(repoPath string, shas []string) error {
	return git.CherryPickAll(context.Background(), repoPath, shas)
}

func (s *CommitService) RevertAll(repoPath string, shas []string) error {
	return git.RevertAll(context.Background(), repoPath, shas)
}

func (s *CommitService) FixupInto(repoPath, sha string) error {
	return git.FixupInto(context.Background(), repoPath, sha)
}

type FixupTargetInfo struct {
	Path string `json:"path"`
	ID   string `json:"id"`
	// Raw is the hunk as its diff has it.
	Raw     string `json:"raw"`
	Line    int    `json:"line"`
	Added   int    `json:"added"`
	Removed int    `json:"removed"`
	SHA     string `json:"sha"`
	Subject string `json:"subject"`
}

type FixupPickInfo struct {
	Path string `json:"path"`
	ID   string `json:"id"`
	SHA  string `json:"sha"`
}

// GetFixupTargets is the hunks in the files that change lines of just one of the
// branch's own unpushed commits, with that commit.
func (s *CommitService) GetFixupTargets(ctx context.Context, repoPath string, paths []string, staged bool) ([]FixupTargetInfo, error) {
	branch, err := fixup.Read(ctx, repoPath)
	if err != nil {
		return nil, err
	}
	targets, err := branch.Targets(ctx, paths, staged)
	return mapSlice(targets, func(target fixup.Target) FixupTargetInfo {
		info := FixupTargetInfo{
			Path: target.Path, ID: target.ID, Raw: target.Hunk.Raw, SHA: target.SHA, Subject: target.Subject,
		}
		for _, line := range target.Hunk.Lines {
			switch line.Kind {
			case diff.LineAdded:
				info.Added++
			case diff.LineRemoved:
				info.Removed++
			default:
				continue
			}
			if info.Line == 0 {
				info.Line = max(line.NewLine, line.OldLine)
			}
		}
		return info
	}), err
}

// FixupHunks commits the hunks as fixups of their commits and leaves everything
// else, staged or not, as it is.
func (s *CommitService) FixupHunks(repoPath string, staged bool, picks []FixupPickInfo) error {
	return fixup.Commit(context.Background(), repoPath, staged,
		mapSlice(picks, func(pick FixupPickInfo) fixup.Pick { return fixup.Pick(pick) }))
}

// Reset's mode is "soft", "mixed", or "hard".
func (s *CommitService) Reset(repoPath, ref, mode string) error {
	if mode == "hard" {
		snapshotBefore(repoPath, "reset")
	}
	return git.Reset(context.Background(), repoPath, ref, git.ResetMode(mode))
}

type AuthorInfo struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

func (s *CommitService) ListRecentAuthors(repoPath string) ([]AuthorInfo, error) {
	authors, err := git.RecentAuthors(context.Background(), repoPath)
	if err != nil {
		return nil, err
	}
	return mapSlice(authors, func(a git.Author) AuthorInfo { return AuthorInfo(a) }), nil
}
