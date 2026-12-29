package identity

import (
	"crypto/sha256"
	"slices"
	"strings"
)

func Initials(name, email string) string {
	if in := initialsFromWords(splitWords(name)); in != "" {
		return in
	}
	local, _, _ := strings.Cut(email, "@")
	if in := initialsFromWords(splitWords(local)); in != "" {
		return in
	}
	return "?"
}

func splitWords(s string) []string {
	return strings.FieldsFunc(s, func(r rune) bool {
		switch r {
		case ' ', '.', '_', '-', '+':
			return true
		}
		return false
	})
}

func initialsFromWords(words []string) string {
	switch len(words) {
	case 0:
		return ""
	case 1:
		return upperPrefix(words[0], 2)
	default:
		return upperPrefix(words[0], 1) + upperPrefix(words[len(words)-1], 1)
	}
}

func upperPrefix(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		r = r[:n]
	}
	return strings.ToUpper(string(r))
}

// IdentityKey prefers email, which is more stable than a name in git history.
func IdentityKey(name, email string) string {
	if email != "" {
		return email
	}
	return name
}

// defaultColors are the app's --person colors in its dark theme, which it follows with
// its light ones. lib/personColor.ts must list the same, and each clears
// MinContrastRatio against BadgeInk.
var defaultColors = [...]string{"#6fb3a5", "#c48fb3", "#89aad8", "#d9a26a", "#a99bdc", "#b4bd72", "#70b3cc"}

func DefaultColor(name, email string) string {
	return defaultColors[defaultSlot(IdentityKey(name, email))]
}

func defaultSlot(key string) int {
	sum := sha256.Sum256([]byte(key))
	return int(sum[0]) % len(defaultColors)
}

// AssignColors spreads a repository's people, given by IdentityKey, across the default
// colors: each, in key order, takes their DefaultColor unless another is less used.
// Stable for a given set of people, and someone new moves few others.
func AssignColors(keys []string) map[string]string {
	colors := make(map[string]string, len(keys))
	var uses [len(defaultColors)]int
	for _, key := range slices.Sorted(slices.Values(keys)) {
		if _, ok := colors[key]; ok {
			continue
		}
		start := defaultSlot(key)
		best := start
		for i := range uses {
			if slot := (start + i) % len(uses); uses[slot] < uses[best] {
				best = slot
			}
		}
		uses[best]++
		colors[key] = defaultColors[best]
	}
	return colors
}
