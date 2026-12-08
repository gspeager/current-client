package ledger

import (
	"context"
	"errors"
	"fmt"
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
		Action:      gitexec.RedactSecrets("git " + strings.Join(cmd.Args, " ")),
		Outcome:     gitOutcome(ctx, result, err),
	}, true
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
	var positional []string
	for _, arg := range args {
		if !strings.HasPrefix(arg, "-") {
			positional = append(positional, arg)
		}
	}
	if sub == "clone" && len(positional) > 0 {
		return gitexec.RedactSecrets(positional[0])
	}
	if sub == "submodule" {
		return "The submodules' remotes"
	}
	remotes, _ := git.ListRemotes(ctx, dir)
	address := func(r git.Remote) string {
		if sub == "push" && r.PushURL != "" {
			return gitexec.RedactSecrets(r.PushURL)
		}
		return gitexec.RedactSecrets(r.FetchURL)
	}
	if slices.Contains(args, "--all") {
		addresses := make([]string, 0, len(remotes))
		for _, r := range remotes {
			addresses = append(addresses, address(r))
		}
		return strings.Join(addresses, ", ")
	}
	name := ""
	if len(positional) > 0 {
		name = positional[0]
	} else if status, err := git.CurrentBranchStatus(ctx, dir); err == nil && status.Upstream != "" {
		name = longestRemotePrefix(remotes, status.Upstream)
	}
	if name == "" {
		name = "origin"
	}
	for _, r := range remotes {
		if r.Name == name {
			return address(r)
		}
	}
	return gitexec.RedactSecrets(name)
}

// longestRemotePrefix names the remote of "origin/main", or of a branch on a
// remote whose own name has a slash.
func longestRemotePrefix(remotes []git.Remote, upstream string) string {
	best := ""
	for _, r := range remotes {
		if strings.HasPrefix(upstream, r.Name+"/") && len(r.Name) > len(best) {
			best = r.Name
		}
	}
	return best
}

func gitOutcome(ctx context.Context, result gitexec.Result, err error) string {
	switch {
	case errors.Is(err, context.Canceled) || ctx.Err() != nil:
		return "Stopped"
	case err != nil:
		return "Failed"
	case result.ExitCode != 0:
		return fmt.Sprintf("Failed, exit %d", result.ExitCode)
	}
	return "Done"
}
