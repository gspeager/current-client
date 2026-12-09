package app

import (
	"context"
	"strings"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
	"github.com/gspeager/current-client/internal/ledger"
)

func TestConnectionsListFetchesAndMarkTheTimersAutomatic(t *testing.T) {
	remote := gittest.InitRepo(t)
	gittest.CommitFile(t, remote, "a.txt", "a", "first")
	repo := gittest.InitRepo(t)
	gittest.Run(t, repo, "remote", "add", "origin", remote)
	s := &RemoteService{}

	if err := s.AutoFetchAll(context.Background(), repo); err != nil {
		t.Fatal(err)
	}
	if err := s.Fetch(context.Background(), repo, "origin", nil); err != nil {
		t.Fatal(err)
	}
	var got []ledger.Entry
	for _, c := range (&PlatformService{}).Connections() {
		if strings.HasPrefix(c.Action, "git fetch") {
			got = append(got, c)
		}
	}
	want := []ledger.Entry{
		{Kind: ledger.Git, Destination: remote, Action: "git fetch origin", Outcome: "Done"},
		{Kind: ledger.Git, Destination: remote, Action: "git fetch --all", Outcome: "Done", Automatic: true},
	}
	if len(got) < 2 {
		t.Fatalf("connections = %+v", got)
	}
	for i, w := range want {
		g := got[i]
		g.At = w.At
		if g != w {
			t.Errorf("connection %d = %+v, want %+v", i, g, w)
		}
	}
}
