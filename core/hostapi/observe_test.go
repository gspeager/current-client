package hostapi

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/hostapi/hostapitest"
)

func TestObserveSeesEachRequestThatReachedTheHost(t *testing.T) {
	isolateGitConfig(t)
	site := hostapitest.NewSite(t, map[string]string{"/api/projects": "[]"})
	host := Host{Name: "git.example.com", API: site.URL + "/api"}
	type seen struct {
		address, method, path string
		status                int
		failed                bool
	}
	var got []seen
	client := New(Options{
		Enabled: enabledOnly(host.Name),
		Observe: func(_ context.Context, o Observed) {
			got = append(got, seen{o.Address, o.Method, o.Path, o.Status, o.Err != nil})
		},
	})
	_, _ = client.Get(context.Background(), host, "projects", nil)
	_, _ = client.Get(context.Background(), host, "missing", nil)
	_, _ = client.Get(context.Background(), Host{Name: "off.example.com", API: site.URL + "/api"}, "projects", nil)
	down := Host{Name: host.Name, API: "http://127.0.0.1:1/api"}
	_, _ = client.Get(context.Background(), down, "projects", nil)

	address := strings.TrimPrefix(site.URL, "http://")
	want := []seen{
		{address, "GET", "/api/projects", 200, false},
		{address, "GET", "/api/missing", 404, false},
		{"127.0.0.1:1", "GET", "/api/projects", 0, true},
	}
	if !slices.Equal(got, want) {
		t.Fatalf("observed %+v, want %+v", got, want)
	}
}

func TestAGateRefusesARequestBeforeTokensOrTheHost(t *testing.T) {
	isolateGitConfig(t)
	site := hostapitest.NewSite(t, map[string]string{"/api/projects": "[]"})
	host := Host{Name: "git.example.com", API: site.URL + "/api"}
	refusal := errors.New("refused")
	var observed []error
	client := New(Options{
		Enabled: enabledOnly(host.Name),
		Tokens:  tokenSourceFunc(func(string) string { t.Fatal("a token was asked for"); return "" }),
		Gate:    func(context.Context, Host) error { return refusal },
		Observe: func(_ context.Context, o Observed) { observed = append(observed, o.Err) },
	})
	if _, err := client.Get(context.Background(), host, "projects", nil); !errors.Is(err, refusal) {
		t.Fatalf("err = %v", err)
	}
	if len(observed) != 1 || observed[0] != refusal || len(site.Requests()) != 0 {
		t.Fatalf("observed %v, %d requests", observed, len(site.Requests()))
	}
}
