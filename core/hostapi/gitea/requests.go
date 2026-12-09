package gitea

import (
	"context"
	"net/url"
	"strconv"

	"github.com/gspeager/current-client/core/hostapi"
)

// Every request names the token scope it needs, which a refusal reports.
// Pull requests, commit statuses, branches and releases are the
// repository's; issues and a repository's labels have their own scope, and
// an organization's labels need read:organization.
const (
	repoRead   = "read:repository"
	repoWrite  = "write:repository"
	issueRead  = "read:issue"
	issueWrite = "write:issue"
	userRead   = "read:user"
	orgRead    = "read:organization"
)

// pageSize is the most a Gitea or Forgejo server returns by default.
const pageSize = "50"

// maxCountedPages bounds getCounted, as the client's page cap bounds getAll.
const maxCountedPages = 10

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

// getCounted reads every page of a list that sends its length in
// X-Total-Count and no Link header, as labels and reviews do.
func getCounted[T any](ctx context.Context, p *Provider, scope, path string) ([]T, error) {
	var all []T
	for page := 1; page <= maxCountedPages; page++ {
		resp, err := p.client.Get(ctx, p.host, path, url.Values{"limit": {pageSize}, "page": {strconv.Itoa(page)}})
		if err != nil {
			return nil, hostapi.WithScope(err, scope)
		}
		var items []T
		if err := hostapi.DecodeJSON(resp, &items); err != nil {
			return nil, err
		}
		all = append(all, items...)
		total, _ := strconv.Atoi(resp.Header.Get("X-Total-Count"))
		if len(items) == 0 || len(all) >= total {
			break
		}
	}
	return all, nil
}

func getPage[T any](ctx context.Context, p *Provider, scope, path string, query url.Values) ([]T, bool, error) {
	query.Set("limit", pageSize)
	items, more, err := hostapi.GetPage[T](ctx, p.client, p.host, path, query)
	return items, more, hostapi.WithScope(err, scope)
}
