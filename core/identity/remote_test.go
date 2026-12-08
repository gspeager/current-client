package identity

import "testing"

func TestRuleMatchesTheHostAndTheStartOfThePath(t *testing.T) {
	cases := []struct {
		pattern, url string
		want         bool
	}{
		{"gitlab.acme.example", "git@gitlab.acme.example:team/app.git", true},
		{"gitlab.acme.example", "https://gitlab.acme.example:8443/team/app.git", true},
		{"gitlab.acme.example", "ssh://git@gitlab.acme.example:2222/team/app.git", true},
		{"gitlab.acme.example", "https://gitlab.other.example/team/app.git", false},
		{"github.com/acme/*", "https://github.com/acme/app.git", true},
		{"github.com/acme/*", "git@GitHub.com:acme/app.git", true},
		{"github.com/acme/*", "git@github.com:Acme/app.git", false},
		{"github.com/acme", "https://github.com/acme/app", true},
		{"github.com/acme/*", "https://github.com/me/app.git", false},
		{"github.com/acme/app", "https://github.com/acme/application.git", false},
		{"github.com", "/srv/git/app.git", false},
	}
	for _, c := range cases {
		if got := (Rule{Pattern: c.pattern}).Matches(c.url); got != c.want {
			t.Errorf("%s matches %s = %v", c.pattern, c.url, got)
		}
	}
	rules := []Rule{{Pattern: "github.com", Email: "me@home.example"}, {Pattern: "github.com/acme", Email: "me@acme.example"}}
	if rule, _ := RuleFor(rules, []string{"https://github.com/acme/app.git"}); rule.Email != "me@acme.example" {
		t.Errorf("RuleFor = %+v, want the later rule", rule)
	}
	if rule, _ := RuleFor(rules, []string{"https://github.com/me/app.git"}); rule.Email != "me@home.example" {
		t.Errorf("RuleFor = %+v", rule)
	}
}

func TestRuleCheck(t *testing.T) {
	for pattern, ok := range map[string]bool{
		"gitlab.acme.example": true,
		"github.com/acme/*":   true,
		"https://github.com":  false,
		"git@github.com:acme": false,
		"github.com/acme/**":  false,
		"github.com/[acme":    false,
		"":                    false,
	} {
		if err := (Rule{Pattern: pattern, Email: "me@acme.example"}).Check(); (err == nil) != ok {
			t.Errorf("Check(%q) = %v", pattern, err)
		}
	}
	if (Rule{Pattern: "github.com"}).Check() == nil {
		t.Error("a rule with no email passed")
	}
}
