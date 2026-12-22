package git

import (
	"context"
	"regexp"
	"slices"
	"testing"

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
		{name: "only the current branch", want: []string{"secret"}},
		{name: "another branch", onMain: true},
		{name: "matching, on the remote", onMain: true, config: [][2]string{{"push.default", "matching"}}, want: []string{"pushed"}},
		{name: "a refspec for every branch", onMain: true, config: [][2]string{{"remote.origin.push", "+refs/heads/*:refs/heads/x/*"}}, want: []string{"pushed", "secret"}},
		{name: "a refspec by short name", onMain: true, config: [][2]string{{"remote.origin.push", "HEAD"}, {"remote.origin.push", "secret:shared"}}, want: []string{"secret"}},
		{name: "a refspec for HEAD", onMain: true, config: [][2]string{{"push.default", "matching"}, {"remote.origin.push", "HEAD"}}},
		{name: "a refspec that leaves one out", onMain: true, config: [][2]string{{"remote.origin.push", "refs/heads/*"}, {"remote.origin.push", "^refs/heads/secret"}}, want: []string{"pushed"}},
		{name: "a refspec for matching branches", onMain: true, config: [][2]string{{"remote.origin.push", ":"}}, want: []string{"pushed"}},
		{name: "a mirror", onMain: true, config: [][2]string{{"remote.origin.mirror", "true"}}, want: []string{"pushed", "secret"}},
	}
	dir := keepLocalRepo(t, "pushed", "secret")
	gittest.Run(t, dir, "push", "-q", "origin", "pushed")
	gittest.Run(t, dir, "remote", "add", "other", t.TempDir())
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gittest.Run(t, dir, "switch", "-q", map[bool]string{true: "main", false: "secret"}[tt.onMain])
			for _, setting := range tt.config {
				gittest.Run(t, dir, "config", "--add", setting[0], setting[1])
				t.Cleanup(func() { gittest.Run(t, dir, "config", "--unset", setting[0], "^"+regexp.QuoteMeta(setting[1])+"$") })
			}
			got, err := KeptLocalInPush(context.Background(), dir)
			if err != nil || !slices.Equal(got, tt.want) {
				t.Errorf("got %v, %v, want %v", got, err, tt.want)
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
}
