package git

import (
	"context"
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
)

// PushOutput returns what the remote printed, where a host puts a link to
// create a merge request / pull request.
func PushOutput(ctx context.Context, repoPath string) (string, error) {
	result, err := gitexec.RunIn(ctx, repoPath, "push")
	return result.Stderr, err
}

func PushSetUpstreamOutput(ctx context.Context, repoPath, remote, branch string) (string, error) {
	result, err := gitexec.RunIn(ctx, repoPath, "push", "--set-upstream", remote, branch)
	return result.Stderr, err
}

func PushTags(ctx context.Context, repoPath, remote string) error {
	_, err := gitexec.RunIn(ctx, repoPath, "push", remote, "--tags")
	return err
}

// ForcePush uses --force-with-lease so it can't discard commits pushed by
// someone else since the last fetch.
func ForcePush(ctx context.Context, repoPath, remote, branch string) error {
	_, err := gitexec.RunIn(ctx, repoPath, "push", "--force-with-lease", remote, branch)
	return err
}

// ForcePushUpstream force-pushes the current branch to exactly its configured
// upstream, which can have a different name from the local branch and sit on a
// remote whose name contains slashes. Like ForcePush it uses --force-with-lease.
func ForcePushUpstream(ctx context.Context, repoPath string) error {
	return ForcePushUpstreamOver(ctx, repoPath, "")
}

// ForcePushUpstreamOver is ForcePushUpstream refused unless the remote branch
// is at expected, such as the commit a preview was read from. A fetch after it
// moves the remote-tracking ref, which the lease would otherwise take as agreed.
func ForcePushUpstreamOver(ctx context.Context, repoPath, expected string) error {
	head, err := gitexec.RunIn(ctx, repoPath, "symbolic-ref", "-q", "HEAD")
	if err != nil {
		return &gitexec.AppError{Message: "Check out a branch to force-push it."}
	}
	upstream, err := gitexec.RunIn(ctx, repoPath, "for-each-ref",
		"--format=%(upstream:remotename)%09%(upstream:remoteref)", strings.TrimSpace(head.Stdout))
	if err != nil {
		return err
	}
	remote, remoteRef, _ := strings.Cut(strings.TrimSpace(upstream.Stdout), "\t")
	// "." is a local branch tracking another local branch, not a remote.
	if remote == "" || remote == "." || remoteRef == "" {
		return &gitexec.AppError{Message: "No upstream configured to force-push to."}
	}
	lease := "--force-with-lease"
	if expected != "" {
		lease += "=" + remoteRef + ":" + expected
	}
	_, err = gitexec.RunIn(ctx, repoPath, "push", lease, remote, "HEAD:"+remoteRef)
	return err
}

// DeleteRemoteBranch pushes the full ref, so a tag of the same name isn't
// deleted instead; git drops the matching remote-tracking branch itself.
func DeleteRemoteBranch(ctx context.Context, repoPath, remote, branch string) error {
	_, err := gitexec.RunIn(ctx, repoPath, "push", remote, "--delete", "refs/heads/"+branch)
	return err
}
