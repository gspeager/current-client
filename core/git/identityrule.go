package git

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/core/identity"
)

// IdentityIncludesSupported says Git reads includeIf "hasconfig:remote.*.url:",
// which it does from 2.36.
func IdentityIncludesSupported(ctx context.Context) bool {
	out, err := gitexec.RunIn(ctx, "", "version")
	return err == nil && gitexec.VersionAtLeast(strings.TrimPrefix(strings.TrimSpace(out.Stdout), "git version "), "2.36")
}

func identityIncludeKey(pattern string) string {
	return "includeIf.hasconfig:remote.*.url:" + pattern + ".path"
}

// IdentityRuleLines is what WriteIdentityRule adds to Git's global config,
// then the file it includes, as they'd read in each.
func IdentityRuleLines(rule identity.Rule, file string) string {
	var b strings.Builder
	for _, pattern := range rule.GitURLPatterns() {
		fmt.Fprintf(&b, "[includeIf \"hasconfig:remote.*.url:%s\"]\n\tpath = %s\n", pattern, file)
	}
	fmt.Fprintf(&b, "\n# %s\n[user]\n", file)
	if rule.Name != "" {
		fmt.Fprintf(&b, "\tname = %s\n", rule.Name)
	}
	fmt.Fprintf(&b, "\temail = %s\n", rule.Email)
	return b.String()
}

// WriteIdentityRule writes the rule's name and email to file, and includes
// file from Git's global config for each remote address the rule matches.
func WriteIdentityRule(ctx context.Context, rule identity.Rule, file string) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	settings := [][2]string{{"user.email", rule.Email}}
	if rule.Name != "" {
		settings = append(settings, [2]string{"user.name", rule.Name})
	}
	for _, kv := range settings {
		if _, err := gitexec.RunIn(ctx, "", "config", "--file", file, kv[0], kv[1]); err != nil {
			return err
		}
	}
	for _, pattern := range rule.GitURLPatterns() {
		if _, err := gitexec.RunIn(ctx, "", "config", "--global", "--add", identityIncludeKey(pattern), file); err != nil {
			return err
		}
	}
	return nil
}

// RemoveIdentityRule takes out what WriteIdentityRule wrote, and each
// section it leaves empty.
func RemoveIdentityRule(ctx context.Context, rule identity.Rule, file string) error {
	for _, pattern := range rule.GitURLPatterns() {
		key := identityIncludeKey(pattern)
		result, err := gitexec.Run(ctx, gitexec.Command{Args: []string{"config", "--global", "--fixed-value", "--unset-all", key, file}})
		// 5 is a key that isn't set.
		if err != nil || result.ExitCode != 0 && result.ExitCode != 5 {
			return gitexec.WrapResult(result)
		}
		if !globalKeysUnder(ctx, strings.TrimSuffix(key, ".path")) {
			_, _ = gitexec.Run(ctx, gitexec.Command{Args: []string{"config", "--global", "--remove-section", strings.TrimSuffix(key, ".path")}})
		}
	}
	if err := os.Remove(file); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// globalKeysUnder says whether Git's global config sets any key in section,
// which Git lists with the section name, not the subsection, lowercased.
func globalKeysUnder(ctx context.Context, section string) bool {
	out, err := gitexec.Run(ctx, gitexec.Command{Args: []string{"config", "--global", "--name-only", "--list"}})
	if err != nil {
		return false
	}
	name, sub, _ := strings.Cut(section, ".")
	prefix := strings.ToLower(name) + "." + sub + "."
	return slices.ContainsFunc(strings.Split(out.Stdout, "\n"), func(line string) bool { return strings.HasPrefix(line, prefix) })
}
