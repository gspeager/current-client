package git

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gspeager/current-client/core/gitexec"
)

type HistoryEntry struct {
	SHA         string
	ParentSHAs  []string
	AuthorName  string
	AuthorEmail string
	Date        time.Time
	Subject     string
	Body        string
	// Signature is left empty by History, SearchHistory and FileHistory:
	// checking it starts gpg or ssh-keygen for every signed commit, seconds a
	// page on Windows. Use CommitSignature for one commit.
	Signature SignatureStatus
	Trailers  []Trailer
}

// SignatureStatus collapses git's %G? codes: anything short of a good,
// trusted signature counts as unverified.
type SignatureStatus string

const (
	SignatureNone       SignatureStatus = "none"
	SignatureVerified   SignatureStatus = "verified"
	SignatureUnverified SignatureStatus = "unverified"
)

func parseSignatureStatus(code string) SignatureStatus {
	switch code {
	case "N", "":
		return SignatureNone
	case "G":
		return SignatureVerified
	default:
		return SignatureUnverified
	}
}

// CommitSignature checks one commit's signature, which runs gpg or ssh-keygen
// when the commit is signed.
func CommitSignature(ctx context.Context, repoPath, sha string) (SignatureStatus, error) {
	result, err := gitexec.RunIn(ctx, repoPath, "show", "-s", "--format=%G?", sha, "--")
	if err != nil {
		return SignatureNone, err
	}
	return parseSignatureStatus(strings.TrimSpace(result.Stdout)), nil
}

// %aN/%aE apply .mailmap, matching shortlog and blame. No %G?: see
// HistoryEntry.Signature.
const historyFormat = "%H\x1f%P\x1f%aN\x1f%aE\x1f%at\x1f%s\x1f%b"

type HistoryFilter struct {
	// "" for HEAD, "--all" for every ref, or a branch name.
	Ref    string
	Since  string
	Until  string
	Author string
	// "" for every commit, a Conventional Commits type, or BreakingType for
	// breaking changes of any type.
	Type string
	// FirstParent follows only each merge's first parent, so a side branch's
	// commits are left out.
	FirstParent bool
}

const BreakingType = "!"

func History(ctx context.Context, repoPath string, limit, skip int, filter HistoryFilter) ([]HistoryEntry, error) {
	if filter.Type != "" {
		return typedHistory(ctx, repoPath, limit, skip, filter)
	}
	args := append(pageArgs(limit, skip), filterArgs(filter)...)
	return logHistory(ctx, repoPath, args...)
}

var abbreviatedHash = regexp.MustCompile(`^[0-9a-fA-F]{4,40}$`)

// SearchHistory is limited to HEAD's ancestry so every match has a
// well-defined CommitPosition.
func SearchHistory(ctx context.Context, repoPath, query string, limit int) ([]HistoryEntry, error) {
	matches, err := logHistory(ctx, repoPath, append([]string{"-i", "--grep=" + query}, pageArgs(limit, 0)...)...)
	if err != nil {
		return nil, err
	}
	if byAuthor, err := logHistory(ctx, repoPath, append([]string{"-i", "--author=" + query}, pageArgs(limit, 0)...)...); err == nil {
		matches = mergeEntries(matches, byAuthor, limit)
	}
	if abbreviatedHash.MatchString(query) {
		if byHash, err := logHistory(ctx, repoPath, append(pageArgs(1, 0), query, "--")...); err == nil {
			matches = mergeEntries(byHash, matches, limit)
		}
	}
	return matches, nil
}

// mergeEntries keeps first's order, then adds what second has that first doesn't.
func mergeEntries(first, second []HistoryEntry, limit int) []HistoryEntry {
	seen := make(map[string]bool, len(first))
	for _, entry := range first {
		seen[entry.SHA] = true
	}
	for _, entry := range second {
		if !seen[entry.SHA] {
			first = append(first, entry)
		}
	}
	if limit > 0 && len(first) > limit {
		return first[:limit]
	}
	return first
}

// CommitPosition returns how many commits on HEAD's ancestry are newer than sha.
func CommitPosition(ctx context.Context, repoPath, sha string) (int, error) {
	return CountCommits(ctx, repoPath, sha+"..HEAD")
}

// CountCommits takes rev-list arguments, such as "a..b" or "b", "^a", "^c".
func CountCommits(ctx context.Context, repoPath string, revs ...string) (int, error) {
	result, err := gitexec.RunIn(ctx, repoPath, append([]string{"rev-list", "--count"}, revs...)...)
	if err != nil {
		return 0, err
	}
	n, err := strconv.Atoi(strings.TrimSpace(result.Stdout))
	if err != nil {
		return 0, fmt.Errorf("malformed rev-list count %q: %w", result.Stdout, err)
	}
	return n, nil
}

func FileHistory(ctx context.Context, repoPath, path string, limit, skip int) ([]HistoryEntry, error) {
	return logHistory(ctx, repoPath, append(append([]string{"--follow"}, pageArgs(limit, skip)...), "--", ":(literal)"+path)...)
}

// An empty repository has no history rather than an error.
func logHistory(ctx context.Context, repoPath string, args ...string) ([]HistoryEntry, error) {
	result, err := gitexec.RunIn(ctx, repoPath, append([]string{"log", "-z", "--pretty=format:" + historyFormat}, args...)...)
	if err != nil {
		if hasNoCommits(ctx, repoPath) {
			return nil, nil
		}
		return nil, err
	}
	return parseHistory(result.Stdout)
}

func pageArgs(limit, skip int) []string {
	var args []string
	if limit > 0 {
		args = append(args, "-n", strconv.Itoa(limit))
	}
	if skip > 0 {
		args = append(args, "--skip", strconv.Itoa(skip))
	}
	return args
}

// splitRecords reads -z log output whose format separates n fields with \x1f.
func splitRecords(output string, n int, what string) ([][]string, error) {
	var records [][]string
	for _, record := range strings.Split(output, "\x00") {
		if record == "" {
			continue
		}
		fields := strings.Split(record, "\x1f")
		if len(fields) != n {
			return nil, fmt.Errorf("malformed %s entry: got %d fields, want %d", what, len(fields), n)
		}
		records = append(records, fields)
	}
	return records, nil
}

func parseHistory(output string) ([]HistoryEntry, error) {
	records, err := splitRecords(output, 7, "commit")
	if err != nil {
		return nil, err
	}
	var entries []HistoryEntry
	for _, fields := range records {
		var parents []string
		if fields[1] != "" {
			parents = strings.Split(fields[1], " ")
		}
		ts, err := strconv.ParseInt(fields[4], 10, 64)
		if err != nil {
			return nil, fmt.Errorf("malformed commit timestamp %q: %w", fields[4], err)
		}
		entries = append(entries, HistoryEntry{
			SHA:         fields[0],
			ParentSHAs:  parents,
			AuthorName:  fields[2],
			AuthorEmail: fields[3],
			Date:        time.Unix(ts, 0),
			Subject:     fields[5],
			Body:        strings.TrimRight(fields[6], "\n"),
			Trailers:    ParseTrailers(fields[6]),
		})
	}
	return entries, nil
}

func filterArgs(filter HistoryFilter) []string {
	var args []string
	if filter.Since != "" {
		args = append(args, "--since="+filter.Since)
	}
	if filter.Until != "" {
		args = append(args, "--until="+filter.Until)
	}
	if filter.Author != "" {
		// --use-mailmap so the canonical name also finds an alias's commits.
		args = append(args, "--use-mailmap", "--author="+filter.Author)
	}
	if filter.FirstParent {
		args = append(args, "--first-parent")
	}
	if filter.Ref == "--all" {
		args = append(args, allRefs...)
	} else if filter.Ref != "" {
		args = append(args, filter.Ref)
	}
	return args
}

// typedHistory pages in Go rather than with git's -n/--skip: --grep matches
// any message line, so a body line like "fix: …" has to be re-checked by the
// parser, and dropping it after git paged would leave pages short.
func typedHistory(ctx context.Context, repoPath string, limit, skip int, filter HistoryFilter) ([]HistoryEntry, error) {
	args := []string{"log", "-z", "-E", "-i", "--format=%H\x1f%s\x1f%b", "--grep=" + typeGrep(filter.Type)}
	result, err := gitexec.RunIn(ctx, repoPath, append(args, filterArgs(filter)...)...)
	if err != nil {
		if hasNoCommits(ctx, repoPath) {
			return nil, nil
		}
		return nil, err
	}
	var shas []string
	for _, record := range strings.Split(result.Stdout, "\x00") {
		fields := strings.SplitN(record, "\x1f", 3)
		if len(fields) != 3 {
			continue
		}
		c := ParseConventional(fields[1], fields[2])
		if (filter.Type == BreakingType && c.Breaking) || (filter.Type != BreakingType && c.Type == strings.ToLower(filter.Type)) {
			shas = append(shas, fields[0])
		}
	}
	shas = shas[min(skip, len(shas)):]
	if limit > 0 {
		shas = shas[:min(limit, len(shas))]
	}
	if len(shas) == 0 {
		return nil, nil
	}
	return logHistory(ctx, repoPath, append([]string{"--no-walk=unsorted"}, shas...)...)
}

func typeGrep(commitType string) string {
	if commitType == BreakingType {
		return `^[a-z]+(\([^()]+\))?!: |^BREAKING[ -]CHANGE: `
	}
	return "^" + regexp.QuoteMeta(commitType) + `(\([^()]+\))?!?: `
}

// RangeHistory lists the commits reachable from to but not from from, merges
// included, newest first. An empty from means all of to's history; since,
// when set, is passed to --since.
func RangeHistory(ctx context.Context, repoPath, from, to, since string) ([]HistoryEntry, error) {
	rev, err := revRange(ctx, repoPath, from, to)
	if err != nil {
		return nil, err
	}
	var args []string
	if since != "" {
		args = append(args, "--since="+since)
	}
	return logHistory(ctx, repoPath, append(args, rev)...)
}

// revRange is "from..to" with both resolved to commits, or just to when from
// is empty.
func revRange(ctx context.Context, repoPath, from, to string) (string, error) {
	toSHA, err := ResolveCommit(ctx, repoPath, to)
	if err != nil {
		return "", err
	}
	if from == "" {
		return toSHA, nil
	}
	fromSHA, err := ResolveCommit(ctx, repoPath, from)
	if err != nil {
		return "", err
	}
	return fromSHA + ".." + toSHA, nil
}

// The ^{commit} suffix also keeps a ref that starts with "-" from reading as
// an option.
func ResolveCommit(ctx context.Context, repoPath, ref string) (string, error) {
	result, err := gitexec.RunIn(ctx, repoPath, "rev-parse", "--verify", "--quiet", ref+"^{commit}")
	if err != nil {
		return "", fmt.Errorf("%s is not a commit", ref)
	}
	return strings.TrimSpace(result.Stdout), nil
}
