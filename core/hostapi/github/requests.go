package github

import (
	"context"
	"net/url"

	"github.com/gspeager/current-client/core/hostapi"
)

// Every request names what it needs, which a refusal reports: a classic
// token's scope, or a fine-grained token's permission, per GitHub's
// "Permissions required for fine-grained personal access tokens".
type access struct{ scope, permission string }

func repoAccess(permission string) access { return access{"repo", permission} }

var (
	pullsRead       = repoAccess("read access to Pull requests")
	pullsWrite      = repoAccess("write access to Pull requests")
	checksRead      = repoAccess("read access to Checks")
	statusesRead    = repoAccess("read access to Commit statuses")
	actionsRead     = repoAccess("read access to Actions")
	actionsWrite    = repoAccess("write access to Actions")
	deploymentsRead = repoAccess("read access to Deployments")
	issuesRead      = repoAccess("read access to Issues")
	issuesWrite     = repoAccess("write access to Issues")
	contentsRead    = repoAccess("read access to Contents")
	contentsWrite   = repoAccess("write access to Contents")
	metadataRead    = repoAccess("read access to Metadata")
)

func refused(err error, need access) error {
	return hostapi.WithPermission(err, need.scope, need.permission)
}

func (p *Provider) get(ctx context.Context, need access, path string, query url.Values, out any) error {
	return refused(p.client.GetJSON(ctx, p.host, path, query, out), need)
}

// getBody is a response read as it is, such as a job's log.
func (p *Provider) getBody(ctx context.Context, need access, path string, query url.Values) (*hostapi.Response, error) {
	resp, err := p.client.Get(ctx, p.host, path, query)
	return resp, refused(err, need)
}

func (p *Provider) post(ctx context.Context, need access, path string, body, out any) error {
	return refused(p.client.PostJSON(ctx, p.host, path, body, out), need)
}

func (p *Provider) send(ctx context.Context, need access, method, path string, body, out any) error {
	return refused(p.client.RequestJSON(ctx, p.host, method, path, body, out), need)
}

func getAll[T any](ctx context.Context, p *Provider, need access, path string, query url.Values) ([]T, bool, error) {
	items, truncated, err := hostapi.GetAll[T](ctx, p.client, p.host, path, query)
	return items, truncated, refused(err, need)
}

func getPage[T any](ctx context.Context, p *Provider, need access, path string, query url.Values) ([]T, bool, error) {
	items, more, err := hostapi.GetPage[T](ctx, p.client, p.host, path, query)
	return items, more, refused(err, need)
}
