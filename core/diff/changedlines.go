package diff

import "strings"

// ChangedLine is an added or removed line of a -U0 diff.
type ChangedLine struct {
	OldPath string // "" for a new file
	NewPath string // "" for a deleted one
	Added   bool
	Line    int // in the version that has it
	Text    string
	// Hunk counts the hunks before the line's own, over the whole diff.
	Hunk int
}

// EachChangedLine calls each with every line of a -U0 diff of any number of
// files. other is given the lines between diffs, which git log writes.
func EachChangedLine(output string, each func(ChangedLine), other func(line string)) {
	oldPath, newPath := "", ""
	hunk := -1
	// Counting a hunk's lines keeps an added "++ x", which the diff shows as
	// "+++ x", or a removed "-- x", from reading as a file header.
	oldLine, oldLeft, newLine, newLeft := 0, 0, 0, 0
	for line := range strings.SplitSeq(output, "\n") {
		switch {
		case oldLeft > 0 && strings.HasPrefix(line, "-"):
			each(ChangedLine{oldPath, newPath, false, oldLine, strings.TrimSuffix(line[1:], "\r"), hunk})
			oldLine++
			oldLeft--
		case newLeft > 0 && strings.HasPrefix(line, "+"):
			each(ChangedLine{oldPath, newPath, true, newLine, strings.TrimSuffix(line[1:], "\r"), hunk})
			newLine++
			newLeft--
		case strings.HasPrefix(line, "--- "):
			oldPath = HeaderPath(strings.TrimPrefix(line, "--- "))
		case strings.HasPrefix(line, "+++ "):
			newPath = HeaderPath(strings.TrimPrefix(line, "+++ "))
		case strings.HasPrefix(line, "@@ "):
			if m := HunkHeader.FindStringSubmatch(line); m != nil {
				hunk++
				oldLine, oldLeft = atoi(m[1]), atoiOrDefault(m[2], 1)
				newLine, newLeft = atoi(m[3]), atoiOrDefault(m[4], 1)
			}
		case other != nil:
			other(line)
		}
	}
}
