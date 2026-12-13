package git

import (
	"context"
	"errors"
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

// writeIdentityRule writes the rule's identity to writeTo, and includes
// file, where it will be, from the config scope.
func writeIdentityRule(ctx context.Context, rule identity.Rule, file, writeTo string, scope ...string) error {
	if err := os.MkdirAll(filepath.Dir(writeTo), 0o755); err != nil {
		return err
	}
	settings := [][2]string{{"user.email", rule.Email}}
	if rule.Name != "" {
		settings = append(settings, [2]string{"user.name", rule.Name})
	}
	for _, kv := range settings {
		if _, err := gitexec.RunIn(ctx, "", "config", "--file", writeTo, kv[0], kv[1]); err != nil {
			return err
		}
	}
	for _, pattern := range rule.GitURLPatterns() {
		if _, err := gitexec.RunIn(ctx, "", append(append([]string{"config"}, scope...), "--add", identityIncludeKey(pattern), file)...); err != nil {
			return err
		}
	}
	return nil
}

// IdentityRuleLines is what WriteIdentityRule adds to Git's global config,
// then the file it includes, as Git writes them.
func IdentityRuleLines(ctx context.Context, rule identity.Rule, file string) (string, error) {
	dir, err := os.MkdirTemp("", "identity-rule-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	global, included := filepath.Join(dir, "global"), filepath.Join(dir, "included")
	if err := writeIdentityRule(ctx, rule, file, included, "--file", global); err != nil {
		return "", err
	}
	globalLines, err := os.ReadFile(global)
	if err != nil {
		return "", err
	}
	includedLines, err := os.ReadFile(included)
	if err != nil {
		return "", err
	}
	return string(globalLines) + "\n# " + file + "\n" + string(includedLines), nil
}

// WriteIdentityRule writes the rule's name and email to file, and includes
// file from Git's global config for each remote address the rule matches.
// A write that fails partway is taken out again.
func WriteIdentityRule(ctx context.Context, rule identity.Rule, file string) error {
	if err := writeIdentityRule(ctx, rule, file, file, "--global"); err != nil {
		_ = RemoveIdentityRule(ctx, rule, file)
		return err
	}
	return nil
}

// RemoveIdentityRule takes out what WriteIdentityRule wrote.
func RemoveIdentityRule(ctx context.Context, rule identity.Rule, file string) error {
	for _, pattern := range rule.GitURLPatterns() {
		key := identityIncludeKey(pattern)
		// -z, so the file's path comes as it is: without it, Git quotes and escapes
		// a path with a backslash or a letter outside ASCII, as Windows paths have.
		origin, _ := gitexec.Run(ctx, gitexec.Command{Args: []string{"config", "--global", "--show-origin", "-z", "--get-all", key}})
		result, err := gitexec.Run(ctx, gitexec.Command{Args: []string{"config", "--global", "--fixed-value", "--unset-all", key, file}})
		if err != nil {
			return err
		}
		// 5 is a key that isn't set.
		if result.ExitCode != 0 && result.ExitCode != 5 {
			return gitexec.WrapResult(result)
		}
		configFile, _, _ := strings.Cut(strings.TrimPrefix(origin.Stdout, "file:"), "\x00")
		if result.ExitCode == 0 && emptySection(configFile, `[includeIf "hasconfig:remote.*.url:`+pattern+`"]`) {
			_, _ = gitexec.Run(ctx, gitexec.Command{Args: []string{"config", "--global", "--remove-section", strings.TrimSuffix(key, ".path")}})
		}
	}
	if err := os.Remove(file); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// emptySection says configFile has header with nothing under it, which Git
// leaves when a comment comes just before it, in case the comment is the
// section's. One with a comment of its own under it is the user's.
func emptySection(configFile, header string) bool {
	data, err := os.ReadFile(configFile)
	if err != nil {
		return false
	}
	lines := strings.Split(strings.TrimRight(string(data), "\n"), "\n")
	i := slices.IndexFunc(lines, func(line string) bool { return strings.TrimSpace(line) == header })
	return i >= 0 && (i == len(lines)-1 || strings.HasPrefix(strings.TrimSpace(lines[i+1]), "["))
}
