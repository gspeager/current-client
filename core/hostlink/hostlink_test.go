package hostlink

import (
	"runtime"
	"testing"
)

func TestParse(t *testing.T) {
	tests := []struct {
		url  string
		want Host
	}{
		{"https://github.com/owner/repo.git", Host{"https://github.com/", "owner/repo", GitHub}},
		{"https://github.com/owner/repo", Host{"https://github.com/", "owner/repo", GitHub}},
		{"https://github.com/owner/repo/", Host{"https://github.com/", "owner/repo", GitHub}},
		{"https://user:token@github.com/owner/repo.git", Host{"https://github.com/", "owner/repo", GitHub}},
		{"http://git.example.com:8080/owner/repo.git", Host{"http://git.example.com:8080/", "owner/repo", GitHub}},
		{"git@github.com:owner/repo.git", Host{"https://github.com/", "owner/repo", GitHub}},
		{"git@GitHub.com:owner/repo.git", Host{"https://github.com/", "owner/repo", GitHub}},
		{"ssh://git@github.com/owner/repo.git", Host{"https://github.com/", "owner/repo", GitHub}},
		{"ssh://git@gitlab.example.com:2222/group/sub/repo.git", Host{"https://gitlab.example.com/", "group/sub/repo", GitLab}},
		{"git@gitlab.com:group/sub/repo.git", Host{"https://gitlab.com/", "group/sub/repo", GitLab}},
		{"https://gitlab.com/owner/repo.git", Host{"https://gitlab.com/", "owner/repo", GitLab}},
		{"https://gitlab.example.com/owner/repo.git", Host{"https://gitlab.example.com/", "owner/repo", GitLab}},
		{"https://git.example.com/group/sub/repo.git", Host{"https://git.example.com/", "group/sub/repo", GitLab}},
		{"https://git.example.com/owner/repo.git", Host{"https://git.example.com/", "owner/repo", GitHub}},
		{"git://git.example.com/owner/repo.git", Host{"https://git.example.com/", "owner/repo", GitHub}},
		{"git+ssh://git@git.example.com/owner/repo.git", Host{"https://git.example.com/", "owner/repo", GitHub}},
		{"  git@github.com:owner/repo.git\n", Host{"https://github.com/", "owner/repo", GitHub}},
		{"git@codeberg.org:owner/repo.git", Host{"https://codeberg.org/", "owner/repo", Forgejo}},
		{"https://forgejo.example.com/owner/repo.git", Host{"https://forgejo.example.com/", "owner/repo", Forgejo}},
		{"ssh://git@gitea.example.com:2222/owner/repo.git", Host{"https://gitea.example.com/", "owner/repo", Gitea}},
	}
	for _, tt := range tests {
		got, ok := Parse(tt.url)
		if !ok || got != tt.want {
			t.Errorf("Parse(%q) = %+v, %v; want %+v", tt.url, got, ok, tt.want)
		}
	}
}

func TestParseRejectsWhatIsNotAHostedProject(t *testing.T) {
	for _, u := range []string{
		"",
		"/Users/me/repo.git",
		"../repo",
		"file:///Users/me/repo.git",
		`C:\repos\app`,
		"https://github.com/",
		"https://github.com/owner",
		"git@github.com:repo.git",
		"https://github.com/owner//repo",
		"ftp://example.com/owner/repo",
	} {
		if got, ok := Parse(u); ok {
			t.Errorf("Parse(%q) = %+v, want no host", u, got)
		}
	}
}

func TestLinks(t *testing.T) {
	tests := []struct {
		url  string
		want Links
	}{
		{"git@github.com:owner/repo.git", Links{
			Issue:     "https://github.com/owner/repo/issues/",
			Root:      "https://github.com/",
			IssuePath: "/issues/",
			Project:   "https://github.com/owner/repo",
			Commit:    "https://github.com/owner/repo/commit/",
			Tree:      "https://github.com/owner/repo/tree/",
			Tag:       "https://github.com/owner/repo/releases/tag/",
			Blob:      "https://github.com/owner/repo/blob/",
			Style:     GitHub,
		}},
		{"https://gitlab.com/group/sub/repo.git", Links{
			Issue:        "https://gitlab.com/group/sub/repo/-/issues/",
			MergeRequest: "https://gitlab.com/group/sub/repo/-/merge_requests/",
			Root:         "https://gitlab.com/",
			IssuePath:    "/-/issues/",
			Project:      "https://gitlab.com/group/sub/repo",
			Commit:       "https://gitlab.com/group/sub/repo/-/commit/",
			Tree:         "https://gitlab.com/group/sub/repo/-/tree/",
			Tag:          "https://gitlab.com/group/sub/repo/-/tags/",
			Blob:         "https://gitlab.com/group/sub/repo/-/blob/",
			Style:        GitLab,
		}},
		{"http://git.example.com:8080/owner/repo", Links{
			Issue:     "http://git.example.com:8080/owner/repo/issues/",
			Root:      "http://git.example.com:8080/",
			IssuePath: "/issues/",
			Project:   "http://git.example.com:8080/owner/repo",
			Commit:    "http://git.example.com:8080/owner/repo/commit/",
			Tree:      "http://git.example.com:8080/owner/repo/tree/",
			Tag:       "http://git.example.com:8080/owner/repo/releases/tag/",
			Blob:      "http://git.example.com:8080/owner/repo/blob/",
			Style:     GitHub,
		}},
		{"git@codeberg.org:owner/repo.git", Links{
			Issue:     "https://codeberg.org/owner/repo/issues/",
			Root:      "https://codeberg.org/",
			IssuePath: "/issues/",
			Project:   "https://codeberg.org/owner/repo",
			Commit:    "https://codeberg.org/owner/repo/commit/",
			Tree:      "https://codeberg.org/owner/repo/src/branch/",
			Tag:       "https://codeberg.org/owner/repo/releases/tag/",
			Blob:      "https://codeberg.org/owner/repo/src/commit/",
			Style:     Forgejo,
		}},
	}
	for _, tt := range tests {
		host, ok := Parse(tt.url)
		if !ok {
			t.Fatalf("Parse(%q) found no host", tt.url)
		}
		if got := host.Links(); got != tt.want {
			t.Errorf("Links(%q) = %+v, want %+v", tt.url, got, tt.want)
		}
	}
}

func TestNewChange(t *testing.T) {
	github, _ := Parse("git@github.com:owner/repo.git")
	gitlab, _ := Parse("https://gitlab.com/group/sub/repo.git")
	fork, _ := Parse("git@github.com:someone/repo.git")
	gitea, _ := Parse("https://gitea.example.com/owner/repo.git")
	tests := []struct{ got, want string }{
		{github.NewChange("feature/login", "main"), "https://github.com/owner/repo/compare/main...feature/login?expand=1"},
		{github.NewChange("fix", ""), "https://github.com/owner/repo/compare/main...fix?expand=1"},
		{gitlab.NewChange("feature/login", "main"), "https://gitlab.com/group/sub/repo/-/merge_requests/new?merge_request%5Bsource_branch%5D=feature%2Flogin&merge_request%5Btarget_branch%5D=main"},
		{gitlab.NewChange("fix", ""), "https://gitlab.com/group/sub/repo/-/merge_requests/new?merge_request%5Bsource_branch%5D=fix"},
		{fork.NewChangeFromFork(github, "fix", "main"), "https://github.com/owner/repo/compare/main...someone:fix?expand=1"},
		{gitea.NewChange("feature/login", "main"), "https://gitea.example.com/owner/repo/compare/main...feature/login?expand=1"},
	}
	for _, tt := range tests {
		if tt.got != tt.want {
			t.Errorf("got  %s\nwant %s", tt.got, tt.want)
		}
	}
}

func TestOnDisk(t *testing.T) {
	cases := map[string]bool{
		"/srv/git/a.git":              true,
		"../a.git":                    true,
		"./x:y/a.git":                 true,
		"file:///srv/git/a.git":       true,
		"FILE:///srv/git/a.git":       true,
		"git@github.com:me/a.git":     false,
		"x:me/a.git":                  runtime.GOOS == "windows", // Git for Windows reads x: as a drive.
		"https://github.com/me/a.git": false,
		"ssh://git@host/a.git":        false,
		"":                            false,
	}
	if runtime.GOOS == "windows" {
		cases[`C:\repos\a.git`] = true
		cases[`\\server\share\a.git`] = false
	}
	for url, want := range cases {
		if got := OnDisk(url); got != want {
			t.Errorf("OnDisk(%q) = %v", url, got)
		}
	}
}
