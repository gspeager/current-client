package app

import (
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

// Bob and Dan have the same identity.DefaultColor.
func TestContributorsHaveColorsOfTheirOwn(t *testing.T) {
	useTempSettings(t)
	dir := gittest.InitRepo(t)
	commitAs := func(name string) {
		t.Helper()
		gittest.Run(t, dir, "config", "user.name", name)
		gittest.Run(t, dir, "config", "user.email", name+"@example.com")
		gittest.Run(t, dir, "commit", "-q", "--allow-empty", "-m", "work")
	}
	refs := []IdentityRef{{Name: "bob", Email: "bob@example.com"}, {Name: "dan", Email: "dan@example.com"}}
	var s IdentityService
	colors := func() []string {
		return mapSlice(s.GetIdentities(dir, refs), func(i IdentityInfo) string { return i.Color })
	}

	commitAs("bob")
	commitAs("dan")
	if user := s.GetCurrentUser(dir); user.Color != colors()[1] {
		t.Errorf("dan is %s in the title bar and %s in History", user.Color, colors()[1])
	}
	if got := colors(); got[0] == got[1] {
		t.Errorf("bob and dan are both %s", got[0])
	}

	if err := s.SetIdentityColor("bob", "bob@example.com", "#4cd7f6"); err != nil {
		t.Fatal(err)
	}
	if got := colors()[0]; got != "#4cd7f6" {
		t.Errorf("bob is %s, want the color chosen", got)
	}
}
