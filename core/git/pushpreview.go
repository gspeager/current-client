package git

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
)

type PushKind string

const (
	PushPlain       PushKind = "push"
	PushSetUpstream PushKind = "set-upstream"
	PushForce       PushKind = "force"
	PushAllTags     PushKind = "tags"
)

// PushPreview is what a push would send, read from local refs as of the last
// fetch; nothing is contacted. Commits and Files stop at PushListCap.
type PushPreview struct {
	Remote       string       `json:"remote"`
	Address      string       `json:"address"`
	Branch       string       `json:"branch"`
	RemoteBranch string       `json:"remoteBranch"`
	NewBranch    bool         `json:"newBranch"`
	Force        bool         `json:"force"`
	Commits      []PushCommit `json:"commits"`
	CommitCount  int          `json:"commitCount"`
	Files        []string     `json:"files"`
	FileCount    int          `json:"fileCount"`
	Largest      []PushObject `json:"largest"`
	Tags         []string     `json:"tags"`
	// Callouts are what deserves a second look before pushing, as sentences.
	Callouts []string `json:"callouts"`
}

type PushCommit struct {
	SHA            string `json:"sha"`
	Subject        string `json:"subject"`
	AuthorName     string `json:"authorName"`
	AuthorEmail    string `json:"authorEmail"`
	CommitterEmail string `json:"committerEmail"`
}

type PushObject struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
}

const (
	PushListCap = 200
	largestKept = 5
	// LargeObject is where many hosts start to warn; GitHub refuses 100 MB.
	LargeObject = 50 << 20
)

// PreviewPush reads what a push of the current branch would send: kind
// PushPlain to its push destination (as plain `git push` would), PushSetUpstream
// to remote/branch, PushForce to its upstream, or PushAllTags every tag to remote.
// `git push --dry-run` isn't used, since it contacts the remote.
func PreviewPush(ctx context.Context, repoPath string, kind PushKind, remote, branch string) (PushPreview, error) {
	p := PushPreview{Remote: remote, Tags: []string{}, Callouts: []string{}}
	tip := "HEAD"
	if kind != PushAllTags {
		head, err := gitexec.RunIn(ctx, repoPath, "symbolic-ref", "-q", "HEAD")
		if err != nil {
			return PushPreview{}, &gitexec.AppError{Message: "Check out a branch to push it."}
		}
		tip = strings.TrimSpace(head.Stdout)
		p.Branch = strings.TrimPrefix(tip, "refs/heads/")
		remoteRef := "refs/heads/" + branch
		switch kind {
		case PushPlain:
			// %(push:remoteref) is empty under push.default=simple; the
			// remote-tracking ref of the push destination isn't.
			out, err := gitexec.RunIn(ctx, repoPath, "for-each-ref", "--format=%(push:remotename)%09%(push)", tip)
			if err != nil {
				return PushPreview{}, err
			}
			var tracking string
			p.Remote, tracking, _ = strings.Cut(strings.TrimSpace(out.Stdout), "\t")
			remoteRef = "refs/heads/" + strings.TrimPrefix(tracking, "refs/remotes/"+p.Remote+"/")
			if p.Remote == "" || p.Remote == "." || tracking == "" {
				return PushPreview{}, &gitexec.AppError{Message: "This branch has no upstream configured."}
			}
		case PushForce:
			out, err := gitexec.RunIn(ctx, repoPath, "for-each-ref", "--format=%(upstream:remotename)%09%(upstream:remoteref)", tip)
			if err != nil {
				return PushPreview{}, err
			}
			p.Remote, remoteRef, _ = strings.Cut(strings.TrimSpace(out.Stdout), "\t")
			if p.Remote == "" || p.Remote == "." || remoteRef == "" {
				return PushPreview{}, &gitexec.AppError{Message: "No upstream configured to force-push to."}
			}
		}
		p.RemoteBranch = strings.TrimPrefix(remoteRef, "refs/heads/")
	}
	if url, err := gitexec.RunIn(ctx, repoPath, "remote", "get-url", "--push", p.Remote); err == nil {
		p.Address = gitexec.RedactSecrets(strings.TrimSpace(url.Stdout))
	}

	rangeArgs := []string{tip, "--not", "--remotes"}
	if kind == PushAllTags {
		rangeArgs = []string{"--tags", "--not", "--remotes"}
		tags, err := gitexec.RunIn(ctx, repoPath, "for-each-ref", "--format=%(refname:short)", "refs/tags")
		if err != nil {
			return PushPreview{}, err
		}
		p.Tags = strings.Fields(tags.Stdout)
	} else if base, err := ResolveCommit(ctx, repoPath, "refs/remotes/"+p.Remote+"/"+p.RemoteBranch); err == nil {
		rangeArgs = []string{tip, "^" + base}
		p.Force = kind == PushForce
		if !p.Force && !isAncestor(ctx, repoPath, base, tip) {
			p.Callouts = append(p.Callouts, "The remote branch has commits this one doesn't, as of the last fetch, so the push will be refused. Pull first, or force-push.")
		}
	} else {
		p.NewBranch = true
	}

	shas, err := gitexec.RunIn(ctx, repoPath, append([]string{"rev-list"}, rangeArgs...)...)
	if err != nil {
		return PushPreview{}, err
	}
	sent := strings.Fields(shas.Stdout)
	p.CommitCount = len(sent)
	if p.Commits, err = pushCommits(ctx, repoPath, rangeArgs); err != nil {
		return PushPreview{}, err
	}
	if p.Files, p.FileCount, err = pushFiles(ctx, repoPath, rangeArgs); err != nil {
		return PushPreview{}, err
	}
	if p.Largest, err = largestObjects(ctx, repoPath, rangeArgs); err != nil {
		return PushPreview{}, err
	}
	if kind != PushAllTags && configTrue(configValue(ctx, repoPath, "--bool", "push.followTags")) {
		p.Tags = followedTags(ctx, repoPath, sent)
	}
	p.Callouts = append(p.Callouts, emailCallouts(ctx, repoPath, rangeArgs)...)
	for _, o := range p.Largest {
		if o.Size >= LargeObject {
			p.Callouts = append(p.Callouts, fmt.Sprintf("%s is %d MB. Many hosts refuse or warn on files this large; Git LFS is meant for them.", o.Path, o.Size>>20))
		}
	}
	return p, nil
}

func pushCommits(ctx context.Context, repoPath string, rangeArgs []string) ([]PushCommit, error) {
	args := append([]string{"log", "-z", "--format=%H%x1f%s%x1f%an%x1f%ae%x1f%ce", "-n", strconv.Itoa(PushListCap)}, rangeArgs...)
	out, err := gitexec.RunIn(ctx, repoPath, args...)
	if err != nil {
		return nil, err
	}
	commits := []PushCommit{}
	for _, record := range strings.Split(out.Stdout, "\x00") {
		if f := strings.Split(record, "\x1f"); len(f) == 5 {
			commits = append(commits, PushCommit{SHA: f[0], Subject: f[1], AuthorName: f[2], AuthorEmail: f[3], CommitterEmail: f[4]})
		}
	}
	return commits, nil
}

// pushFiles is every file the commits touch, in the order first met.
func pushFiles(ctx context.Context, repoPath string, rangeArgs []string) ([]string, int, error) {
	out, err := gitexec.RunIn(ctx, repoPath, append([]string{"log", "-z", "--format=", "--name-only", "--no-renames"}, rangeArgs...)...)
	if err != nil {
		return nil, 0, err
	}
	seen := map[string]bool{}
	files := []string{}
	for _, name := range strings.Split(out.Stdout, "\x00") {
		name = strings.TrimLeft(name, "\n")
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		if len(files) < PushListCap {
			files = append(files, name)
		}
	}
	return files, len(seen), nil
}

// largestObjects is the biggest files the push adds, by their size in Git.
func largestObjects(ctx context.Context, repoPath string, rangeArgs []string) ([]PushObject, error) {
	out, err := gitexec.RunIn(ctx, repoPath, append([]string{"rev-list", "--objects"}, rangeArgs...)...)
	if err != nil {
		return nil, err
	}
	pathOf := map[string]string{}
	var shas strings.Builder
	for _, line := range strings.Split(out.Stdout, "\n") {
		sha, path, _ := strings.Cut(line, " ")
		if sha != "" {
			pathOf[sha] = path
			shas.WriteString(sha + "\n")
		}
	}
	sizes, err := gitexec.RunChecked(ctx, gitexec.Command{
		Dir:   repoPath,
		Args:  []string{"cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"},
		Stdin: strings.NewReader(shas.String()),
	})
	if err != nil {
		return nil, err
	}
	objects := []PushObject{}
	for _, line := range strings.Split(sizes.Stdout, "\n") {
		f := strings.Fields(line)
		if len(f) != 3 || f[1] != "blob" {
			continue
		}
		size, _ := strconv.ParseInt(f[2], 10, 64)
		objects = append(objects, PushObject{Path: pathOf[f[0]], Size: size})
	}
	slices.SortStableFunc(objects, func(a, b PushObject) int { return cmp.Compare(b.Size, a.Size) })
	return objects[:min(largestKept, len(objects))], nil
}

// followedTags is what push.followTags sends along: annotated tags on a commit
// the push sends.
func followedTags(ctx context.Context, repoPath string, sent []string) []string {
	inPush := make(map[string]bool, len(sent))
	for _, sha := range sent {
		inPush[sha] = true
	}
	tags := []string{}
	out, err := gitexec.RunIn(ctx, repoPath, "for-each-ref", "--format=%(objecttype) %(*objectname) %(refname:short)", "refs/tags")
	if err != nil {
		return tags
	}
	for _, line := range strings.Split(out.Stdout, "\n") {
		if f := strings.Fields(line); len(f) == 3 && f[0] == "tag" && inPush[f[1]] {
			tags = append(tags, f[2])
		}
	}
	return tags
}

// emailCallouts names the addresses the push publishes besides Git's
// user.email, from every commit it sends.
func emailCallouts(ctx context.Context, repoPath string, rangeArgs []string) []string {
	own := configValue(ctx, repoPath, "user.email")
	if own == "" {
		return nil
	}
	out, err := gitexec.RunIn(ctx, repoPath, append([]string{"log", "--format=%ae%n%ce"}, rangeArgs...)...)
	if err != nil {
		return nil
	}
	var others []string
	for _, email := range strings.Fields(out.Stdout) {
		if !strings.EqualFold(email, own) && !slices.Contains(others, email) {
			others = append(others, email)
		}
	}
	if len(others) == 0 {
		return nil
	}
	return []string{fmt.Sprintf("Commits carry an email other than Git's user.email (%s): %s.", own, strings.Join(others, ", "))}
}
