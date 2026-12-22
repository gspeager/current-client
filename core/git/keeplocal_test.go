package git

import (
	"context"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/internal/gittest"
)

// keepLocalRepo is on main, pushed to origin, with a branch per name that has a
// commit of its own and is kept local.
func keepLocalRepo(t *testing.T, names ...string) string {
	t.Helper()
	remote := t.TempDir()
	gittest.Run(t, remote, "init", "-q", "--bare", "-b", "main")
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "a.txt", "a\n", "base")
	gittest.Run(t, dir, "remote", "add", "origin", remote)
	gittest.Run(t, dir, "push", "-q", "-u", "origin", "main")
	for _, name := range names {
		gittest.Run(t, dir, "switch", "-q", "-c", name, "main")
		gittest.CommitFile(t, dir, "kept.txt", name+"\n", "work on "+name)
		if err := SetKeepLocal(context.Background(), dir, name, true); err != nil {
			t.Fatal(err)
		}
	}
	gittest.Run(t, dir, "switch", "-q", "main")
	return dir
}

func TestKeepLocalFollowsTheBranch(t *testing.T) {
	ctx := context.Background()
	dir := keepLocalRepo(t, "client/v1.2")
	kept := func(want ...string) {
		t.Helper()
		if got, err := KeptLocal(ctx, dir); err != nil || !slices.Equal(got, want) {
			t.Fatalf("got %v, %v, want %v", got, err, want)
		}
	}
	kept("client/v1.2")
	// Git shows it under a longer name while a tag, or a remote's HEAD, has the same one.
	gittest.Run(t, dir, "tag", "client/v1.2", "main")
	kept("heads/client/v1.2")
	for _, on := range []bool{false, true} {
		if err := SetKeepLocal(ctx, dir, "heads/client/v1.2", on); err != nil {
			t.Fatal(err)
		}
		if named, err := KeptLocalNamed(ctx, dir, []string{"client/v1.2"}); err != nil || (len(named) == 1) != on {
			t.Errorf("marked %v: %v, %v", on, named, err)
		}
	}
	gittest.Run(t, dir, "tag", "-d", "client/v1.2")
	kept("client/v1.2")
	if err := RenameBranch(ctx, dir, "client/v1.2", "Client.new"); err != nil {
		t.Fatal(err)
	}
	kept("Client.new")
	if err := DeleteBranch(ctx, dir, "Client.new", true); err != nil {
		t.Fatal(err)
	}
	gittest.Run(t, dir, "branch", "Client.new")
	kept()

	for _, on := range []bool{true, false, false} {
		if err := SetKeepLocal(ctx, dir, "Client.new", on); err != nil {
			t.Fatalf("SetKeepLocal(%v): %v", on, err)
		}
	}
	kept()
}

func TestKeptLocalInPush(t *testing.T) {
	tests := []struct {
		name   string
		config [][2]string
		onMain bool
		want   []string
	}{
		{name: "only the current branch, with a mirror elsewhere", config: [][2]string{{"remote.other.mirror", "true"}}, want: []string{"secret"}},
		{name: "another branch", onMain: true},
		{name: "matching, on the remote", onMain: true, config: [][2]string{{"push.default", "matching"}}, want: []string{"pushed"}},
		{name: "a refspec for every branch", onMain: true, config: [][2]string{{"remote.origin.push", "+refs/heads/*:refs/heads/x/*"}}, want: []string{"pushed", "secret"}},
		{name: "a refspec by short name", onMain: true, config: [][2]string{{"remote.origin.push", "HEAD"}, {"remote.origin.push", "secret:shared"}}, want: []string{"secret"}},
		{name: "a refspec for HEAD", onMain: true, config: [][2]string{{"push.default", "matching"}, {"remote.origin.push", "HEAD"}}},
		{name: "a refspec that leaves one out", onMain: true, config: [][2]string{{"remote.origin.push", "refs/heads/*"}, {"remote.origin.push", "^refs/heads/secret"}}, want: []string{"pushed"}},
		{name: "a refspec that names one short to leave out, which Git ignores", onMain: true, config: [][2]string{{"remote.origin.push", "refs/heads/*"}, {"remote.origin.push", "^secret"}}, want: []string{"pushed", "secret"}},
		{name: "a refspec for tags", onMain: true, config: [][2]string{{"remote.origin.push", "refs/tags/*"}}, want: []string{"secret"}},
		{name: "a refspec for one tag", onMain: true, config: [][2]string{{"remote.origin.push", "v1"}}, want: []string{"secret"}},
		{name: "matching, with a fetch that leaves branches out", onMain: true, config: [][2]string{{"push.default", "matching"}, {"remote.partial.fetch", "refs/heads/main:refs/remotes/partial/main"}, {"branch.main.pushRemote", "partial"}}, want: []string{"pushed", "secret"}},
		{name: "matching, to an address", onMain: true, config: [][2]string{{"push.default", "matching"}, {"branch.main.pushRemote", "ORIGIN"}}, want: []string{"pushed", "secret"}},
		{name: "a refspec for matching branches", onMain: true, config: [][2]string{{"remote.origin.push", ":"}}, want: []string{"pushed"}},
		{name: "a mirror", onMain: true, config: [][2]string{{"remote.origin.mirror", "true"}}, want: []string{"pushed", "secret"}},
	}
	dir := keepLocalRepo(t, "pushed", "secret")
	gittest.Run(t, dir, "push", "-q", "origin", "pushed")
	gittest.Run(t, dir, "switch", "-q", "pushed")
	gittest.CommitFile(t, dir, "more.txt", "more\n", "more")
	gittest.Run(t, dir, "tag", "v1", "secret")
	origin := gittest.Run(t, dir, "remote", "get-url", "origin")
	gittest.Run(t, dir, "remote", "add", "other", t.TempDir())
	gittest.Run(t, dir, "config", "remote.partial.url", origin)
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gittest.Run(t, dir, "switch", "-q", map[bool]string{true: "main", false: "secret"}[tt.onMain])
			for _, setting := range tt.config {
				setting[1] = strings.ReplaceAll(setting[1], "ORIGIN", origin)
				gittest.Run(t, dir, "config", "--add", setting[0], setting[1])
				t.Cleanup(func() { gittest.Run(t, dir, "config", "--unset", setting[0], "^"+regexp.QuoteMeta(setting[1])+"$") })
			}
			got, err := KeptLocalInPush(context.Background(), dir)
			if err != nil || !slices.Equal(got, tt.want) {
				t.Errorf("got %v, %v, want %v", got, err, tt.want)
			}
			// What Git itself would send. It refuses the first row, which has no upstream.
			out, _ := gitexec.Run(context.Background(), gitexec.Command{Dir: dir, Args: []string{"push", "--dry-run", "--porcelain"}})
			for _, line := range lines(out.Stdout) {
				source, _, ok := strings.Cut(strings.TrimLeft(line, "*+! \t"), ":")
				if !ok || strings.HasPrefix(line, "=") || !strings.HasPrefix(source, "refs/") && source != "HEAD" {
					continue
				}
				for _, name := range []string{"pushed", "secret"} {
					sent := gittest.Run(t, dir, "rev-list", source, "--not", "main", "--remotes")
					if strings.Contains(sent, gittest.Run(t, dir, "rev-parse", "refs/heads/"+name)) && !slices.Contains(got, name) {
						t.Errorf("Git sends %s: %s", name, line)
					}
				}
			}
		})
	}
}

func TestKeptLocalInTags(t *testing.T) {
	ctx := context.Background()
	dir := keepLocalRepo(t, "secret", "pushed")
	gittest.Run(t, dir, "push", "-q", "origin", "pushed")
	gittest.Run(t, dir, "tag", "on-main", "main")
	gittest.Run(t, dir, "tag", "on-pushed", "pushed")
	check := func(tag string, want ...string) {
		t.Helper()
		if got, err := KeptLocalInTags(ctx, dir, "origin", tag); err != nil || !slices.Equal(got, want) {
			t.Errorf("tag %q: got %v, %v, want %v", tag, got, err, want)
		}
	}
	check("")

	// A commit above the branch's own still publishes them.
	gittest.Run(t, dir, "switch", "-q", "--detach", "secret")
	gittest.CommitFile(t, dir, "b.txt", "b\n", "release")
	gittest.Run(t, dir, "tag", "-a", "above", "-m", "above")
	check("above", "secret")
	check("", "secret")
	check("on-main")
	check("on-pushed")

	// Another branch has them too, so they're no longer only the kept one's.
	gittest.Run(t, dir, "branch", "shared", "secret")
	check("above")
	gittest.Run(t, dir, "branch", "-D", "shared")

	// The commits an amend left behind are still its own.
	gittest.Run(t, dir, "switch", "-q", "secret")
	gittest.Run(t, dir, "tag", "before", "secret")
	gittest.Run(t, dir, "commit", "-q", "--amend", "-m", "amended")
	check("before", "secret")

	// And the ones below a tip a rebase replaced, which the reflog doesn't list.
	gittest.CommitFile(t, dir, "more.txt", "more\n", "more")
	gittest.Run(t, dir, "rebase", "-q", "--force-rebase", "main")
	gittest.Run(t, dir, "tag", "below", "secret~1")
	gittest.Run(t, dir, "-c", "user.name=Other", "rebase", "-q", "--force-rebase", "main")
	check("below", "secret")
}

func TestThePreviewCountsWhatComesFromABranchKeptLocal(t *testing.T) {
	dir := keepLocalRepo(t)
	gittest.CommitFile(t, dir, "main.txt", "main\n", "not pushed yet")
	gittest.Run(t, dir, "switch", "-q", "-c", "secret")
	if err := SetKeepLocal(context.Background(), dir, "secret", true); err != nil {
		t.Fatal(err)
	}
	callouts := func(branch string) []string {
		t.Helper()
		p, err := PreviewPush(context.Background(), dir, PushSetUpstream, "origin", branch, nil)
		if err != nil {
			t.Fatal(err)
		}
		return p.Callouts
	}
	gittest.CommitFile(t, dir, "secret.txt", "secret\n", "secret")
	gittest.Run(t, dir, "switch", "-q", "main")
	if got := callouts("main"); len(got) != 0 {
		t.Errorf("a branch the kept one started from: %v", got)
	}
	gittest.Run(t, dir, "switch", "-q", "-c", "top", "secret")
	if got := callouts("top"); !slices.Equal(got, []string{"1 commit is from secret, which is kept local."}) {
		t.Errorf("a branch started from it: %v", got)
	}

	// Keeping the branch up to date doesn't make main's own commits its.
	gittest.Run(t, dir, "switch", "-q", "main")
	gittest.CommitFile(t, dir, "later.txt", "later\n", "later")
	gittest.Run(t, dir, "switch", "-q", "secret")
	gittest.Run(t, dir, "merge", "-q", "--no-edit", "main")
	gittest.Run(t, dir, "switch", "-q", "main")
	if got := callouts("main"); len(got) != 0 {
		t.Errorf("a branch merged into the kept one: %v", got)
	}
}

func TestAPushLeavesASubmodulesKeptBranchBehind(t *testing.T) {
	ctx := context.Background()
	lib := keepLocalRepo(t)
	dir := keepLocalRepo(t)
	origin := gittest.Run(t, lib, "remote", "get-url", "origin")
	for _, path := range []string{"lib", "plain"} {
		gittest.Run(t, dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", origin, path)
		gittest.Run(t, filepath.Join(dir, path), "config", "user.name", "T")
		gittest.Run(t, filepath.Join(dir, path), "config", "user.email", "t@example.com")
	}
	gittest.Run(t, dir, "commit", "-qm", "add submodules")
	inside, plain := filepath.Join(dir, "lib"), filepath.Join(dir, "plain")
	if err := SetKeepLocal(ctx, inside, "main", true); err != nil {
		t.Fatal(err)
	}
	for _, setting := range [][2]string{{"push.recurseSubmodules", "on-demand"}, {"push.recurseSubmodules", "only"}, {"submodule.recurse", "true"}} {
		gittest.Run(t, dir, "config", setting[0], setting[1])
		if _, err := PushOutput(ctx, dir); err != nil {
			t.Fatalf("%v, with nothing new in it: %v", setting, err)
		}
		// One without a mark still goes along.
		gittest.CommitFile(t, plain, "plain.txt", setting[1]+"\n", "plain")
		gittest.Run(t, dir, "commit", "-qam", "bump plain")
		if _, err := PushOutput(ctx, dir); err != nil {
			t.Fatalf("%v, with something new beside it: %v", setting, err)
		}
		if sent := gittest.Run(t, plain, "ls-remote", "origin", "main"); !strings.Contains(sent, gittest.Run(t, plain, "rev-parse", "HEAD")) {
			t.Errorf("%v left the other submodule behind", setting)
		}
		gittest.CommitFile(t, inside, "lib.txt", setting[1]+"\n", "kept")
		gittest.Run(t, dir, "commit", "-qam", "bump lib")
		if _, err := PushOutput(ctx, dir); err == nil || !strings.Contains(err.Error(), "The submodule lib has a branch kept local") {
			t.Errorf("%v: %v", setting, err)
		}
		if sent := gittest.Run(t, inside, "ls-remote", "origin", "main"); strings.Contains(sent, gittest.Run(t, inside, "rev-parse", "HEAD")) {
			t.Errorf("%v sent it", setting)
		}
		gittest.Run(t, dir, "config", "--unset", setting[0])
		gittest.Run(t, inside, "reset", "-q", "--hard", "origin/main")
		gittest.Run(t, dir, "reset", "-q", "--hard", "HEAD~1")
	}

	// Told not to, Git leaves submodules alone, so the parent goes by itself.
	gittest.CommitFile(t, inside, "lib.txt", "off\n", "kept")
	for i, off := range [][2]string{{"push.recurseSubmodules", "no"}, {"submodule.recurse", "false"}} {
		gittest.Run(t, dir, "config", off[0], off[1])
		gittest.Run(t, dir, "commit", "-q", "--allow-empty", "-am", "bump lib")
		if _, err := PushOutput(ctx, dir); err != nil {
			t.Errorf("%v: %v", off, err)
		}
		if i == 0 {
			gittest.Run(t, dir, "config", "--unset", off[0])
		}
	}
}
