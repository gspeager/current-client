package git

import (
	"cmp"
	"context"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/identity"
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
	Remote       string `json:"remote"`
	Address      string `json:"address"`
	Branch       string `json:"branch"`
	RemoteBranch string `json:"remoteBranch"`
	NewBranch    bool   `json:"newBranch"`
	// DefaultBranch is a push to the repository's default branch.
	DefaultBranch bool         `json:"defaultBranch"`
	Force         bool         `json:"force"`
	Commits       []PushCommit `json:"commits"`
	CommitCount   int          `json:"commitCount"`
	// The commits already on the remote that Commits and Dropped build on,
	// from each list that's whole, children first. A base commit's Parents
	// are its nearest ancestors among Base, not its Git parents.
	Base []PushCommit `json:"base"`
	// The commit the branch points at; empty for PushAllTags.
	Head      string       `json:"head"`
	Files     []string     `json:"files"`
	FileCount int          `json:"fileCount"`
	Largest   []PushObject `json:"largest"`
	Tags      []string     `json:"tags"`
	// FollowTags is push.followTags, so annotated tags go along.
	FollowTags bool `json:"followTags"`
	// Partial is past PushDetailCap commits, with no files or sizes read.
	Partial bool `json:"partial"`
	// PrePush are the pre-push hooks Git runs before sending anything.
	PrePush []PushHook `json:"prePush"`
	// Dropped are the remote branch's commits a force-push takes off it.
	Dropped      []PushDropped `json:"dropped"`
	DroppedCount int           `json:"droppedCount"`
	// RemoteTip is where the remote-tracking ref has the remote branch, which a
	// force-push takes as the lease; TrackedAt is when that ref last moved here.
	RemoteTip string     `json:"remoteTip"`
	TrackedAt *time.Time `json:"trackedAt"`
	// Callouts are what deserves a second look before pushing, as sentences.
	Callouts []string `json:"callouts"`
	// SendRange and DropRange are git log's arguments for what's sent and dropped.
	SendRange []string `json:"-"`
	DropRange []string `json:"-"`
}

type PushCommit struct {
	SHA         string   `json:"sha"`
	Parents     []string `json:"parents"`
	Subject     string   `json:"subject"`
	AuthorName  string   `json:"authorName"`
	AuthorEmail string   `json:"authorEmail"`
	// The author's email, or else the committer's, when it isn't the one
	// expected for the remote. Only set in Commits.
	OtherEmail string `json:"otherEmail"`
}

type PushDropped struct {
	Commit PushCommit `json:"commit"`
	// Replaced is a change the pushed branch has as another commit, as after a rebase.
	Replaced bool `json:"replaced"`
	// Others is a commit by someone other than Git's user.email.
	Others bool `json:"others"`
}

// PushHook is a pre-push hook: a file's Path, or a config hook's Command.
type PushHook struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	Command string `json:"command"`
	Manager string `json:"manager"`
}

type PushObject struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
}

const (
	PushListCap   = 200
	PushDetailCap = 2000
	largestKept   = 5
	namedEmails   = 3
	// LargeObject is where many hosts start to warn; GitHub refuses 100 MB.
	LargeObject = 50 << 20
)

// PreviewPush reads what a push of the current branch would send: kind
// PushPlain to its push destination (as plain `git push` would), PushSetUpstream
// to remote/branch, PushForce to its upstream, or PushAllTags every tag to remote.
// `git push --dry-run` isn't used, since it contacts the remote. The rule
// matching the remote's push address names the email to expect.
func PreviewPush(ctx context.Context, repoPath string, kind PushKind, remote, branch string, rules []identity.Rule) (PushPreview, error) {
	p := PushPreview{Remote: remote, Base: []PushCommit{}, Files: []string{}, Largest: []PushObject{}, Tags: []string{}, PrePush: []PushHook{}, Dropped: []PushDropped{}, Callouts: []string{}}
	tip := "HEAD"
	// Read once p.Remote is settled.
	pushes := sync.OnceValue(func() []string {
		out, err := gitexec.RunIn(ctx, repoPath, "remote", "get-url", "--push", "--all", p.Remote)
		if err != nil {
			return nil
		}
		return strings.Fields(out.Stdout)
	})
	rule := func() identity.Rule {
		rule, _ := identity.RuleFor(rules, pushes())
		return rule
	}
	if kind != PushAllTags {
		head, err := gitexec.RunIn(ctx, repoPath, "symbolic-ref", "-q", "HEAD")
		if err != nil {
			return PushPreview{}, &gitexec.AppError{Message: "Check out a branch to push it."}
		}
		tip = strings.TrimSpace(head.Stdout)
		p.Head, _ = ResolveCommit(ctx, repoPath, tip)
		p.Branch = strings.TrimPrefix(tip, "refs/heads/")
		remoteRef := "refs/heads/" + branch
		tracking := "refs/remotes/" + remote + "/" + branch
		switch kind {
		case PushPlain:
			// %(push:remoteref) is empty under push.default=simple; the
			// remote-tracking ref of the push destination isn't.
			out, err := gitexec.RunIn(ctx, repoPath, "for-each-ref", "--format=%(push:remotename)%09%(push)%09%(upstream:short)", tip)
			if err != nil {
				return PushPreview{}, err
			}
			fields := strings.Split(strings.TrimRight(out.Stdout, "\n"), "\t")
			if len(fields) < 3 {
				return PushPreview{}, &gitexec.AppError{Message: "This branch has no upstream configured."}
			}
			p.Remote, tracking = fields[0], fields[1]
			if p.Remote == "" || p.Remote == "." || tracking == "" {
				if fields[2] != "" {
					return PushPreview{}, &gitexec.AppError{Message: fmt.Sprintf(
						"Plain git push sends this branch nowhere under push.default=%s: its upstream, %s, has another name.",
						cmp.Or(configValue(ctx, repoPath, "push.default"), "simple"), fields[2])}
				}
				return PushPreview{}, &gitexec.AppError{Message: "This branch has no upstream configured."}
			}
			remoteRef = "refs/heads/" + strings.TrimPrefix(tracking, "refs/remotes/"+p.Remote+"/")
			if configValue(ctx, repoPath, "push.default") == "matching" {
				p.Callouts = append(p.Callouts, "push.default is matching, so Git also pushes every other branch whose name the remote has.")
			}
		case PushForce:
			out, err := gitexec.RunIn(ctx, repoPath, "for-each-ref", "--format=%(upstream:remotename)%09%(upstream:remoteref)%09%(upstream)", tip)
			if err != nil {
				return PushPreview{}, err
			}
			fields := strings.Split(strings.TrimRight(out.Stdout, "\n"), "\t")
			if len(fields) < 3 || fields[0] == "" || fields[0] == "." || fields[1] == "" {
				return PushPreview{}, &gitexec.AppError{Message: "No upstream configured to force-push to."}
			}
			p.Remote, remoteRef, tracking = fields[0], fields[1], fields[2]
		}
		p.RemoteBranch = strings.TrimPrefix(remoteRef, "refs/heads/")
		if name, err := DefaultBranch(ctx, repoPath); err == nil {
			p.DefaultBranch = name != "" && name == p.RemoteBranch
		}
		if base, err := ResolveCommit(ctx, repoPath, tracking); err == nil {
			p.RemoteTip, p.TrackedAt = base, trackedAt(ctx, repoPath, tracking)
			p.Force = kind == PushForce
			switch {
			case isAncestor(ctx, repoPath, base, tip):
			case p.Force:
				p.DropRange = []string{tip + ".." + tracking}
				if p.Dropped, p.DroppedCount, err = droppedCommits(ctx, repoPath, tracking, tip, rule().Email); err != nil {
					return PushPreview{}, err
				}
				switch lost := lostByOthers(p.Dropped); {
				case lost == 1:
					p.Callouts = append(p.Callouts, fmt.Sprintf("A commit by someone else leaves %s/%s with no matching commit in this branch.", p.Remote, p.RemoteBranch))
				case lost > 1:
					p.Callouts = append(p.Callouts, fmt.Sprintf("%d commits by others leave %s/%s with no matching commit in this branch.", lost, p.Remote, p.RemoteBranch))
				}
			default:
				p.Callouts = append(p.Callouts, "The remote branch has commits this one doesn't, as of the last fetch, so the push will be refused. Pull first, or force-push.")
			}
		} else {
			p.NewBranch = true
		}
	}
	if pushes := pushes(); pushes != nil {
		if len(pushes) > 0 {
			p.Address = gitexec.RedactSecrets(pushes[0])
		}
		p.Callouts = append(p.Callouts, addressCallouts(ctx, repoPath, p.Remote, pushes)...)
	}

	// What the destination's remote-tracking refs don't have: a merge of the
	// target sends only the merge, and a first push to another remote all of it.
	notThere := "--remotes=" + p.Remote
	rangeArgs := []string{tip, "--not", notThere}
	followTags := kind != PushAllTags && configTrue(configValue(ctx, repoPath, "--bool", "push.followTags"))
	if kind == PushAllTags {
		rangeArgs = []string{"--tags", "--not", notThere}
		tags, err := gitexec.RunIn(ctx, repoPath, "for-each-ref", "--format=%(refname:short)", "refs/tags")
		if err != nil {
			return PushPreview{}, err
		}
		p.Tags = strings.Fields(tags.Stdout)
	} else if followTags {
		p.FollowTags = true
		p.Tags = followedTags(ctx, repoPath, rangeArgs)
	}

	p.SendRange = rangeArgs
	p.Callouts = append(p.Callouts, keptCallouts(ctx, repoPath, p.Branch, rangeArgs)...)
	count, err := gitexec.RunIn(ctx, repoPath, append([]string{"rev-list", "--count"}, rangeArgs...)...)
	if err != nil {
		return PushPreview{}, err
	}
	p.CommitCount, _ = strconv.Atoi(strings.TrimSpace(count.Stdout))
	expected := cmp.Or(rule().Email, configValue(ctx, repoPath, "user.email"))
	if p.Commits, err = pushCommits(ctx, repoPath, rangeArgs, expected); err != nil {
		return PushPreview{}, err
	}
	// Only for the picture, so a failure leaves it out rather than the push.
	if base, err := baseCommits(ctx, repoPath, p.Commits, len(p.Commits) == p.CommitCount, p.Dropped, len(p.Dropped) == p.DroppedCount); err == nil {
		p.Base = base
	}
	p.Callouts = append(p.Callouts, emailCallouts(ctx, repoPath, rangeArgs, rule(), expected)...)
	if hooks, err := ReadHooks(ctx, repoPath); err == nil {
		for _, h := range hooks.List {
			if h.Event == "pre-push" && h.On {
				p.PrePush = append(p.PrePush, PushHook{Name: h.Name, Path: h.Path, Command: h.Command, Manager: h.Manager})
			}
		}
	} else {
		p.Callouts = append(p.Callouts, "The pre-push hooks couldn't be read, so any that run aren't listed: "+err.Error())
	}
	// A first push of a long history would read every file and object.
	if p.CommitCount > PushDetailCap {
		p.Partial = true
		return p, nil
	}
	if p.Files, p.FileCount, err = pushFiles(ctx, repoPath, rangeArgs); err != nil {
		return PushPreview{}, err
	}
	if p.Largest, err = largestObjects(ctx, repoPath, rangeArgs); err != nil {
		return PushPreview{}, err
	}
	for _, o := range p.Largest {
		if o.Size >= LargeObject {
			p.Callouts = append(p.Callouts, fmt.Sprintf("%s is %d MB. Many hosts refuse or warn on files this large; Git LFS is meant for them.", o.Path, o.Size>>20))
		}
	}
	return p, nil
}

// Raw, not mailmapped: what the push publishes.
const commitFormat = "--format=%H%x1f%P%x1f%s%x1f%an%x1f%ae%x1f%ce"

// readCommits reads log output in commitFormat, after any fields a caller's
// format puts first. With no expected email, none is OtherEmail.
func readCommits(ctx context.Context, repoPath, expected string, lead int, args ...string) ([][]string, []PushCommit, error) {
	out, err := gitexec.RunIn(ctx, repoPath, append([]string{"log", "-z"}, args...)...)
	if err != nil {
		return nil, nil, err
	}
	var leads [][]string
	commits := []PushCommit{}
	for _, record := range strings.Split(out.Stdout, "\x00") {
		f := strings.Split(record, "\x1f")
		if len(f) != lead+6 {
			continue
		}
		leads = append(leads, f[:lead])
		f = f[lead:]
		commits = append(commits, PushCommit{
			SHA: f[0], Parents: strings.Fields(f[1]), Subject: f[2], AuthorName: f[3], AuthorEmail: f[4],
			OtherEmail: otherEmail(expected, f[4], f[5]),
		})
	}
	return leads, commits, nil
}

func otherEmail(expected string, emails ...string) string {
	for _, email := range emails {
		if expected != "" && !strings.EqualFold(email, expected) {
			return email
		}
	}
	return ""
}

// pushCommits lists each commit before its parents. Sorted here because
// --topo-order reads all of a first push's history before the first commit.
func pushCommits(ctx context.Context, repoPath string, rangeArgs []string, expected string) ([]PushCommit, error) {
	_, commits, err := readCommits(ctx, repoPath, expected, 0, append([]string{commitFormat, "-n", strconv.Itoa(PushListCap)}, rangeArgs...)...)
	return childrenFirst(commits), err
}

// baseCommits is every parent of a whole list that isn't listed. A capped
// list is left out: its parents may be commits past the cap. A whole list's
// parents are on the remote, and none is in the other list.
func baseCommits(ctx context.Context, repoPath string, commits []PushCommit, commitsWhole bool, dropped []PushDropped, droppedWhole bool) ([]PushCommit, error) {
	listed := map[string]bool{}
	var whole []PushCommit
	for _, c := range commits {
		listed[c.SHA] = true
	}
	for _, d := range dropped {
		listed[d.Commit.SHA] = true
	}
	if commitsWhole {
		whole = commits
	}
	if droppedWhole {
		for _, d := range dropped {
			whole = append(whole, d.Commit)
		}
	}
	var base []string
	for _, c := range whole {
		for _, parent := range c.Parents {
			if !listed[parent] {
				listed[parent] = true
				base = append(base, parent)
			}
		}
	}
	if len(base) == 0 {
		return []PushCommit{}, nil
	}
	_, found, err := readCommits(ctx, repoPath, "", 0, append([]string{"--no-walk", commitFormat}, base...)...)
	if err != nil {
		return nil, err
	}
	linkBase(ctx, repoPath, found)
	return childrenFirst(found), nil
}

// BaseWalkCap bounds the history linkBase reads between base commits.
const BaseWalkCap = 5000

// linkBase sets each base commit's Parents to its nearest ancestors among
// them, so after a rebase the old base and the new one join. Git's history
// is read down to their common ancestor; one past BaseWalkCap keeps no parents.
func linkBase(ctx context.Context, repoPath string, base []PushCommit) {
	isBase := map[string]bool{}
	var shas []string
	for i, c := range base {
		isBase[c.SHA] = true
		shas = append(shas, c.SHA)
		base[i].Parents = []string{}
	}
	if len(base) < 2 {
		return
	}
	common, err := gitexec.RunIn(ctx, repoPath, append([]string{"merge-base", "--octopus"}, shas...)...)
	if err != nil {
		return
	}
	args := append([]string{"rev-list", "--parents", "-n", strconv.Itoa(BaseWalkCap)}, shas...)
	out, err := gitexec.RunIn(ctx, repoPath, append(args, "--not", strings.TrimSpace(common.Stdout))...)
	if err != nil {
		return
	}
	parents := map[string][]string{}
	for _, line := range strings.Split(out.Stdout, "\n") {
		if f := strings.Fields(line); len(f) > 0 {
			parents[f[0]] = f[1:]
		}
	}
	for i, c := range base {
		seen := map[string]bool{}
		var walk func(sha string)
		walk = func(sha string) {
			if seen[sha] {
				return
			}
			seen[sha] = true
			if isBase[sha] {
				base[i].Parents = append(base[i].Parents, sha)
				return
			}
			for _, parent := range parents[sha] {
				walk(parent)
			}
		}
		for _, parent := range parents[c.SHA] {
			walk(parent)
		}
	}
}

// childrenFirst orders commits so each comes before any parent among them,
// which git's date order doesn't promise under clock skew or within a second.
func childrenFirst(commits []PushCommit) []PushCommit {
	bySHA := map[string]PushCommit{}
	for _, c := range commits {
		bySHA[c.SHA] = c
	}
	seen := map[string]bool{}
	parentsFirst := make([]PushCommit, 0, len(commits))
	var visit func(c PushCommit)
	visit = func(c PushCommit) {
		if seen[c.SHA] {
			return
		}
		seen[c.SHA] = true
		for _, parent := range c.Parents {
			if p, ok := bySHA[parent]; ok {
				visit(p)
			}
		}
		parentsFirst = append(parentsFirst, c)
	}
	// Oldest first, so unrelated commits keep their order once reversed.
	for _, c := range slices.Backward(commits) {
		visit(c)
	}
	slices.Reverse(parentsFirst)
	return parentsFirst
}

// trackedAt reads the ref's reflog, or FETCH_HEAD where it keeps none.
func trackedAt(ctx context.Context, repoPath, ref string) *time.Time {
	if out, err := gitexec.RunIn(ctx, repoPath, "reflog", "show", "-1", "--format=%gd", "--date=unix", ref); err == nil {
		_, stamp, _ := strings.Cut(strings.TrimSpace(out.Stdout), "@{")
		if seconds, err := strconv.ParseInt(strings.TrimSuffix(stamp, "}"), 10, 64); err == nil {
			at := time.Unix(seconds, 0)
			return &at
		}
	}
	at, _ := LastFetchTime(ctx, repoPath)
	return at
}

// droppedCommits is what tracking has and tip doesn't, newest first. A change
// tip carries under another SHA, by patch-id, is Replaced. A merge has no
// patch-id and is never counted as lost.
func droppedCommits(ctx context.Context, repoPath, tracking, tip, ruleEmail string) ([]PushDropped, int, error) {
	count, err := gitexec.RunIn(ctx, repoPath, "rev-list", "--count", tip+".."+tracking)
	if err != nil {
		return nil, 0, err
	}
	total, _ := strconv.Atoi(strings.TrimSpace(count.Stdout))
	// Others compares the mailmapped author email, %aE.
	leads, commits, err := readCommits(ctx, repoPath, "", 2, "--topo-order", "--cherry-mark", "--right-only", "-n", strconv.Itoa(PushListCap),
		"--format=%m%x1f%aE%x1f"+strings.TrimPrefix(commitFormat, "--format="), tip+"..."+tracking)
	if err != nil {
		return nil, 0, err
	}
	own := CommitEmail(ctx, repoPath)
	dropped := make([]PushDropped, len(commits))
	for i, c := range commits {
		dropped[i] = PushDropped{
			Commit:   c,
			Replaced: leads[i][0] == "=",
			Others:   len(c.Parents) < 2 && own != "" && !strings.EqualFold(leads[i][1], own) && !strings.EqualFold(leads[i][1], ruleEmail),
		}
	}
	return dropped, total, nil
}

func lostByOthers(dropped []PushDropped) int {
	lost := 0
	for _, d := range dropped {
		if d.Others && !d.Replaced {
			lost++
		}
	}
	return lost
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

// followedTags is what push.followTags sends along from these commits: their
// annotated tags. Tags on commits the remote has may go too, when the remote
// lacks them, which can't be known without asking it.
func followedTags(ctx context.Context, repoPath string, rangeArgs []string) []string {
	tags := []string{}
	annotated, err := gitexec.RunIn(ctx, repoPath, "for-each-ref", "--format=%(objecttype) %(refname:short)", "refs/tags")
	if err != nil {
		return tags
	}
	isAnnotated := map[string]bool{}
	for _, line := range strings.Split(annotated.Stdout, "\n") {
		if kind, name, ok := strings.Cut(line, " "); ok && kind == "tag" {
			isAnnotated[name] = true
		}
	}
	decorated, err := gitexec.RunIn(ctx, repoPath, append([]string{"log", "--simplify-by-decoration", "--decorate-refs=refs/tags/", "--format=%D"}, rangeArgs...)...)
	if err != nil {
		return tags
	}
	for _, ref := range strings.FieldsFunc(decorated.Stdout, func(r rune) bool { return r == ',' || r == '\n' }) {
		if name := strings.TrimPrefix(strings.TrimSpace(ref), "tag: "); isAnnotated[name] {
			tags = append(tags, name)
		}
	}
	return tags
}

// emailCallouts names the first few addresses the push publishes besides the
// rule's email, or Git's user.email with no rule, and counts the rest.
func emailCallouts(ctx context.Context, repoPath string, rangeArgs []string, rule identity.Rule, own string) []string {
	if own == "" {
		return nil
	}
	out, err := gitexec.RunIn(ctx, repoPath, append([]string{"log", "--format=%ae%n%ce"}, rangeArgs...)...)
	if err != nil {
		return nil
	}
	seen := map[string]bool{}
	var others []string
	for _, email := range strings.Fields(out.Stdout) {
		if key := strings.ToLower(email); key != strings.ToLower(own) && !seen[key] {
			seen[key] = true
			others = append(others, email)
		}
	}
	if len(others) == 0 {
		return nil
	}
	named := strings.Join(others[:min(len(others), namedEmails)], ", ")
	if more := len(others) - namedEmails; more > 0 {
		named += fmt.Sprintf(" and %d more", more)
	}
	if rule.Email != "" {
		return []string{fmt.Sprintf("Commits carry an email other than %s, the identity for %s: %s. Expected if you are pushing others' work.", own, rule.Pattern, named)}
	}
	return []string{fmt.Sprintf("Commits carry an email other than Git's user.email (%s): %s. Expected if you are pushing others' work.", own, named)}
}

func addressCallouts(ctx context.Context, repoPath, remote string, pushes []string) []string {
	var callouts []string
	masked := make([]string, len(pushes))
	for i, push := range pushes {
		masked[i] = gitexec.RedactSecrets(push)
	}
	if len(pushes) > 1 {
		callouts = append(callouts, fmt.Sprintf("Git pushes to each of %d addresses: %s.", len(pushes), strings.Join(masked, ", ")))
	}
	if fetch, err := gitexec.RunIn(ctx, repoPath, "remote", "get-url", "--all", remote); err == nil {
		fetches := strings.Fields(fetch.Stdout)
		if !sameAddresses(pushes, fetches) {
			for i, f := range fetches {
				fetches[i] = gitexec.RedactSecrets(f)
			}
			callouts = append(callouts, fmt.Sprintf("Git pushes to %s, not the fetch address %s, by the remote's pushurl or a pushInsteadOf rule.",
				strings.Join(masked, ", "), strings.Join(fetches, ", ")))
		}
	}
	for i, push := range pushes {
		u, err := url.Parse(push)
		if err != nil || !(strings.EqualFold(u.Scheme, "http") || strings.EqualFold(u.Scheme, "https")) {
			continue
		}
		if off := SSLVerifyOff(ctx, repoPath, push); off != "" {
			callouts = append(callouts, fmt.Sprintf("Git doesn't check the certificate of %s (%s), so a server posing as it would go unnoticed.", masked[i], off))
		}
		if strings.EqualFold(u.Scheme, "http") {
			callouts = append(callouts, fmt.Sprintf("%s is http://, so the push and any sign-in go unencrypted.", masked[i]))
		}
		password, _ := u.User.Password()
		if name := u.User.Username(); password != "" || gitexec.RedactSecrets(name) != name {
			callouts = append(callouts, fmt.Sprintf("%s holds a password or token, which Git keeps in its config file in plain text. A credential helper keeps it out.", masked[i]))
		}
	}
	return callouts
}

// sameAddresses ignores case, a trailing slash and .git, which reach the same repository.
func sameAddresses(a, b []string) bool {
	normal := func(addresses []string) []string {
		out := make([]string, len(addresses))
		for i, address := range addresses {
			out[i] = strings.ToLower(strings.TrimSuffix(strings.TrimSuffix(address, "/"), ".git"))
		}
		slices.Sort(out)
		return out
	}
	return slices.Equal(normal(a), normal(b))
}
