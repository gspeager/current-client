package git

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/identity"
	"github.com/gspeager/current-client/internal/gittest"
)

// pushedRepo is a repository whose main is pushed to a bare remote, with
// main tracking it.
func pushedRepo(t *testing.T) (dir, remote string) {
	t.Helper()
	remote = t.TempDir() + "/remote.git"
	gittest.Run(t, "", "init", "--bare", "-b", "main", remote)
	dir = gittest.InitRepo(t)
	gittest.Run(t, dir, "remote", "add", "origin", remote)
	gittest.CommitFile(t, dir, "a.txt", "a", "first")
	gittest.Run(t, dir, "push", "-u", "origin", "main")
	return dir, remote
}

func subjects(p PushPreview) []string {
	var out []string
	for _, c := range p.Commits {
		out = append(out, c.Subject)
	}
	return out
}

func TestPreviewPushListsWhatAPlainPushSends(t *testing.T) {
	dir, remote := pushedRepo(t)
	gittest.CommitFile(t, dir, "b.txt", "bb", "second")
	gittest.CommitFile(t, dir, "big.txt", strings.Repeat("x", 1000), "third")

	p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if p.Remote != "origin" || p.Address != remote || p.Branch != "main" || p.RemoteBranch != "main" || p.NewBranch || p.Force {
		t.Fatalf("destination = %+v", p)
	}
	if p.CommitCount != 2 || !slices.Equal(subjects(p), []string{"third", "second"}) || p.Commits[0].AuthorEmail != "test@example.com" {
		t.Fatalf("commits = %d %+v", p.CommitCount, p.Commits)
	}
	if p.Commits[0].Parents[0] != p.Commits[1].SHA || p.Commits[0].OtherEmail != "" || p.Head != p.Commits[0].SHA {
		t.Fatalf("commits = %+v", p.Commits)
	}
	if len(p.Base) != 1 || p.Base[0].SHA != p.RemoteTip || p.Base[0].Subject != "first" || p.Commits[1].Parents[0] != p.RemoteTip {
		t.Fatalf("base = %+v, remote tip %s", p.Base, p.RemoteTip)
	}
	if p.FileCount != 2 || !slices.Equal(p.Files, []string{"big.txt", "b.txt"}) {
		t.Fatalf("files = %d %v", p.FileCount, p.Files)
	}
	if len(p.Largest) != 2 || p.Largest[0] != (PushObject{Path: "big.txt", Size: 1000}) || p.Largest[1].Path != "b.txt" {
		t.Fatalf("largest = %+v", p.Largest)
	}
	if len(p.Callouts) != 0 || len(p.Tags) != 0 {
		t.Fatalf("callouts %v, tags %v", p.Callouts, p.Tags)
	}
}

func TestPreviewPushSaysAPushBehindTheRemoteIsRefusedAndAForceIsAForce(t *testing.T) {
	dir, remote := pushedRepo(t)
	other := t.TempDir()
	gittest.Run(t, "", "clone", remote, other)
	gittest.Run(t, other, "config", "user.email", "test@example.com")
	gittest.Run(t, other, "config", "user.name", "Test")
	gittest.CommitFile(t, other, "c.txt", "c", "theirs")
	gittest.Run(t, other, "push")
	gittest.Run(t, dir, "fetch")
	gittest.CommitFile(t, dir, "d.txt", "d", "mine")

	plain, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if plain.Force || len(plain.Callouts) != 1 || !strings.Contains(plain.Callouts[0], "will be refused") {
		t.Fatalf("plain = %+v", plain)
	}
	force, err := PreviewPush(context.Background(), dir, PushForce, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !force.Force || len(force.Callouts) != 0 || !slices.Equal(subjects(force), []string{"mine"}) {
		t.Fatalf("force = %+v", force)
	}
	if force.DroppedCount != 1 || force.Dropped[0].Commit.Subject != "theirs" || force.Dropped[0].Replaced || force.TrackedAt == nil {
		t.Fatalf("dropped = %+v, tracked %v", force.Dropped, force.TrackedAt)
	}
	if force.RemoteTip != strings.TrimSpace(gittest.Run(t, dir, "rev-parse", "origin/main")) {
		t.Fatalf("remote tip = %q", force.RemoteTip)
	}
}

func TestPreviewForcePushTellsReplacedCommitsFromLostOnesAndMarksOthers(t *testing.T) {
	dir, remote := pushedRepo(t)
	gittest.CommitFile(t, dir, "x.txt", "x", "x")
	gittest.CommitFile(t, dir, "y.txt", "y", "y")
	gittest.Run(t, dir, "push", "-q")
	other := t.TempDir()
	gittest.Run(t, "", "clone", "-q", remote, other)
	gittest.Run(t, other, "config", "user.email", "other@example.com")
	gittest.Run(t, other, "config", "user.name", "Other")
	gittest.CommitFile(t, other, "o.txt", "o", "theirs")
	gittest.Run(t, other, "push", "-q")
	gittest.Run(t, dir, "fetch", "-q")
	gittest.Run(t, dir, "reset", "-q", "--hard", "origin/main~3")
	gittest.CommitFile(t, dir, "z.txt", "z", "z")
	gittest.Run(t, dir, "cherry-pick", "origin/main~2")

	p, err := PreviewPush(context.Background(), dir, PushForce, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]PushDropped{}
	for _, d := range p.Dropped {
		got[d.Commit.Subject] = d
	}
	if p.DroppedCount != 3 || !got["x"].Replaced || got["y"].Replaced || got["y"].Others || !got["theirs"].Others || got["theirs"].Replaced {
		t.Fatalf("dropped = %+v", p.Dropped)
	}
	if !slices.Equal(p.Callouts, []string{"A commit by someone else leaves origin/main with no matching commit in this branch."}) {
		t.Fatalf("callouts = %v", p.Callouts)
	}
}

func TestPreviewForcePushNeverCountsAMergeAsLostAndKnowsGitsOwnAuthor(t *testing.T) {
	dir, remote := pushedRepo(t)
	gittest.Run(t, dir, "switch", "-q", "-c", "side")
	gittest.CommitFile(t, dir, "s.txt", "s", "side")
	gittest.Run(t, dir, "switch", "-q", "main")
	gittest.CommitFile(t, dir, "m.txt", "m", "main")
	gittest.Run(t, dir, "merge", "-q", "--no-edit", "side")
	gittest.Run(t, dir, "push", "-q")
	other := t.TempDir()
	gittest.Run(t, "", "clone", "-q", remote, other)
	gittest.Run(t, other, "config", "user.name", "Other")
	gittest.Run(t, other, "config", "user.email", "other@example.com")
	gittest.CommitFile(t, other, "o1.txt", "o", "theirs 1")
	gittest.CommitFile(t, other, "o2.txt", "o", "theirs 2")
	gittest.Run(t, other, "push", "-q")
	gittest.Run(t, dir, "fetch", "-q")
	gittest.Run(t, dir, "reset", "-q", "--hard", "origin/main~4")
	gittest.Run(t, dir, "config", "author.email", "TEST@example.com")
	gittest.CommitFile(t, dir, "z.txt", "z", "z")

	p, err := PreviewPush(context.Background(), dir, PushForce, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]PushDropped{}
	for _, d := range p.Dropped {
		got[d.Commit.Subject] = d
	}
	if p.DroppedCount != 5 || len(p.Dropped) != 5 || got["side"].Others || got["main"].Others || !got["theirs 1"].Others || got["Merge branch 'side'"].Others {
		t.Fatalf("dropped = %+v", p.Dropped)
	}
	if len(p.Base) != 1 || p.Base[0].Subject != "first" || p.Commits[0].Parents[0] != p.Base[0].SHA {
		t.Fatalf("base = %+v", p.Base)
	}
	if !slices.Equal(p.Callouts, []string{"2 commits by others leave origin/main with no matching commit in this branch."}) {
		t.Fatalf("callouts = %v", p.Callouts)
	}
}

func TestPreviewPushOfANewBranchSendsOnlyWhatNoRemoteHas(t *testing.T) {
	dir, _ := pushedRepo(t)
	gittest.Run(t, dir, "switch", "-c", "feature")
	gittest.CommitFile(t, dir, "f.txt", "f", "feature work")

	if _, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil); err == nil || err.Error() != "This branch has no upstream configured." {
		t.Fatalf("plain push without upstream: %v", err)
	}
	p, err := PreviewPush(context.Background(), dir, PushSetUpstream, "origin", "feature", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !p.NewBranch || p.RemoteBranch != "feature" || p.CommitCount != 1 || p.Commits[0].Subject != "feature work" {
		t.Fatalf("new branch = %+v", p)
	}
}

func TestPreviewPushNamesOtherEmailsAndTagsItSendsAlong(t *testing.T) {
	dir, _ := pushedRepo(t)
	gittest.WriteFile(t, dir, "e.txt", "e")
	gittest.Run(t, dir, "add", "e.txt")
	gittest.Run(t, dir, "-c", "user.email=me@home.example", "commit", "-m", "from home")
	gittest.Run(t, dir, "tag", "-a", "v1.0", "-m", "v1.0")
	gittest.Run(t, dir, "tag", "light")
	gittest.Run(t, dir, "config", "push.followTags", "true")

	p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	want := "Commits carry an email other than Git's user.email (test@example.com): me@home.example. Expected if you are pushing others' work."
	if !slices.Equal(p.Callouts, []string{want}) || p.Commits[0].OtherEmail != "me@home.example" {
		t.Fatalf("callouts = %q, commits %+v", p.Callouts, p.Commits)
	}
	if !slices.Equal(p.Tags, []string{"v1.0"}) || !p.FollowTags {
		t.Fatalf("followed tags = %v", p.Tags)
	}

	tags, err := PreviewPush(context.Background(), dir, PushAllTags, "origin", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(tags.Tags, []string{"light", "v1.0"}) || tags.CommitCount != 1 || tags.RemoteBranch != "" {
		t.Fatalf("tags push = %+v", tags)
	}

	gittest.Run(t, dir, "remote", "set-url", "--push", "origin", "git@github.com:acme/app.git")
	emailCallout := func(rules []identity.Rule) string {
		p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", rules)
		if err != nil {
			t.Fatal(err)
		}
		i := slices.IndexFunc(p.Callouts, func(c string) bool { return strings.HasPrefix(c, "Commits carry") })
		if i < 0 {
			return ""
		}
		return p.Callouts[i]
	}
	if got := emailCallout([]identity.Rule{{Pattern: "github.com/acme", Email: "me@acme.example"}}); got != "Commits carry an email other than me@acme.example, the identity for github.com/acme: me@home.example. Expected if you are pushing others' work." {
		t.Errorf("with a rule: %q", got)
	}
	if got := emailCallout([]identity.Rule{{Pattern: "gitlab.example.com", Email: "me@acme.example"}}); !strings.Contains(got, "Git's user.email") {
		t.Errorf("with a rule for another host: %q", got)
	}
}

func TestPreviewPushNamesAFewOtherEmailsAndCountsTheRest(t *testing.T) {
	dir, _ := pushedRepo(t)
	callout := func() string {
		p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		return strings.Join(p.Callouts, "\n")
	}
	commitAs := func(emails ...string) {
		for _, email := range emails {
			gittest.Run(t, dir, "-c", "user.email="+email, "commit", "-q", "--allow-empty", "-m", "by "+email)
		}
	}
	commitAs("dev1@example.com", "dev2@example.com", "DEV2@example.com", "dev3@example.com")
	if got, want := callout(), "Commits carry an email other than Git's user.email (test@example.com): dev3@example.com, DEV2@example.com, dev1@example.com. Expected if you are pushing others' work."; got != want {
		t.Errorf("three: %q", got)
	}
	commitAs("dev4@example.com", "dev5@example.com", "dev1@example.com")
	if got, want := callout(), "Commits carry an email other than Git's user.email (test@example.com): dev1@example.com, dev5@example.com, dev4@example.com and 2 more. Expected if you are pushing others' work."; got != want {
		t.Errorf("five: %q", got)
	}
}

func TestPreviewPushNeedsABranch(t *testing.T) {
	dir, _ := pushedRepo(t)
	gittest.Run(t, dir, "switch", "--detach")
	_, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	var appErr *gitexec.AppError
	if !errors.As(err, &appErr) || appErr.Message != "Check out a branch to push it." {
		t.Fatalf("detached: %v", err)
	}
}

func TestPreviewPushOfAnUpstreamWithAnotherNameSaysGitWontPushIt(t *testing.T) {
	dir, _ := pushedRepo(t)
	gittest.Run(t, dir, "switch", "-q", "-c", "fix", "--track", "origin/main")
	gittest.CommitFile(t, dir, "f.txt", "f", "fix")

	_, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	want := "Plain git push sends this branch nowhere under push.default=simple: its upstream, origin/main, has another name."
	if err == nil || err.Error() != want {
		t.Fatalf("err = %v", err)
	}
}

func TestPreviewPushAfterMergingTheTargetSendsOnlyTheMerge(t *testing.T) {
	dir, remote := pushedRepo(t)
	gittest.Run(t, dir, "switch", "-q", "-c", "feature")
	gittest.CommitFile(t, dir, "f.txt", "f", "feature work")
	gittest.Run(t, dir, "push", "-q", "-u", "origin", "feature")
	other := t.TempDir()
	gittest.Run(t, "", "clone", "-q", remote, other)
	gittest.Run(t, other, "config", "user.email", "other@example.com")
	gittest.Run(t, other, "config", "user.name", "Other")
	gittest.CommitFile(t, other, "o.txt", "o", "theirs on main")
	gittest.Run(t, other, "push", "-q")
	gittest.Run(t, dir, "fetch", "-q")
	gittest.Run(t, dir, "merge", "-q", "--no-edit", "origin/main")

	p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if p.CommitCount != 1 || !strings.HasPrefix(p.Commits[0].Subject, "Merge") || len(p.Callouts) != 0 || p.FileCount != 0 {
		t.Fatalf("after merging main: %+v", p)
	}
}

func TestPreviewPushNamesThePrePushHooksThatRun(t *testing.T) {
	dir, _ := pushedRepo(t)
	gittest.CommitFile(t, dir, "b.txt", "b", "second")
	hooksDir := filepath.Join(dir, ".git", "hooks")
	path := writeHook(t, hooksDir, "pre-push", "#!/bin/sh\nnpm test\n")
	writeHook(t, hooksDir, "pre-commit", "#!/bin/sh\n")

	p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(p.PrePush) != 1 || p.PrePush[0].Name != "pre-push" || p.PrePush[0].Path != path {
		t.Fatalf("pre-push hooks = %+v", p.PrePush)
	}

	if err := os.Chmod(path, 0o644); err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS == "windows" {
		if err := os.Rename(path, path+hookOff); err != nil {
			t.Fatal(err)
		}
	}
	if p, _ := PreviewPush(context.Background(), dir, PushPlain, "", "", nil); len(p.PrePush) != 0 {
		t.Fatalf("a hook turned off still listed: %+v", p.PrePush)
	}
}

func TestPreviewPushNamesTheAddressGitReallyPushesTo(t *testing.T) {
	dir, remote := pushedRepo(t)
	gittest.CommitFile(t, dir, "b.txt", "b", "second")
	gittest.Run(t, dir, "config", "url.http://deploy:s3cret@mirror.example.com/.pushInsteadOf", remote)

	p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	masked := "http://" + gitexec.RedactedSecret + "@mirror.example.com/"
	if p.Address != masked {
		t.Fatalf("address = %q", p.Address)
	}
	want := []string{
		"Git pushes to " + masked + ", not the fetch address " + remote + ", by the remote's pushurl or a pushInsteadOf rule.",
		masked + " is http://, so the push and any sign-in go unencrypted.",
		masked + " holds a password or token, which Git keeps in its config file in plain text. A credential helper keeps it out.",
	}
	if !slices.Equal(p.Callouts, want) {
		t.Fatalf("callouts = %q", p.Callouts)
	}
	for _, c := range p.Callouts {
		if strings.Contains(c, "s3cret") {
			t.Fatalf("a callout shows the password: %q", c)
		}
	}
}

func TestPreviewPushChecksEveryPushurl(t *testing.T) {
	dir, remote := pushedRepo(t)
	token := "ghp_" + strings.Repeat("x", 20)
	gittest.Run(t, dir, "config", "remote.origin.pushurl", remote+"/")
	if p, _ := PreviewPush(context.Background(), dir, PushPlain, "", "", nil); len(p.Callouts) != 0 {
		t.Fatalf("the fetch address with a slash differs: %q", p.Callouts)
	}

	gittest.Run(t, dir, "config", "--add", "remote.origin.pushurl", "https://"+token+"@mirror.example.com/r.git")
	gittest.Run(t, dir, "config", "--add", "remote.origin.pushurl", "https://x-access-token:@other.example.com/r.git")
	p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	mirror := "https://" + gitexec.RedactedSecret + "@mirror.example.com/r.git"
	all := remote + "/, " + mirror + ", https://" + gitexec.RedactedSecret + "@other.example.com/r.git"
	want := []string{
		"Git pushes to each of 3 addresses: " + all + ".",
		"Git pushes to " + all + ", not the fetch address " + remote + ", by the remote's pushurl or a pushInsteadOf rule.",
		mirror + " holds a password or token, which Git keeps in its config file in plain text. A credential helper keeps it out.",
	}
	if !slices.Equal(p.Callouts, want) {
		t.Fatalf("callouts = %q", p.Callouts)
	}
}

func TestPreviewPushSaysWhenGitWontCheckTheCertificate(t *testing.T) {
	dir, _ := pushedRepo(t)
	gittest.Run(t, dir, "remote", "set-url", "--push", "origin", "https://git.example.com/a.git")
	gittest.Run(t, dir, "config", "http.sslVerify", "false")

	p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	want := "Git doesn't check the certificate of https://git.example.com/a.git (http.sslVerify is false in the local config), so a server posing as it would go unnoticed."
	if !slices.Contains(p.Callouts, want) {
		t.Fatalf("callouts = %q", p.Callouts)
	}
}

func TestPreviewPushToAnotherRemoteSendsWhatOnlyTheFirstOneHas(t *testing.T) {
	dir, _ := pushedRepo(t)
	public := t.TempDir() + "/public.git"
	gittest.Run(t, "", "init", "--bare", "-b", "main", public)
	gittest.Run(t, dir, "remote", "add", "public", public)

	p, err := PreviewPush(context.Background(), dir, PushSetUpstream, "public", "main", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !p.NewBranch || p.CommitCount != 1 || !slices.Equal(subjects(p), []string{"first"}) {
		t.Fatalf("to public = %+v", p)
	}
}

func TestChildrenFirstPutsEachCommitBeforeItsParents(t *testing.T) {
	got := childrenFirst([]PushCommit{
		{SHA: "a"},
		{SHA: "c", Parents: []string{"b"}},
		{SHA: "b", Parents: []string{"a"}},
		{SHA: "x"},
	})
	var order []string
	for _, c := range got {
		order = append(order, c.SHA)
	}
	if !slices.Equal(order, []string{"c", "b", "a", "x"}) {
		t.Fatalf("order = %v", order)
	}
}

func TestPreviewPushListsAChildDatedBeforeItsParentAboveIt(t *testing.T) {
	dir, _ := pushedRepo(t)
	at := func(date string) {
		t.Setenv("GIT_AUTHOR_DATE", date)
		t.Setenv("GIT_COMMITTER_DATE", date)
	}
	at("2030-01-01T00:00:00Z")
	gittest.CommitFile(t, dir, "p.txt", "p", "parent")
	gittest.Run(t, dir, "switch", "-q", "-c", "side")
	at("2029-06-01T00:00:00Z")
	gittest.CommitFile(t, dir, "c.txt", "c", "skewed child")
	gittest.Run(t, dir, "switch", "-q", "main")
	at("2030-02-01T00:00:00Z")
	gittest.CommitFile(t, dir, "d.txt", "d", "newer")
	at("2030-03-01T00:00:00Z")
	gittest.Run(t, dir, "merge", "-q", "--no-ff", "-m", "merge", "side")

	p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := subjects(p); !slices.Equal(got, []string{"merge", "newer", "skewed child", "parent"}) {
		t.Fatalf("subjects = %v, want the skewed child above its parent", got)
	}
}

func TestPreviewPushShowsTheEmailItPublishesAndTheOneThatsWrong(t *testing.T) {
	dir, _ := pushedRepo(t)
	gittest.WriteFile(t, dir, ".mailmap", "Test <test@example.com> <me@home.example>\n")
	gittest.Run(t, dir, "add", ".mailmap")
	gittest.Run(t, dir, "-c", "user.email=me@home.example", "commit", "-q", "-m", "from home")
	gittest.WriteFile(t, dir, "l.txt", "l")
	gittest.Run(t, dir, "add", "l.txt")
	gittest.Run(t, dir, "-c", "user.email=laptop@example.com", "commit", "-q", "--author", "Test <test@example.com>", "-m", "from the laptop")

	p, err := PreviewPush(context.Background(), dir, PushPlain, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if p.Commits[0].OtherEmail != "laptop@example.com" || p.Commits[1].AuthorEmail != "me@home.example" || p.Commits[1].OtherEmail != "me@home.example" {
		t.Fatalf("commits = %+v", p.Commits)
	}
}

func TestPreviewForcePushAfterARebaseJoinsTheOldBaseToTheNew(t *testing.T) {
	dir, _ := pushedRepo(t)
	gittest.Run(t, dir, "switch", "-q", "-c", "feature")
	gittest.CommitFile(t, dir, "f.txt", "f", "feature")
	gittest.Run(t, dir, "push", "-q", "-u", "origin", "feature")
	gittest.Run(t, dir, "switch", "-q", "main")
	gittest.CommitFile(t, dir, "m2.txt", "m", "main 2")
	gittest.CommitFile(t, dir, "m3.txt", "m", "main 3")
	gittest.Run(t, dir, "push", "-q")
	gittest.Run(t, dir, "switch", "-q", "feature")
	gittest.Run(t, dir, "rebase", "-q", "main")

	p, err := PreviewPush(context.Background(), dir, PushForce, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Base) != 2 || p.Base[0].Subject != "main 3" || p.Base[1].Subject != "first" || !slices.Equal(p.Base[0].Parents, []string{p.Base[1].SHA}) || len(p.Base[1].Parents) != 0 {
		t.Fatalf("base = %+v", p.Base)
	}
}

func TestPreviewForcePushBackKeepsHeadAmongTheBase(t *testing.T) {
	dir, _ := pushedRepo(t)
	gittest.CommitFile(t, dir, "b.txt", "b", "second")
	gittest.Run(t, dir, "push", "-q")
	gittest.Run(t, dir, "reset", "-q", "--hard", "HEAD~1")

	p, err := PreviewPush(context.Background(), dir, PushForce, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if p.CommitCount != 0 || p.Commits == nil || len(p.Base) != 1 || p.Base[0].SHA != p.Head {
		t.Fatalf("head %s, base %+v", p.Head, p.Base)
	}
}

func TestBaseCommitsLeavesOutTheParentsOfACappedList(t *testing.T) {
	dir, _ := pushedRepo(t)
	first := gittest.Run(t, dir, "rev-parse", "HEAD")
	gittest.CommitFile(t, dir, "b.txt", "b", "second")
	second := gittest.Run(t, dir, "rev-parse", "HEAD")
	sent := []PushCommit{{SHA: strings.TrimSpace(second), Parents: []string{strings.TrimSpace(first)}}}

	if base, err := baseCommits(context.Background(), dir, sent, false, nil, true); err != nil || len(base) != 0 {
		t.Fatalf("capped: %+v %v", base, err)
	}
	if base, err := baseCommits(context.Background(), dir, sent, true, nil, true); err != nil || len(base) != 1 {
		t.Fatalf("whole: %+v %v", base, err)
	}
}
