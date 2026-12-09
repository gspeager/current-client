package git

import (
	"context"
	"reflect"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestParseShortlogFixture(t *testing.T) {
	const output = "     2\tAlice Smith <a@b.com>\n     1\tBob Jones <bob@b.com>\n"
	got, err := parseShortlog(output)
	if err != nil {
		t.Fatalf("parseShortlog: %v", err)
	}
	want := []ContributorStat{
		{Name: "Alice Smith", Email: "a@b.com", Commits: 2},
		{Name: "Bob Jones", Email: "bob@b.com", Commits: 1},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestContributorsRespectsSinceUntil(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.WriteFile(t, dir, "file.txt", "v1")
	gittest.Run(t, dir, "add", "file.txt")
	gittest.CommitAt(t, dir, "", "", "old commit", "2020-01-01T00:00:00")
	gittest.CommitFile(t, dir, "file.txt", "v2", "recent commit")

	got, err := Contributors(context.Background(), dir, "2024-01-01", "")
	if err != nil {
		t.Fatalf("Contributors: %v", err)
	}
	if len(got) != 1 || got[0].Commits != 1 {
		t.Fatalf("got %+v, want a single contributor with 1 commit after the --since cutoff", got)
	}
}
