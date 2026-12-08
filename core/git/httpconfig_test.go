package git

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestHTTPConfigForMatchesGitsURLRules(t *testing.T) {
	home := gittest.Home(t)
	config := `[http "https://gitlab.example.com"]
	sslCAInfo = /etc/ssl/corp.pem
	proxy = http://proxy.example.com:3128
[http "https://gitlab.example.com:8443"]
	sslVerify = false
[http]
	sslCAPath = /etc/ssl/certs
`
	if err := os.WriteFile(filepath.Join(home, ".gitconfig"), []byte(config), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_SSL_CAINFO", "")
	t.Setenv("GIT_SSL_NO_VERIFY", "")

	tests := []struct {
		url  string
		want HTTPConfig
	}{
		{"https://gitlab.example.com/api/v4", HTTPConfig{CAInfo: "/etc/ssl/corp.pem", CAPath: "/etc/ssl/certs", Proxy: "http://proxy.example.com:3128", SSLVerify: true}},
		{"https://gitlab.example.com:8443/api/v4", HTTPConfig{CAPath: "/etc/ssl/certs", SSLVerify: false}},
		{"https://api.github.com", HTTPConfig{CAPath: "/etc/ssl/certs", SSLVerify: true}},
	}
	for _, tt := range tests {
		got, err := HTTPConfigFor(context.Background(), "", tt.url)
		if err != nil || got != tt.want {
			t.Errorf("HTTPConfigFor(%q) = %+v, %v; want %+v", tt.url, got, err, tt.want)
		}
	}

	t.Setenv("GIT_SSL_NO_VERIFY", "1")
	if got, _ := HTTPConfigFor(context.Background(), "", "https://api.github.com"); got.SSLVerify {
		t.Error("GIT_SSL_NO_VERIFY wasn't honored")
	}
}

func TestParseHTTPConfigBooleans(t *testing.T) {
	for value, want := range map[string]bool{"true": true, "yes": true, "1": true, "false": false, "off": false, "no": false, "0": false} {
		if got := parseHTTPConfig("http.sslverify\n" + value).SSLVerify; got != want {
			t.Errorf("sslverify=%s parsed as %v", value, got)
		}
	}
}

func TestSSLVerifyOffNamesWhereGitStopsCheckingCertificates(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.Run(t, dir, "config", "http.https://git.example.com/.sslVerify", "false")
	ctx := context.Background()

	if got := SSLVerifyOff(ctx, dir, "https://git.example.com/a.git"); got != "http.sslVerify is false in the local config" {
		t.Fatalf("matching URL = %q", got)
	}
	for _, url := range []string{"https://other.example.com/a.git", "http://git.example.com/a.git", "git@git.example.com:a.git"} {
		if got := SSLVerifyOff(ctx, dir, url); got != "" {
			t.Errorf("%s = %q", url, got)
		}
	}
	t.Setenv("GIT_SSL_NO_VERIFY", "1")
	if got := SSLVerifyOff(ctx, dir, "https://other.example.com/a.git"); got != "GIT_SSL_NO_VERIFY is set" {
		t.Fatalf("GIT_SSL_NO_VERIFY = %q", got)
	}
}
