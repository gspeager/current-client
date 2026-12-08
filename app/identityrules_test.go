package app

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/identity"
	"github.com/gspeager/current-client/internal/gittest"
)

func TestAnIdentityRuleWarnsBeforeACommitAndFixesItInOneClick(t *testing.T) {
	home := gittest.Home(t)
	useTempSettings(t)
	ctx := context.Background()
	work := gittest.InitRepo(t)
	gittest.Run(t, work, "remote", "add", "origin", "git@gitlab.acme.example:team/app.git")
	own := gittest.InitRepo(t)
	s := &IdentityService{}

	if err := s.AddIdentityRule(identity.Rule{Pattern: "https://gitlab.acme.example", Email: "me@acme.example"}); err == nil {
		t.Fatal("a URL was taken as a pattern")
	}
	rule := identity.Rule{Pattern: "gitlab.acme.example", Name: "Me at Acme", Email: "me@acme.example"}
	if err := s.AddIdentityRule(rule); err != nil {
		t.Fatal(err)
	}
	if err := s.AddIdentityRule(rule); err == nil {
		t.Fatal("a second rule for the same pattern")
	}
	if got := s.IdentityRules([]string{work, own}).Rules; len(got) != 1 || len(got[0].Repos) != 1 || got[0].Repos[0] != work {
		t.Fatalf("rules = %+v", got)
	}

	warning := s.CommitIdentity(work)
	if warning == nil || warning.Email != rule.Email || warning.Current != "test@example.com" {
		t.Fatalf("warning = %+v", warning)
	}
	if s.CommitIdentity(own) != nil {
		t.Fatal("a repository no rule matches was warned")
	}
	gittest.Run(t, work, "config", "author.email", "me@home.example")
	if err := s.UseIdentityRule(work, rule.Pattern); err != nil {
		t.Fatal(err)
	}
	if s.CommitIdentity(work) != nil || git.CurrentUser(ctx, work).Name != rule.Name {
		t.Fatalf("after Use: %+v", git.CurrentUser(ctx, work))
	}

	if !git.IdentityIncludesSupported(ctx) {
		return
	}
	global := filepath.Join(home, ".gitconfig")
	before, _ := os.ReadFile(global)
	if err := s.WriteIdentityRule(rule.Pattern); err != nil {
		t.Fatal(err)
	}
	gittest.Run(t, own, "remote", "add", "origin", "https://gitlab.acme.example/team/other.git")
	gittest.Run(t, own, "config", "--unset", "user.email")
	if got := git.CommitEmail(ctx, own); got != rule.Email {
		t.Fatalf("written rule gives %q", got)
	}
	// Written in the other order, the later rule still wins in Git.
	team := identity.Rule{Pattern: "gitlab.acme.example/team", Email: "me@team.example"}
	if err := s.AddIdentityRule(team); err != nil {
		t.Fatal(err)
	}
	if err := s.RemoveIdentityRule(rule.Pattern); err != nil {
		t.Fatal(err)
	}
	if err := s.AddIdentityRule(rule); err != nil {
		t.Fatal(err)
	}
	if err := s.RemoveIdentityRule(team.Pattern); err != nil {
		t.Fatal(err)
	}
	if err := s.AddIdentityRule(team); err != nil {
		t.Fatal(err)
	}
	for _, pattern := range []string{team.Pattern, rule.Pattern} {
		if err := s.WriteIdentityRule(pattern); err != nil {
			t.Fatal(err)
		}
	}
	if got := git.CommitEmail(ctx, own); got != team.Email {
		t.Fatalf("with both written, Git gives %q", got)
	}
	for _, pattern := range []string{rule.Pattern, team.Pattern} {
		if err := s.RemoveIdentityRule(pattern); err != nil {
			t.Fatal(err)
		}
	}
	if after, _ := os.ReadFile(global); string(after) != string(before) {
		t.Fatalf("global config after removing:\n%s", after)
	}
	if len(s.IdentityRules(nil).Rules) != 0 {
		t.Fatal("the rule is still listed")
	}
}
