package app

import (
	"context"
	"slices"
	"sync"

	"github.com/gspeager/current-client/core/conflict"
	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
)

type ConflictService struct {
	// By repository path.
	accepted sync.Map
}

// acceptedProposals is what was accepted in a repository, the latest last, for UndoAccepted.
type acceptedProposals struct {
	sync.Mutex
	all    []acceptedOnce
	lastID int
}

type acceptedOnce struct {
	*conflict.Accepted
	id int
}

// Each holds the files as they were.
const mostAccepted = 20

func (s *ConflictService) acceptedIn(repoPath string) *acceptedProposals {
	found, _ := s.accepted.LoadOrStore(repoPath, &acceptedProposals{})
	return found.(*acceptedProposals)
}

// latest is the last one with anything to undo, or -1. It drops those that are over.
func (a *acceptedProposals) latest(ctx context.Context) (at, conflicts int, paths []string, err error) {
	for at := len(a.all) - 1; at >= 0; at-- {
		over, err := a.all[at].Over(ctx)
		if err != nil {
			return -1, 0, nil, err
		}
		if over {
			a.all = slices.Delete(a.all, at, at+1)
			continue
		}
		conflicts, paths, err := a.all[at].Undoable(ctx)
		if err != nil || conflicts > 0 {
			return at, conflicts, paths, err
		}
	}
	return -1, 0, nil, nil
}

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
	// Line is where the text, or ours in a conflict, starts in the file on disk.
	Line       int `json:"line"`
	TheirsLine int `json:"theirsLine"`
	// Proposal is how a fixed rule would settle it, or null.
	Proposal *ConflictProposalInfo `json:"proposal"`
}

type ConflictProposalInfo struct {
	Take   string `json:"take"`
	Reason string `json:"reason"`
	// Sure is false where the result still has to be looked at.
	Sure bool `json:"sure"`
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
		Parts:   mapSlice(file.Parts, conflictPart),
		Whole:   file.Whole,
	}, nil
}

func conflictPart(p conflict.Part) ConflictPartInfo {
	info := ConflictPartInfo{Conflict: p.Conflict, Text: p.Text, Markers: append([]string{}, p.Markers...), Ours: p.Ours, Theirs: p.Theirs, Base: p.Base, HasBase: p.HasBase, Line: p.Line, TheirsLine: p.TheirsLine}
	if p.Proposal != nil {
		info.Proposal = &ConflictProposalInfo{Take: string(p.Proposal.Take), Reason: p.Proposal.Reason, Sure: p.Proposal.Sure}
	}
	return info
}

type ConflictProposalsInfo struct {
	// Conflicts is how many the files have, proposed or not.
	Conflicts int                `json:"conflicts"`
	Files     []ProposedFileInfo `json:"files"`
	// Undoable is how many accepted conflicts UndoAccepted would bring back, and
	// UndoablePaths the files they're in.
	Undoable      int      `json:"undoable"`
	UndoablePaths []string `json:"undoablePaths"`
	// UndoID is what UndoAccepted takes to bring back those and no others.
	UndoID int `json:"undoId"`
}

type ProposedFileInfo struct {
	Path      string                 `json:"path"`
	Version   string                 `json:"version"`
	Conflicts int                    `json:"conflicts"`
	Proposals []ProposedConflictInfo `json:"proposals"`
}

type ProposedConflictInfo struct {
	Part int `json:"part"`
	// Number is the conflict's place among the file's, from 1.
	Number int    `json:"number"`
	Reason string `json:"reason"`
	Ours   string `json:"ours"`
	Theirs string `json:"theirs"`
}

// GetProposals is the conflicts in the files that need no decision.
func (s *ConflictService) GetProposals(ctx context.Context, repoPath string, paths []string) (ConflictProposalsInfo, error) {
	read, edited := make([]ProposedFileInfo, len(paths)), make([]bool, len(paths))
	inParallel(len(paths), func(i int) {
		// A file that can't be read here has nothing to propose, and says why when opened.
		if file, err := conflict.Read(ctx, repoPath, paths[i]); err == nil {
			read[i] = proposedFile(paths[i], file)
			edited[i] = slices.ContainsFunc(file.Parts, func(p conflict.Part) bool { return len(p.Markers) > 0 })
		}
	})
	info := ConflictProposalsInfo{Files: []ProposedFileInfo{}}
	for i, file := range read {
		info.Conflicts += file.Conflicts
		// One changed by hand between its markers still needs a decision.
		if edited[i] {
			info.Conflicts++
		}
		if len(file.Proposals) > 0 {
			info.Files = append(info.Files, file)
		}
	}
	accepted := s.acceptedIn(repoPath)
	accepted.Lock()
	defer accepted.Unlock()
	at, undoable, in, err := accepted.latest(ctx)
	if err != nil {
		return ConflictProposalsInfo{}, err
	}
	info.Undoable, info.UndoablePaths = undoable, append([]string{}, in...)
	if at >= 0 {
		info.UndoID = accepted.all[at].id
	}
	return info, ctx.Err()
}

func proposedFile(path string, file conflict.File) ProposedFileInfo {
	info := ProposedFileInfo{Path: path, Version: file.Version}
	if file.Whole {
		info.Conflicts = 1
	}
	for i, p := range file.Parts {
		if !p.Conflict {
			continue
		}
		info.Conflicts++
		if p.Proposal != nil && p.Proposal.Sure {
			info.Proposals = append(info.Proposals, ProposedConflictInfo{
				Part: i, Number: info.Conflicts, Reason: p.Proposal.Reason, Ours: p.Ours, Theirs: p.Theirs,
			})
		}
	}
	return info
}

type AcceptedFileInfo struct {
	Path    string `json:"path"`
	Version string `json:"version"`
	Parts   []int  `json:"parts"`
}

// AcceptProposals settles the conflicts listed, and stages a file that has none left.
func (s *ConflictService) AcceptProposals(repoPath string, files []AcceptedFileInfo) error {
	snapshotBefore(repoPath, "settle conflicts")
	before := s.acceptedIn(repoPath)
	before.Lock()
	defer before.Unlock()
	accepted, err := conflict.Accept(context.Background(), repoPath, mapSlice(files, func(f AcceptedFileInfo) conflict.Acceptance {
		return conflict.Acceptance(f)
	}))
	if accepted != nil {
		before.lastID++
		before.all = append(before.all[max(0, len(before.all)+1-mostAccepted):], acceptedOnce{accepted, before.lastID})
	}
	return err
}

// UndoAccepted brings back the conflicts that AcceptProposals settled last. It returns
// the files it left alone because they changed since.
func (s *ConflictService) UndoAccepted(repoPath string, id int) ([]string, error) {
	ctx := context.Background()
	accepted := s.acceptedIn(repoPath)
	accepted.Lock()
	defer accepted.Unlock()
	at, _, _, err := accepted.latest(ctx)
	if err != nil {
		return nil, err
	}
	if at < 0 || accepted.all[at].id != id {
		return nil, &gitexec.AppError{Message: "Nothing was undone, because the conflicts changed since they were read."}
	}
	snapshotBefore(repoPath, "undo settled conflicts")
	left, err := accepted.all[at].Undo(ctx)
	if err == nil {
		accepted.all = slices.Delete(accepted.all, at, at+1)
	}
	return left, err
}

// SaveConflictFile writes the choices into the file, and stages nothing.
func (s *ConflictService) SaveConflictFile(repoPath, path, version string, choices []ConflictChoiceInfo) error {
	return conflict.Write(context.Background(), repoPath, path, version, mapSlice(choices, func(c ConflictChoiceInfo) conflict.Choice {
		return conflict.Choice{Part: c.Part, Take: conflict.Take(c.Take), Text: c.Text}
	}))
}
