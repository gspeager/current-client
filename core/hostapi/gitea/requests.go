package gitea

import (
	"context"
	"net/url"

	"github.com/gspeager/current-client/core/hostapi"
)

// Every request names the token scope it needs, which a refusal reports.
// Pull requests, commit statuses, branches and releases are the
// repository's; issues and labels have their own scope.
const (
	repoRead   = "read:repository"
	repoWrite  = "write:repository"
	issueRead  = "read:issue"
	issueWrite = "write:issue"
	userRead   = "read:user"
)

// pageSize is the most a Gitea or Forgejo server returns by default.
const pageSize = "50"

func (p *Provider) get(ctx context.Context, scope, path string, query url.Values, out any) error {
	return hostapi.WithScope(p.client.GetJSON(ctx, p.host, path, query, out), scope)
}

func (p *Provider) post(ctx context.Context, scope, path string, body, out any) error {
	return hostapi.WithScope(p.client.PostJSON(ctx, p.host, path, body, out), scope)
}

func (p *Provider) send(ctx context.Context, scope, method, path string, body, out any) error {
	return hostapi.WithScope(p.client.RequestJSON(ctx, p.host, method, path, body, out), scope)
}

func getAll[T any](ctx context.Context, p *Provider, scope, path string, query url.Values) ([]T, bool, error) {
	query.Set("limit", pageSize)
	items, truncated, err := hostapi.GetAll[T](ctx, p.client, p.host, path, query)
	return items, truncated, hostapi.WithScope(err, scope)
}

func getPage[T any](ctx context.Context, p *Provider, scope, path string, query url.Values) ([]T, bool, error) {
	query.Set("limit", pageSize)
	items, more, err := hostapi.GetPage[T](ctx, p.client, p.host, path, query)
	return items, more, hostapi.WithScope(err, scope)
}
