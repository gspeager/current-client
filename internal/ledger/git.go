package ledger

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
)

// GitEntry is the entry for a Git command that can contact a remote; false
// for every other command.
func GitEntry(ctx context.Context, cmd gitexec.Command, result gitexec.Result, err error) (Entry, bool) {
	sub, rest, ok := networkCommand(cmd.Args)
	if !ok {
		return Entry{}, false
	}
	return Entry{
		Kind:        Git,
		Destination: destination(context.WithoutCancel(ctx), cmd.Dir, sub, rest),
		Action:      mask("git " + strings.Join(cmd.Args, " ")),
		Outcome:     gitOutcome(ctx, result, err),
	}, true
}

// Reaches is the addresses a Git command can contact, as Git has them; false
// for one that contacts none. A submodule update's are its submodules',
// which it doesn't name, so they're nil.
func Reaches(ctx context.Context, cmd gitexec.Command) ([]string, bool) {
	sub, rest, ok := networkCommand(cmd.Args)
	if !ok {
		return nil, false
	}
	return addresses(ctx, cmd.Dir, sub, rest), true
}

// networkCommand skips Git's own options (-c key=value, -C dir) and returns
// the subcommand and its arguments when it can reach a remote.
func networkCommand(args []string) (sub string, rest []string, ok bool) {
	for len(args) > 0 && strings.HasPrefix(args[0], "-") {
		if args[0] == "-c" || args[0] == "-C" {
			args = args[1:]
		}
		args = args[1:]
	}
	if len(args) == 0 {
		return "", nil, false
	}
	sub, rest = args[0], args[1:]
	switch sub {
	case "fetch", "pull", "push", "clone", "ls-remote":
		return sub, rest, true
	case "remote":
		return sub, rest[min(1, len(rest)):], len(rest) > 0 && slices.Contains([]string{"update", "prune", "show"}, rest[0])
	case "submodule":
		return sub, rest, len(rest) > 0 && rest[0] == "update" && !slices.Contains(rest, "--no-fetch")
	case "lfs":
		return sub, rest[min(1, len(rest)):], len(rest) > 0 && slices.Contains([]string{"fetch", "pull", "push"}, rest[0])
	}
	return "", nil, false
}

func destination(ctx context.Context, dir, sub string, args []string) string {
	if sub == "submodule" {
		return "The submodules' remotes"
	}
	found := addresses(ctx, dir, sub, args)
	for i, address := range found {
		found[i] = mask(address)
	}
	return strings.Join(found, ", ")
}

func addresses(ctx context.Context, dir, sub string, args []string) []string {
	var positional []string
	for _, arg := range args {
		if !strings.HasPrefix(arg, "-") {
			positional = append(positional, arg)
		}
	}
	if sub == "clone" {
		return positional[:min(1, len(positional))]
	}
	if sub == "submodule" {
		return nil
	}
	remotes, _ := git.ListRemotes(ctx, dir)
	address := func(r git.Remote) string {
		if sub == "push" && r.PushURL != "" {
			return r.PushURL
		}
		return r.FetchURL
	}
	// fetch --all and remote update reach every remote; push --all means
	// every branch.
	if (sub == "remote" && len(positional) == 0) || ((sub == "fetch" || sub == "pull") && slices.Contains(args, "--all")) {
		all := make([]string, 0, len(remotes))
		for _, r := range remotes {
			all = append(all, address(r))
		}
		return all
	}
	name := ""
	if len(positional) > 0 {
		name = positional[0]
	} else {
		name = branchRemote(ctx, dir, sub == "push")
	}
	for _, r := range remotes {
		if r.Name == name {
			return []string{address(r)}
		}
	}
	return []string{name}
}

// branchRemote is the remote the current branch fetches from, or for a push
// the one it pushes to (pushRemote, remote.pushDefault), else origin.
func branchRemote(ctx context.Context, dir string, push bool) string {
	field := "%(upstream:remotename)"
	if push {
		field = "%(push:remotename)"
	}
	if head, err := gitexec.RunIn(ctx, dir, "symbolic-ref", "-q", "HEAD"); err == nil {
		if out, err := gitexec.RunIn(ctx, dir, "for-each-ref", "--format="+field, strings.TrimSpace(head.Stdout)); err == nil {
			if name := strings.TrimSpace(out.Stdout); name != "" {
				return name
			}
		}
	}
	return "origin"
}

var queryPattern = regexp.MustCompile(`(\w+://[^\s?]+)\?\S*`)

// mask hides a URL's sign-in, tokens and its query, which can carry a key.
func mask(text string) string {
	return queryPattern.ReplaceAllString(gitexec.RedactSecrets(text), "${1}?"+gitexec.RedactedSecret)
}

// Blocked is a connection refused before it was made, whose entry says so.
type Blocked struct{ Message string }

func (b *Blocked) Error() string { return b.Message }

// IsBlocked is err, or what it wraps, a Blocked.
func IsBlocked(err error) bool {
	var blocked *Blocked
	return errors.As(err, &blocked)
}

func gitOutcome(ctx context.Context, result gitexec.Result, err error) string {
	switch {
	case IsBlocked(err):
		return "Blocked"
	case errors.Is(err, context.Canceled) || ctx.Err() != nil:
		return "Stopped"
	case err != nil:
		return "Failed"
	case result.ExitCode != 0:
		return fmt.Sprintf("Failed, exit %d", result.ExitCode)
	}
	return "Done"
}
