package git

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/identity"
	"github.com/gspeager/current-client/internal/gittest"
)

func TestAWrittenIdentityRuleAppliesInMatchingRepositoriesAndComesOutWhole(t *testing.T) {
	ctx := context.Background()
	if !IdentityIncludesSupported(ctx) {
		t.Skip("Git before 2.36")
	}
	home := gittest.Home(t)
	before := "[user]\n\tname = Me\n\temail = me@home.example\n[includeIf \"hasconfig:remote.*.url:*://github.com/acme/*\"]\n\tpath = mine.gitconfig\n" +
		"[includeIf \"hasconfig:remote.*.url:*@gitlab.acme.example:*/**\"]\n\t# path = old.gitconfig\n"
	// Git quotes a path like this one when it names where a setting comes from.
	global := filepath.Join(home, "José", ".gitconfig")
	t.Setenv("GIT_CONFIG_GLOBAL", global)
	if err := os.MkdirAll(filepath.Dir(global), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(global, []byte(before), 0o644); err != nil {
		t.Fatal(err)
	}
	work := gittest.InitRepo(t)
	gittest.Run(t, work, "remote", "add", "origin", "git@github.com:acme/app.git")
	own := gittest.InitRepo(t)
	gittest.Run(t, own, "remote", "add", "origin", "https://github.com/me/app.git")
	lab := gittest.InitRepo(t)
	gittest.Run(t, lab, "remote", "add", "origin", "git@gitlab.acme.example:team/app.git")
	for _, repo := range []string{work, own, lab} {
		gittest.Run(t, repo, "config", "--unset", "user.name")
		gittest.Run(t, repo, "config", "--unset", "user.email")
	}

	rule := identity.Rule{Pattern: "github.com/acme/*", Name: "Me at Acme", Email: "me@acme.example"}
	file := filepath.Join(t.TempDir(), "acme.gitconfig")
	if err := WriteIdentityRule(ctx, rule, file); err != nil {
		t.Fatal(err)
	}
	if got := CurrentUser(ctx, work); got.Email != rule.Email || got.Name != rule.Name {
		t.Errorf("matching repository commits as %+v", got)
	}
	if got := CurrentUser(ctx, own); got.Email != "me@home.example" {
		t.Errorf("other repository commits as %+v", got)
	}
	host := identity.Rule{Pattern: "gitlab.acme.example", Email: "me@lab.example"}
	hostFile := filepath.Join(t.TempDir(), "lab.gitconfig")
	if err := WriteIdentityRule(ctx, host, hostFile); err != nil {
		t.Fatal(err)
	}
	if got := CommitEmail(ctx, lab); got != host.Email {
		t.Errorf("scp remote under a host rule commits as %q", got)
	}
	if lines, _ := IdentityRuleLines(ctx, rule, file); !strings.Contains(lines, `[includeIf "hasconfig:remote.*.url:*@github.com:acme/*"]`) || !strings.Contains(lines, "email = me@acme.example") {
		t.Errorf("lines:\n%s", lines)
	}

	for r, f := range map[identity.Rule]string{rule: file, host: hostFile} {
		if err := RemoveIdentityRule(ctx, r, f); err != nil {
			t.Fatal(err)
		}
	}
	if after, _ := os.ReadFile(global); string(after) != before {
		t.Errorf("global config after removing:\n%s", after)
	}
	if _, err := os.Stat(file); err == nil {
		t.Error("the included file is left")
	}
}
