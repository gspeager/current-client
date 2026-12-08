//go:build !nohost

package app

import (
	"fmt"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/hostapi/gitea"
)

func TestSetHostRoundTripsThroughSettings(t *testing.T) {
	useTempSettings(t)
	remote := git.Remote{Name: "origin", FetchURL: "https://git.example.com:8443/team/repo.git"}
	var s HostService

	info, ok := hostInfoFor(remote, configOrDefault().Hosts)
	if !ok || info.Provider != "github" || info.APIURL != "https://git.example.com:8443/api/v3" {
		t.Fatalf("before any choice: %+v, %v", info, ok)
	}

	if err := s.SetHost("git.example.com:8443", "gitlab", "https://git.example.com:8443/gitlab/api/v4/"); err != nil {
		t.Fatalf("SetHost: %v", err)
	}
	hosts := configOrDefault().Hosts
	info, _ = hostInfoFor(remote, hosts)
	want := HostInfo{
		Remote:           "origin",
		Hostname:         "git.example.com:8443",
		Project:          "team/repo",
		Provider:         "gitlab",
		DetectedProvider: "github",
		APIURL:           "https://git.example.com:8443/gitlab/api/v4",
		DefaultAPIURL:    "https://git.example.com:8443/api/v4",
	}
	if info != want {
		t.Fatalf("after choosing GitLab:\n got %+v\nwant %+v", info, want)
	}
	if links := hostLinksFor([]git.Remote{remote}, hosts); links == nil || links.Issue != "https://git.example.com:8443/team/repo/-/issues/" {
		t.Fatalf("links don't follow the choice: %+v", links)
	}

	if err := s.SetHost("git.example.com:8443", "", ""); err != nil {
		t.Fatalf("SetHost(clear): %v", err)
	}
	if hosts := configOrDefault().Hosts; len(hosts) != 0 {
		t.Fatalf("clearing left %+v", hosts)
	}
}

func TestSetHostRejectsUnknownProviderAndBadAddress(t *testing.T) {
	useTempSettings(t)
	var s HostService
	if err := s.SetHost("git.example.com", "bitbucket", ""); err == nil {
		t.Error("unknown provider accepted")
	}
	if err := s.SetHost("git.example.com", "gitlab", "git.example.com/api/v4"); err == nil {
		t.Error("address without a scheme accepted")
	}
	if hosts := configOrDefault().Hosts; len(hosts) != 0 {
		t.Fatalf("a rejected choice was saved: %+v", hosts)
	}
}

func TestHostInfoReadsASignedInURLWithoutTheSignIn(t *testing.T) {
	useTempSettings(t)
	remote := git.Remote{Name: "origin", FetchURL: "https://deploy:s3cret@gitlab.example.com/group/repo.git"}
	info, ok := hostInfoFor(remote, nil)
	if !ok || info.Hostname != "gitlab.example.com" || info.Project != "group/repo" {
		t.Fatalf("hostInfoFor = %+v, %v", info, ok)
	}
	if strings.Contains(fmt.Sprintf("%+v", info), "s3cret") {
		t.Fatalf("host info shows the password: %+v", info)
	}
}

func TestChoosingForgejoGivesItsProviderAddressAndLinks(t *testing.T) {
	useTempSettings(t)
	remote := git.Remote{Name: "origin", FetchURL: "git@git.example.com:team/repo.git"}
	var s HostService
	if err := s.SetHost("git.example.com", "forgejo", ""); err != nil {
		t.Fatalf("SetHost: %v", err)
	}
	hosts := configOrDefault().Hosts
	info, _ := hostInfoFor(remote, hosts)
	if info.Provider != "forgejo" || info.APIURL != "https://git.example.com/api/v1" {
		t.Fatalf("info = %+v", info)
	}
	if _, ok := providerFor(info).(*gitea.Provider); !ok {
		t.Fatalf("providerFor = %T", providerFor(info))
	}
	if links := hostLinksFor([]git.Remote{remote}, hosts); links == nil || links.Blob != "https://git.example.com/team/repo/src/commit/" {
		t.Fatalf("links = %+v", links)
	}
}
