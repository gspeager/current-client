package app

import (
	"context"

	"github.com/gspeager/current-client/core/conflict"
	"github.com/gspeager/current-client/core/git"
)

type ConflictService struct{}

type ConflictStateInfo struct {
	Operation       string   `json:"operation"` // "", "merge", "cherry-pick", "revert", "rebase", or "am"
	ConflictedPaths []string `json:"conflictedPaths"`
	// Ours and Theirs are the branch names the resolve actions use; Ours is the
	// checked-out side.
	Ours   string `json:"ours"`
	Theirs string `json:"theirs"`
	// Message is what git prepared for the commit that finishes the operation.
	Message string `json:"message"`
}

func (s *ConflictService) GetConflictState(repoPath string) (ConflictStateInfo, error) {
	ctx := context.Background()
	state, err := git.DetectConflictState(ctx, repoPath)
	if err != nil {
		return ConflictStateInfo{}, err
	}
	info := ConflictStateInfo{Operation: string(state.Operation), ConflictedPaths: state.ConflictedPaths, Message: state.Message}
	if state.Operation != git.ConflictNone {
		if sides, err := git.ConflictSides(ctx, repoPath); err == nil {
			info.Ours, info.Theirs = sides.Ours, sides.Theirs
		}
	}
	return info, nil
}

func (s *ConflictService) ContinueWith(repoPath, message string) error {
	return onConflictOperation(repoPath, func(ctx context.Context, repoPath string, op git.ConflictOperation) error {
		return git.ContinueWithMessage(ctx, repoPath, op, message)
	})
}

func (s *ConflictService) Continue(repoPath string) error {
	return onConflictOperation(repoPath, git.ContinueConflictOperation)
}

func (s *ConflictService) Abort(repoPath string) error {
	return onConflictOperation(repoPath, git.AbortConflictOperation)
}

func onConflictOperation(repoPath string, finish func(context.Context, string, git.ConflictOperation) error) error {
	ctx := context.Background()
	state, err := git.DetectConflictState(ctx, repoPath)
	if err != nil {
		return err
	}
	return finish(ctx, repoPath, state.Operation)
}

type ConflictSidesInfo struct {
	Ours   string `json:"ours"`
	Theirs string `json:"theirs"`
}

func (s *ConflictService) GetConflictSides(repoPath string) (ConflictSidesInfo, error) {
	sides, err := git.ConflictSides(context.Background(), repoPath)
	return ConflictSidesInfo(sides), err
}

// KeepSide resolves a conflicted file with one side's whole version, "ours"
// or "theirs", and stages it.
func (s *ConflictService) KeepSide(repoPath, path, side string) error {
	return git.KeepConflictSide(context.Background(), repoPath, path, git.ConflictSide(side))
}

// ConflictMarkerLine is the first conflict marker's line, or 0 when there is none.
func (s *ConflictService) ConflictMarkerLine(repoPath, path string) (int, error) {
	return git.ConflictMarkerLine(repoPath, path)
}

type ConflictPartInfo struct {
	Conflict bool     `json:"conflict"`
	Text     string   `json:"text"`
	Markers  []string `json:"markers"`
	Ours     string   `json:"ours"`
	Theirs   string   `json:"theirs"`
	Base     string   `json:"base"`
	HasBase  bool     `json:"hasBase"`
}

type ConflictFileInfo struct {
	Version string             `json:"version"`
	Parts   []ConflictPartInfo `json:"parts"`
	Whole   bool               `json:"whole"`
}

// ConflictChoiceInfo is what a part becomes: "ours", "theirs", "ours-theirs",
// "theirs-ours", or "text".
type ConflictChoiceInfo struct {
	Part int    `json:"part"`
	Take string `json:"take"`
	Text string `json:"text"`
}

func (s *ConflictService) GetConflictFile(repoPath, path string) (ConflictFileInfo, error) {
	file, err := conflict.Read(context.Background(), repoPath, path)
	if err != nil {
		return ConflictFileInfo{}, err
	}
	return ConflictFileInfo{
		Version: file.Version,
		Parts: mapSlice(file.Parts, func(p conflict.Part) ConflictPartInfo {
			p.Markers = append([]string{}, p.Markers...)
			return ConflictPartInfo(p)
		}),
		Whole: file.Whole,
	}, nil
}

// SaveConflictFile writes the choices into the file, and stages nothing.
func (s *ConflictService) SaveConflictFile(repoPath, path, version string, choices []ConflictChoiceInfo) error {
	return conflict.Write(context.Background(), repoPath, path, version, mapSlice(choices, func(c ConflictChoiceInfo) conflict.Choice {
		return conflict.Choice{Part: c.Part, Take: conflict.Take(c.Take), Text: c.Text}
	}))
}
