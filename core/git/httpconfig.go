package git

import (
	"context"
	"net/url"
	"os"
	"strings"

	"github.com/gspeager/current-client/core/gitexec"
)

// HTTPConfig is what Git itself would use for an HTTPS URL: the http.*
// settings that match it, with Git's environment overrides applied.
type HTTPConfig struct {
	CAInfo    string
	CAPath    string
	Proxy     string
	SSLVerify bool
}

// HTTPConfigFor reads `git config --get-urlmatch http <url>` from the global
// and system configuration; repoPath may be empty.
func HTTPConfigFor(ctx context.Context, repoPath, rawURL string) (HTTPConfig, error) {
	result, err := gitexec.Run(ctx, gitexec.Command{
		Dir:  repoPath,
		Args: []string{"config", "-z", "--get-urlmatch", "http", rawURL},
	})
	if err != nil {
		return HTTPConfig{}, err
	}
	cfg := parseHTTPConfig(result.Stdout)
	if v := os.Getenv("GIT_SSL_CAINFO"); v != "" {
		cfg.CAInfo = v
	}
	if v := os.Getenv("GIT_SSL_CAPATH"); v != "" {
		cfg.CAPath = v
	}
	if sslNoVerifyEnv() {
		cfg.SSLVerify = false
	}
	return cfg, nil
}

func parseHTTPConfig(output string) HTTPConfig {
	cfg := HTTPConfig{SSLVerify: true}
	for _, record := range strings.Split(output, "\x00") {
		key, value, _ := strings.Cut(record, "\n")
		switch key {
		case "http.sslcainfo":
			cfg.CAInfo = value
		case "http.sslcapath":
			cfg.CAPath = value
		case "http.proxy":
			cfg.Proxy = value
		case "http.sslverify":
			cfg.SSLVerify = gitBool(value)
		}
	}
	return cfg
}

func gitBool(value string) bool {
	switch strings.ToLower(value) {
	case "false", "no", "off", "0", "":
		return false
	}
	return true
}

// Git skips certificate checks when GIT_SSL_NO_VERIFY is set at all, even to "" or 0.
func sslNoVerifyEnv() bool {
	_, set := os.LookupEnv("GIT_SSL_NO_VERIFY")
	return set
}

// SSLVerifyOff names what tells Git not to check the certificate of an https
// URL's server, such as "http.sslVerify is false in the global config", or ""
// when Git checks it.
func SSLVerifyOff(ctx context.Context, repoPath, rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil || !strings.EqualFold(u.Scheme, "https") {
		return ""
	}
	if sslNoVerifyEnv() {
		return "GIT_SSL_NO_VERIFY is set"
	}
	// The user name can select http.<url> settings; a password never does, and
	// would show in the process list.
	if name := u.User.Username(); gitexec.RedactSecrets(name) != name {
		u.User = nil
	} else if u.User != nil {
		u.User = url.User(name)
	}
	lookup := func(args ...string) gitexec.Result {
		result, _ := gitexec.Run(ctx, gitexec.Command{
			Dir:  repoPath,
			Args: append(append([]string{"config", "--type=bool"}, args...), "--get-urlmatch", "http.sslVerify", u.String()),
		})
		return result
	}
	result := lookup("--show-scope")
	scope, value, _ := strings.Cut(strings.TrimSpace(result.Stdout), "\t")
	// --show-scope is Git 2.26.
	if result.ExitCode > 1 {
		result = lookup()
		scope, value = "", strings.TrimSpace(result.Stdout)
	}
	switch {
	case result.ExitCode != 0 || value != "false":
		return ""
	case scope == "":
		return "http.sslVerify is false in Git's config"
	case scope == "command":
		return "http.sslVerify is false on Git's command line"
	}
	return "http.sslVerify is false in the " + scope + " config"
}
