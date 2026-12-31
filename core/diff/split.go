package diff

import (
	"fmt"
	"strings"
)

// More unchanged lines than this between two changes makes them two hunks, as
// in git's own diff with its usual three lines around each.
const maxGap = 6

// splitHunks cuts each hunk where changes are far enough apart to stage on
// their own. The wide context stays, shared out between the two.
func splitHunks(fd FileDiff) FileDiff {
	if fd.Conflicted {
		return fd
	}
	var hunks []Hunk
	for _, h := range fd.Hunks {
		hunks = append(hunks, splitHunk(h)...)
	}
	fd.Hunks = hunks
	return fd
}

func splitHunk(h Hunk) []Hunk {
	var cuts []int
	changed, gap := false, 0
	for i, line := range h.Lines {
		if line.Kind == LineContext {
			gap++
			continue
		}
		if changed && gap > maxGap {
			cuts = append(cuts, i-gap/2)
		}
		changed, gap = true, 0
	}
	if len(cuts) == 0 {
		return []Hunk{h}
	}

	rows := strings.SplitAfter(strings.TrimSuffix(h.Raw, "\n"), "\n")[1:]
	oldLine, newLine, row := h.OldStart, h.NewStart, 0
	section := h.Header[len(HunkHeader.FindString(h.Header)):]
	hunks := make([]Hunk, 0, len(cuts)+1)
	start := 0
	for _, end := range append(cuts, len(h.Lines)) {
		part := Hunk{OldStart: oldLine, NewStart: newLine, Lines: h.Lines[start:end:end]}
		var body strings.Builder
		for _, line := range part.Lines {
			if line.Kind != LineAdded {
				part.OldLines++
			}
			if line.Kind != LineRemoved {
				part.NewLines++
			}
			body.WriteString(rows[row])
			row++
			// "\ No newline at end of file" goes with the line before it.
			if row < len(rows) && rows[row][0] == '\\' {
				body.WriteString(rows[row])
				row++
			}
		}
		part.Header = fmt.Sprintf("@@ -%d,%d +%d,%d @@%s", part.OldStart, part.OldLines, part.NewStart, part.NewLines, section)
		part.Raw = strings.TrimSuffix(part.Header+"\n"+body.String(), "\n") + "\n"
		oldLine += part.OldLines
		newLine += part.NewLines
		section, start = "", end
		hunks = append(hunks, part)
	}
	return hunks
}
