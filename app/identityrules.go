package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/identity"
	"github.com/gspeager/current-client/internal/config"
)

type IdentityRuleInfo struct {
	identity.Rule
	Written bool `json:"written"`
	// Repos are the repositories asked about whose remotes it matches.
	Repos []string `json:"repos"`
}

type IdentityRulesInfo struct {
	Rules []IdentityRuleInfo `json:"rules"`
	// GitIncludes is false on a Git before 2.36, which can't apply a rule itself.
	GitIncludes bool `json:"gitIncludes"`
}

// CommitIdentityInfo is a rule the repository's remotes match, and the email
// a commit would carry instead of the rule's.
type CommitIdentityInfo struct {
	identity.Rule
	Current string `json:"current"`
}

func identityRules() []identity.Rule {
	return mapSlice(configOrDefault().IdentityRules, func(r config.IdentityRule) identity.Rule { return r.Rule })
}

var unsafeFileName = regexp.MustCompile(`[^a-z0-9.-]+`)

// identityRuleFile is the file a written rule's identity is kept in, beside
// the settings file, named for its pattern and unique to it.
func identityRuleFile(rule identity.Rule) (string, error) {
	settings, err := config.DefaultPath()
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256([]byte(rule.Pattern))
	name := unsafeFileName.ReplaceAllString(strings.ToLower(rule.Pattern), "-") + "-" + hex.EncodeToString(sum[:4]) + ".gitconfig"
	return filepath.Join(filepath.Dir(settings), "identities", name), nil
}

func findIdentityRule(pattern string) (config.IdentityRule, error) {
	rules := configOrDefault().IdentityRules
	i := slices.IndexFunc(rules, func(r config.IdentityRule) bool { return r.Pattern == pattern })
	if i < 0 {
		return config.IdentityRule{}, &gitexec.AppError{Message: "No such identity rule."}
	}
	return rules[i], nil
}

func (s *IdentityService) IdentityRules(repoPaths []string) IdentityRulesInfo {
	ctx := context.Background()
	urls := map[string][]string{}
	for _, repo := range repoPaths {
		urls[repo] = git.RemoteConfigURLs(ctx, repo)
	}
	rules := mapSlice(configOrDefault().IdentityRules, func(r config.IdentityRule) IdentityRuleInfo {
		info := IdentityRuleInfo{Rule: r.Rule, Written: r.Written, Repos: []string{}}
		for _, repo := range repoPaths {
			if _, ok := identity.RuleFor([]identity.Rule{r.Rule}, urls[repo]); ok {
				info.Repos = append(info.Repos, repo)
			}
		}
		return info
	})
	return IdentityRulesInfo{Rules: rules, GitIncludes: git.IdentityIncludesSupported(ctx)}
}

func (s *IdentityService) AddIdentityRule(rule identity.Rule) error {
	rule = rule.Trimmed()
	if err := rule.Check(); err != nil {
		return &gitexec.AppError{Message: err.Error()}
	}
	return updateConfigErr(func(cfg *config.Config) error {
		if slices.ContainsFunc(cfg.IdentityRules, func(r config.IdentityRule) bool { return strings.EqualFold(r.Pattern, rule.Pattern) }) {
			return &gitexec.AppError{Message: "A rule for " + rule.Pattern + " already exists."}
		}
		cfg.IdentityRules = append(cfg.IdentityRules, config.IdentityRule{Rule: rule})
		return nil
	})
}

// RemoveIdentityRule also takes out what writing it to Git added.
func (s *IdentityService) RemoveIdentityRule(pattern string) error {
	rule, err := findIdentityRule(pattern)
	if err != nil {
		return err
	}
	if rule.Written {
		if err := applyIdentityRule(context.Background(), rule.Rule, git.RemoveIdentityRule); err != nil {
			return err
		}
	}
	return updateConfig(func(cfg *config.Config) {
		cfg.IdentityRules = slices.DeleteFunc(cfg.IdentityRules, func(r config.IdentityRule) bool { return r.Pattern == pattern })
	})
}

// IdentityRuleLines is what WriteIdentityRule adds, to show before it does.
func (s *IdentityService) IdentityRuleLines(pattern string) (string, error) {
	rule, err := findIdentityRule(pattern)
	if err != nil {
		return "", err
	}
	file, err := identityRuleFile(rule.Rule)
	if err != nil {
		return "", err
	}
	return git.IdentityRuleLines(context.Background(), rule.Rule, file)
}

// WriteIdentityRule writes the rule to Git's global config, and rewrites the
// written rules after it in the list, so Git takes the later of two matching
// rules as the app does.
func (s *IdentityService) WriteIdentityRule(pattern string) error {
	ctx := context.Background()
	if !git.IdentityIncludesSupported(ctx) {
		return &gitexec.AppError{Message: "Writing a rule to Git needs Git 2.36 or later."}
	}
	rules := configOrDefault().IdentityRules
	i := slices.IndexFunc(rules, func(r config.IdentityRule) bool { return r.Pattern == pattern })
	if i < 0 || rules[i].Written {
		return nil
	}
	later := slices.DeleteFunc(slices.Clone(rules[i+1:]), func(r config.IdentityRule) bool { return !r.Written })
	for _, r := range later {
		if err := applyIdentityRule(ctx, r.Rule, git.RemoveIdentityRule); err != nil {
			return err
		}
	}
	for _, r := range append([]config.IdentityRule{rules[i]}, later...) {
		if err := applyIdentityRule(ctx, r.Rule, git.WriteIdentityRule); err != nil {
			return err
		}
	}
	return updateConfig(func(cfg *config.Config) {
		for i := range cfg.IdentityRules {
			if cfg.IdentityRules[i].Pattern == pattern {
				cfg.IdentityRules[i].Written = true
			}
		}
	})
}

func applyIdentityRule(ctx context.Context, rule identity.Rule, apply func(context.Context, identity.Rule, string) error) error {
	file, err := identityRuleFile(rule)
	if err != nil {
		return err
	}
	return apply(ctx, rule, file)
}

// CommitIdentity is nil unless a rule matches the repository's remotes and
// a commit made now would carry another email.
func (s *IdentityService) CommitIdentity(repoPath string) *CommitIdentityInfo {
	ctx := context.Background()
	rule, ok := identity.RuleFor(identityRules(), git.RemoteConfigURLs(ctx, repoPath))
	if !ok {
		return nil
	}
	current := git.CommitEmail(ctx, repoPath)
	if strings.EqualFold(current, rule.Email) {
		return nil
	}
	return &CommitIdentityInfo{Rule: rule, Current: current}
}

// UseIdentityRule makes the repository's commits carry the rule's email,
// and its name when it has one.
func (s *IdentityService) UseIdentityRule(repoPath, pattern string) error {
	rule, err := findIdentityRule(pattern)
	if err != nil {
		return err
	}
	ctx := context.Background()
	if err := git.SetRepoIdentity(ctx, repoPath, rule.Name, rule.Email); err != nil {
		return err
	}
	switch email := git.CommitEmail(ctx, repoPath); {
	case email == "":
		return &gitexec.AppError{Message: "Git has no name to commit with. Set one in Settings → Git."}
	case !strings.EqualFold(email, rule.Email):
		return &gitexec.AppError{Message: "Commits still carry " + email + ": GIT_AUTHOR_EMAIL overrides the repository's settings."}
	}
	return nil
}
