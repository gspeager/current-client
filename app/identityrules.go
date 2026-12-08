package app

import (
	"cmp"
	"context"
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

func remoteURLs(ctx context.Context, repoPath string) []string {
	remotes, _ := git.ListRemotes(ctx, repoPath)
	var urls []string
	for _, r := range remotes {
		urls = append(urls, r.FetchURL, r.PushURL)
	}
	return urls
}

var unsafeFileName = regexp.MustCompile(`[^a-z0-9.-]+`)

// identityRuleFile is the file a written rule's identity is kept in, beside
// the settings file.
func identityRuleFile(rule identity.Rule) (string, error) {
	settings, err := config.DefaultPath()
	if err != nil {
		return "", err
	}
	return filepath.Join(filepath.Dir(settings), "identities", unsafeFileName.ReplaceAllString(rule.Pattern, "-")+".gitconfig"), nil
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
		urls[repo] = remoteURLs(ctx, repo)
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
	if err := rule.Check(); err != nil {
		return &gitexec.AppError{Message: err.Error()}
	}
	return updateConfigErr(func(cfg *config.Config) error {
		if slices.ContainsFunc(cfg.IdentityRules, func(r config.IdentityRule) bool { return r.Pattern == rule.Pattern }) {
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
		file, err := identityRuleFile(rule.Rule)
		if err != nil {
			return err
		}
		if err := git.RemoveIdentityRule(context.Background(), rule.Rule, file); err != nil {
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
	return git.IdentityRuleLines(rule.Rule, file), nil
}

func (s *IdentityService) WriteIdentityRule(pattern string) error {
	ctx := context.Background()
	rule, err := findIdentityRule(pattern)
	if err != nil || rule.Written {
		return err
	}
	if !git.IdentityIncludesSupported(ctx) {
		return &gitexec.AppError{Message: "Writing a rule to Git needs Git 2.36 or later."}
	}
	file, err := identityRuleFile(rule.Rule)
	if err != nil {
		return err
	}
	if err := git.WriteIdentityRule(ctx, rule.Rule, file); err != nil {
		return err
	}
	return updateConfig(func(cfg *config.Config) {
		for i := range cfg.IdentityRules {
			if cfg.IdentityRules[i].Pattern == pattern {
				cfg.IdentityRules[i].Written = true
			}
		}
	})
}

// CommitIdentity is nil unless a rule matches the repository's remotes and
// a commit made now would carry another email.
func (s *IdentityService) CommitIdentity(repoPath string) *CommitIdentityInfo {
	ctx := context.Background()
	rule, ok := identity.RuleFor(identityRules(), remoteURLs(ctx, repoPath))
	if !ok {
		return nil
	}
	current := git.CommitEmail(ctx, repoPath)
	if strings.EqualFold(current, rule.Email) {
		return nil
	}
	return &CommitIdentityInfo{Rule: rule, Current: current}
}

// UseIdentityRule sets the repository's own user.email, and user.name when
// the rule has one, to the rule's.
func (s *IdentityService) UseIdentityRule(repoPath, pattern string) error {
	rule, err := findIdentityRule(pattern)
	if err != nil {
		return err
	}
	ctx := context.Background()
	return git.SetRepoUser(ctx, repoPath, cmp.Or(rule.Name, git.CurrentUser(ctx, repoPath).Name), rule.Email)
}
