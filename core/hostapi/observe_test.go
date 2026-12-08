package hostapi

import (
	"context"
	"testing"

	"github.com/gspeager/current-client/core/hostapi/hostapitest"
)

func TestObserveSeesEachRequestThatReachedTheHost(t *testing.T) {
	isolateGitConfig(t)
	site := hostapitest.NewSite(t, map[string]string{"/api/projects": "[]"})
	host := Host{Name: "git.example.com", API: site.URL + "/api"}
	type seen struct {
		method, path string
		status       int
	}
	var got []seen
	client := New(Options{
		Enabled: enabledOnly(host.Name),
		Observe: func(_ context.Context, o Observed) {
			got = append(got, seen{o.Method, o.Path, o.Status})
		},
	})
	_, _ = client.Get(context.Background(), host, "projects", nil)
	_, _ = client.Get(context.Background(), host, "missing", nil)
	_, _ = client.Get(context.Background(), Host{Name: "off.example.com", API: site.URL + "/api"}, "projects", nil)

	want := []seen{{"GET", "/api/projects", 200}, {"GET", "/api/missing", 404}}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("observed %+v, want %+v", got, want)
	}
}
