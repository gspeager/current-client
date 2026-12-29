package identity

import (
	"maps"
	"regexp"
	"slices"
	"testing"
)

func TestInitialsFullName(t *testing.T) {
	if got := Initials("Alex Rivera", "alex.rivera@pulse-engine.io"); got != "AR" {
		t.Fatalf("got %q, want %q", got, "AR")
	}
}

func TestInitialsFullNameMiddleNameIgnored(t *testing.T) {
	if got := Initials("Mara Ellen Chen", "mchen@example.com"); got != "MC" {
		t.Fatalf("got %q, want %q (first + last word, middle skipped)", got, "MC")
	}
}

func TestInitialsEmailOnly(t *testing.T) {
	if got := Initials("", "mara.chen@example.com"); got != "MC" {
		t.Fatalf("got %q, want %q", got, "MC")
	}
}

func TestInitialsSingleWordName(t *testing.T) {
	if got := Initials("Madonna", ""); got != "MA" {
		t.Fatalf("got %q, want %q", got, "MA")
	}
}

func TestInitialsSingleWordEmailLocalPart(t *testing.T) {
	if got := Initials("", "renovate@bots.example.com"); got != "RE" {
		t.Fatalf("got %q, want %q", got, "RE")
	}
}

func TestInitialsEmptyIdentity(t *testing.T) {
	if got := Initials("", ""); got != "?" {
		t.Fatalf("got %q, want %q", got, "?")
	}
}

var hexColorPattern = regexp.MustCompile(`^#[0-9a-f]{6}$`)

func TestDefaultColorDeterministic(t *testing.T) {
	a := DefaultColor("Alex Rivera", "alex.rivera@pulse-engine.io")
	b := DefaultColor("Alex Rivera", "alex.rivera@pulse-engine.io")
	if a != b {
		t.Fatalf("same identity produced different colors: %q vs %q", a, b)
	}
	if !hexColorPattern.MatchString(a) {
		t.Fatalf("color %q is not a 6-digit hex color", a)
	}
}

func TestDefaultColorVariesByIdentity(t *testing.T) {
	a := DefaultColor("Alex Rivera", "alex.rivera@pulse-engine.io")
	b := DefaultColor("Mara Chen", "mara.chen@example.com")
	if a == b {
		t.Fatalf("distinct identities produced the same color: %q", a)
	}
}

func TestDefaultColorEmptyIdentityIsStable(t *testing.T) {
	a := DefaultColor("", "")
	b := DefaultColor("", "")
	if a != b || !hexColorPattern.MatchString(a) {
		t.Fatalf("empty identity color = %q / %q, want equal valid hex colors", a, b)
	}
}

func TestAssignColorsUsesEveryColorBeforeRepeatingOne(t *testing.T) {
	// Bob and Dan have the same DefaultColor.
	keys := []string{"dan@example.com", "bob@example.com", "dan@example.com", "eve@example.com", "f", "g", "h", "i"}
	colors := AssignColors(keys)
	if reordered := AssignColors(slices.Sorted(slices.Values(keys))); !maps.Equal(reordered, colors) {
		t.Errorf("the order they're listed in changes the colors: %v and %v", colors, reordered)
	}
	people := map[string]string{}
	for key, color := range colors {
		if other, taken := people[color]; taken {
			t.Errorf("%s and %s are both %s", key, other, color)
		}
		people[color] = key
	}
	if want := DefaultColor("", "bob@example.com"); colors["bob@example.com"] != want {
		t.Errorf("the first by key is %s, want their DefaultColor %s", colors["bob@example.com"], want)
	}
	if len(AssignColors(append(keys, "j"))) != len(defaultColors)+1 {
		t.Error("more people than colors leaves someone without one")
	}
}
