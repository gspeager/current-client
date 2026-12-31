package conflict

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/internal/gittest"
)

// repo is on main, with the file as base, ours on main and theirs on feature. An empty
// base is a file neither had.
func repo(t *testing.T, base, ours, theirs string, config ...string) string {
	t.Helper()
	dir := gittest.InitRepo(t)
	for i := 0; i < len(config); i += 2 {
		gittest.Run(t, dir, "config", config[i], config[i+1])
	}
	gittest.CommitFile(t, dir, "other.txt", "other", "start")
	if base != "" {
		gittest.CommitFile(t, dir, "a.txt", base, "base")
	}
	gittest.Run(t, dir, "switch", "-qc", "feature")
	gittest.CommitFile(t, dir, "a.txt", theirs, "theirs")
	gittest.Run(t, dir, "switch", "-q", "main")
	gittest.CommitFile(t, dir, "a.txt", ours, "ours")
	return dir
}

func mustConflict(t *testing.T, dir string, args ...string) {
	t.Helper()
	if _, err := gitexec.RunIn(t.Context(), dir, args...); err == nil {
		t.Fatalf("git %v didn't conflict", args)
	}
}

func merged(t *testing.T, base, ours, theirs string, config ...string) string {
	t.Helper()
	dir := repo(t, base, ours, theirs, config...)
	mustConflict(t, dir, "merge", "feature")
	return dir
}

func onDisk(t *testing.T, dir string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(dir, "a.txt"))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func mustRead(t *testing.T, dir string) File {
	t.Helper()
	file, err := Read(t.Context(), dir, "a.txt")
	if err != nil {
		t.Fatal(err)
	}
	return file
}

// brief is a part for each string: "=text" around the conflicts, or "ours|theirs|base",
// without the last where there's none.
func brief(file File) []string {
	var out []string
	for _, p := range file.Parts {
		if !p.Conflict {
			out = append(out, "="+p.Text)
			continue
		}
		one := p.Ours + "|" + p.Theirs
		if p.HasBase {
			one += "|" + p.Base
		}
		out = append(out, one)
	}
	return out
}

const far = "1\n2\n3\n4\n5\n6\n7\n8\n"

func heading(name string) string { return name + "\n=======\n" + far }

func TestReadFindsTheConflicts(t *testing.T) {
	diff3 := []string{"merge.conflictStyle", "diff3"}
	for _, test := range []struct {
		name               string
		base, ours, theirs string
		config             []string
		attributes         string
		edit               func(string) string
		want               []string
	}{
		{name: "two", base: "a\n" + far + "b\n", ours: "A\n" + far + "B\n", theirs: "AA\n" + far + "BB\n",
			want: []string{"A\n|AA\n|a\n", "=" + far, "B\n|BB\n|b\n"}},
		{name: "two alike, told apart by their order", base: "x\n" + far + "y\n", ours: "same\n" + far + "same\n", theirs: "new\n" + far + "new\n",
			want: []string{"same\n|new\n|x\n", "=" + far, "same\n|new\n|y\n"}},
		{name: "with the base in the markers", base: "a\n" + far, ours: "A\n" + far, theirs: "AA\n" + far, config: diff3,
			want: []string{"A\n|AA\n|a\n", "=" + far}},
		{name: "a side without the lines", base: "a\nb\n", ours: "a\n", theirs: "a\nB\n",
			want: []string{"=a\n", "|B\n|b\n"}},
		{name: "a file both added", ours: "A\n", theirs: "AA\n", want: []string{"A\n|AA\n"}},
		{name: "no line ending at the end of one side", base: "a\n", ours: "A", theirs: "AA\n", want: []string{"A|AA\n|a\n"}},
		{name: "a side's own line that looks like the middle", base: "a\n", ours: "Title\n=======\nA\n", theirs: "AA\n",
			want: []string{"Title\n=======\nA\n|AA\n|a\n"}},
		{name: "text that looks like a conflict", base: "<<<<<<< x\n1\n=======\n2\n>>>>>>> y\n" + far + "a\n",
			ours: "<<<<<<< x\n1\n=======\n2\n>>>>>>> y\n" + far + "A\n", theirs: "<<<<<<< x\n1\n=======\n2\n>>>>>>> y\n" + far + "AA\n",
			want: []string{"=<<<<<<< x\n1\n=======\n2\n>>>>>>> y\n" + far, "A\n|AA\n|a\n"}},
		{name: "text only one side has that looks like a conflict", base: "1\n" + far + "a\n",
			ours: "<<<<<<< x\n1\n=======\n1\n>>>>>>> y\n" + far + "A\n", theirs: "1\n" + far + "AA\n",
			want: []string{"=<<<<<<< x\n1\n=======\n1\n>>>>>>> y\n" + far, "A\n|AA\n|a\n"}},
		{name: "markers of another size", base: "a\n", ours: "A\n", theirs: "AA\n", attributes: "*.txt conflict-marker-size=10",
			want: []string{"A\n|AA\n|a\n"}},
		{name: "headings underlined like the middle", base: "Install\n=======\n", ours: "Install\n=======\nOptions\n=======\n", theirs: "Install\n=======\nY\n",
			want: []string{"=Install\n=======\n", "Options\n=======\n|Y\n|"}},
		{name: "a heading one side renamed and the other removed", base: heading("Old") + heading("Next"), ours: heading("New") + heading("Next"), theirs: heading("Next"),
			want: []string{"New\n=======\n" + far + "||Old\n=======\n" + far, "=" + heading("Next")}},
		{name: "the same with the base in the markers", base: heading("Old") + heading("Next"), ours: heading("New") + heading("Next"), theirs: heading("Next"), config: diff3,
			want: []string{"New\n=======\n" + far + "||Old\n=======\n" + far, "=" + heading("Next")}},
		{name: "one of its two parts in the merge that has the base", base: "a\nb\nc\n", ours: "A\n" + far + "C\n", theirs: "AA\n" + far + "CC\n",
			want: []string{"A\n|AA\n", "=" + far, "C\n|CC\n"}},
		{name: "both sides starting and ending with the same new lines", base: "a\n", ours: "x\nA\ny\n", theirs: "x\nAA\ny\n",
			want: []string{"=x\n", "A\n|AA\n|a\n", "=y\n"}},
		{name: "the second of those two parts, with the first settled", base: "a\nb\nc\n", ours: "A\n" + far + "C\n", theirs: "AA\n" + far + "CC\n",
			edit: func(disk string) string {
				_, rest, _ := strings.Cut(disk, ">>>>>>> feature\n")
				return "A\n" + rest
			},
			want: []string{"=A\n" + far, "C\n|CC\n"}},
		{name: "one settled by hand already", base: "a\n" + far + "b\n", ours: "A\n" + far + "B\n", theirs: "AA\n" + far + "BB\n",
			edit: func(disk string) string {
				_, rest, _ := strings.Cut(disk, ">>>>>>> feature\n")
				return "mine\n" + rest
			},
			want: []string{"=mine\n" + far, "B\n|BB\n|b\n"}},
		{name: "one changed by hand between its markers", base: "a\n", ours: "A\n", theirs: "AA\n",
			edit: func(disk string) string { return strings.Replace(disk, "A\n", "A and more\n", 1) },
			want: []string{"=<<<<<<< HEAD\nA and more\n=======\nAA\n>>>>>>> feature\n"}},
		{name: "Windows line endings on disk only", base: "a\nb\n", ours: "a\nB\n", theirs: "a\nBB\n", config: []string{"core.autocrlf", "true"},
			want: []string{"=a\n", "B\n|BB\n|b\n"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := repo(t, test.base, test.ours, test.theirs, test.config...)
			gittest.WriteFile(t, dir, ".git/info/attributes", test.attributes)
			mustConflict(t, dir, "merge", "feature")
			if test.edit != nil {
				gittest.WriteFile(t, dir, "a.txt", test.edit(onDisk(t, dir)))
			}
			file := mustRead(t, dir)
			if got := brief(file); !reflect.DeepEqual(got, test.want) {
				t.Errorf("got  %q\nwant %q", got, test.want)
			}
			disk := strings.Split(unix(onDisk(t, dir)), "\n")
			startsAt := func(what string, line int, text string) {
				for i, want := range lines(text) {
					if got := disk[line-1+i]; got != strings.TrimSuffix(want, "\n") {
						t.Errorf("%s: line %d on disk is %q, not %q", what, line+i, got, want)
					}
				}
			}
			for _, p := range file.Parts {
				if p.Conflict {
					startsAt("ours", p.Line, p.Ours)
					startsAt("theirs", p.TheirsLine, p.Theirs)
				} else {
					startsAt("text", p.Line, p.Text)
				}
			}
		})
	}
}

// So they aren't taken for settled.
func TestMarkersLeftInTheTextAreNamed(t *testing.T) {
	dir := merged(t, far+"a\n"+far, "=======\n"+far+"A\n"+far, far+"AA\n"+far+"||||||| x\n")
	gittest.WriteFile(t, dir, "a.txt", strings.Replace(onDisk(t, dir), "A\n", "A and more\n", 1))
	file := mustRead(t, dir)
	if want := []string{"<<<<<<< HEAD", ">>>>>>> feature"}; len(file.Parts) != 1 || !reflect.DeepEqual(file.Parts[0].Markers, want) {
		t.Errorf("parts = %+v", file.Parts)
	}
}

// Git makes one conflict of all of these, and hundreds when it's asked for the base.
func TestReadManyConflictsCloseTogether(t *testing.T) {
	var sides [3]strings.Builder
	for i := range 1500 {
		for side := range sides {
			fmt.Fprintf(&sides[side], "%d by %d\nsame %d\nsame too %d\n", i, side, i, i)
		}
	}
	file := mustRead(t, merged(t, sides[0].String(), sides[1].String(), sides[2].String()))
	if len(file.Parts) != 2 || !file.Parts[0].HasBase || !strings.HasPrefix(file.Parts[0].Base, "0 by 0\n") {
		t.Errorf("%d parts", len(file.Parts))
	}
}

// Git makes one conflict of these, and two when it's asked for the base.
func TestTheBaseOfConflictsCloseTogether(t *testing.T) {
	for _, test := range []struct {
		name, base, ours, theirs string
		want                     []string
	}{
		{"joined", "a\n1\n2\nb\n" + far + "c\n", "A\n1\n2\nB\n" + far + "C\n", "x\n1\n2\ny\n" + far + "z\n",
			[]string{"A\n1\n2\nB\n|x\n1\n2\ny\n|a\n1\n2\nb\n", "=" + far, "C\n|z\n|c\n"}},
		{"with the same change between them", "a\n1\n2\n3\nb\n", "A\n1\nT\n3\nB\n", "x\n1\nT\n3\ny\n",
			[]string{"A\n1\nT\n3\nB\n|x\n1\nT\n3\ny\n"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := brief(mustRead(t, merged(t, test.base, test.ours, test.theirs))); !reflect.DeepEqual(got, test.want) {
				t.Errorf("got %q, want %q", got, test.want)
			}
		})
	}
}

// Which side is ours depends on the operation, and follows Git.
func TestReadDuringEachOperation(t *testing.T) {
	for _, test := range []struct {
		name string
		run  func(t *testing.T, dir string)
		want string
	}{
		{"cherry-pick", func(t *testing.T, dir string) { mustConflict(t, dir, "cherry-pick", "feature") }, "A\n|AA\n|a\n"},
		{"rebase", func(t *testing.T, dir string) { mustConflict(t, dir, "rebase", "feature") }, "AA\n|A\n|a\n"},
		{"stash pop", func(t *testing.T, dir string) {
			gittest.WriteFile(t, dir, "a.txt", "stashed\n")
			gittest.Run(t, dir, "stash", "-q")
			gittest.CommitFile(t, dir, "a.txt", "since\n", "since")
			mustConflict(t, dir, "stash", "pop")
		}, "since\n|stashed\n|A\n"},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := repo(t, "a\n", "A\n", "AA\n")
			test.run(t, dir)
			if got := brief(mustRead(t, dir)); !reflect.DeepEqual(got, []string{test.want}) {
				t.Errorf("got %q, want %q", got, test.want)
			}
		})
	}
}

func TestAFileWithoutPartsIsWhole(t *testing.T) {
	for _, test := range []struct {
		name    string
		prepare func(t *testing.T) string
	}{
		{"binary", func(t *testing.T) string { return merged(t, "a\x00", "b\x00", "c\x00") }},
		{"a carriage return within a line", func(t *testing.T) string { return merged(t, "a\n", "A\rA\n", "AA\n") }},
		{"an example of a conflict that can open one line earlier", func(t *testing.T) string {
			example := func(line string) string { return "Example:\n<<<<<<< HEAD\n" + line + "\n=======\nx\n>>>>>>> y\n" }
			return merged(t, example("a"), example("A"), example("AA"))
		}},
		{"an example of a conflict that each side changed half of", func(t *testing.T) string {
			page := func(first, second, last string) string {
				return "<<<<<<< HEAD\n" + first + "\n=======\n" + second + "\n>>>>>>> feature\n" + far + last + "\n"
			}
			return merged(t, page("a", "b", "c"), page("A", "b", "C"), page("a", "B", "CC"))
		}},
		{"more conflicts than are settled by hand", func(t *testing.T) string {
			var sides [3]strings.Builder
			for i := range mostConflicts + 1 {
				for side := range sides {
					fmt.Fprintf(&sides[side], "%d by %d\n%d\n%d\n%d\n%d\n", i, side, i, i, i, i)
				}
			}
			return merged(t, sides[0].String(), sides[1].String(), sides[2].String())
		}},
		{"one Git is told not to merge", func(t *testing.T) string {
			dir := repo(t, "a\n", "A\n", "AA\n")
			gittest.WriteFile(t, dir, ".git/info/attributes", "*.txt -merge")
			mustConflict(t, dir, "merge", "feature")
			return dir
		}},
		{"a link", func(t *testing.T) string {
			dir := merged(t, "a\n", "A\n", "AA\n")
			if err := os.Remove(filepath.Join(dir, "a.txt")); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink("other.txt", filepath.Join(dir, "a.txt")); err != nil {
				t.Skip(err)
			}
			return dir
		}},
		{"deleted by one side", func(t *testing.T) string {
			dir := repo(t, "a\n", "A\n", "AA\n")
			gittest.Run(t, dir, "rm", "-q", "a.txt")
			gittest.Run(t, dir, "commit", "-qm", "gone")
			mustConflict(t, dir, "merge", "feature")
			return dir
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := test.prepare(t)
			if file := mustRead(t, dir); !file.Whole || len(file.Parts) != 0 {
				t.Errorf("file = %+v", file)
			}
		})
	}
	dir := repo(t, "a\n", "A\n", "AA\n")
	if _, err := Read(t.Context(), dir, "a.txt"); err == nil || !strings.Contains(err.Error(), "no longer conflicted") {
		t.Errorf("a file without a conflict = %v", err)
	}
}

func TestWritePutsInWhatWasChosen(t *testing.T) {
	two := [3]string{"a\n" + far + "b\n", "A\n" + far + "B\n", "AA\n" + far + "BB\n"}
	for _, test := range []struct {
		name    string
		sides   [3]string
		config  []string
		choices []Choice
		want    string
	}{
		{name: "each side", sides: two, choices: []Choice{{Part: 0, Take: Ours}, {Part: 2, Take: Theirs}}, want: "A\n" + far + "BB\n"},
		{name: "both, either way around", sides: two, choices: []Choice{{Part: 0, Take: OursFirst}, {Part: 2, Take: TheirsFirst}}, want: "A\nAA\n" + far + "BB\nB\n"},
		{name: "text, and none", sides: two, choices: []Choice{{Part: 0, Take: Text, Text: "typed"}, {Part: 1, Take: Text, Text: "1\ntwo\n8\n"}, {Part: 2, Take: Text}}, want: "typed\n1\ntwo\n8\n"},
		{name: "one, leaving the other's markers", sides: two, choices: []Choice{{Part: 0, Take: Theirs}},
			want: "AA\n" + far + "<<<<<<< HEAD\nB\n=======\nBB\n>>>>>>> feature\n"},
		{name: "both at the end of a file without a last line ending", sides: [3]string{"a", "A", "AA"}, choices: []Choice{{Take: OursFirst}}, want: "A\nAA"},
		{name: "a last line without its ending that the file has twice", sides: [3]string{"}\n" + far + "a", "}\n" + far + "}", "}\n" + far + "b"},
			choices: []Choice{{Part: 1, Take: Ours}}, want: "}\n" + far + "}"},
		{name: "Windows line endings", sides: two, config: []string{"core.autocrlf", "true"},
			choices: []Choice{{Part: 0, Take: Ours}, {Part: 1, Take: Text, Text: "1\nnew\n8\n"}, {Part: 2, Take: Text, Text: "x\ny\n"}},
			want:    "A\r\n1\r\nnew\r\n8\r\nx\r\ny\r\n"},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := merged(t, test.sides[0], test.sides[1], test.sides[2], test.config...)
			if err := os.Chmod(filepath.Join(dir, "a.txt"), 0o755); err != nil {
				t.Fatal(err)
			}
			index := gittest.Output(t, dir, "ls-files", "-s")
			if err := Write(t.Context(), dir, "a.txt", mustRead(t, dir).Version, test.choices); err != nil {
				t.Fatal(err)
			}
			if got := onDisk(t, dir); got != test.want {
				t.Errorf("got  %q\nwant %q", got, test.want)
			}
			if gittest.Output(t, dir, "ls-files", "-s") != index {
				t.Error("it staged something")
			}
			if entries, _ := os.ReadDir(dir); len(entries) != 3 {
				t.Errorf("it left something behind: %v", entries)
			}
			if info, err := os.Stat(filepath.Join(dir, "a.txt")); err != nil || runtime.GOOS != "windows" && info.Mode().Perm() != 0o755 {
				t.Errorf("mode = %v, %v", info.Mode(), err)
			}
		})
	}
}

// Everything that isn't chosen stays byte for byte, a file with both line endings too.
func TestWriteKeepsMixedLineEndings(t *testing.T) {
	around := "1\r\n2\n3\r\n4\n5\n6\r\n"
	dir := merged(t, "a\n"+around, "A\r\n"+around, "AA\n"+around, "core.autocrlf", "false")
	file := mustRead(t, dir)
	edited := strings.Replace(file.Parts[1].Text, "4\n", "four\n", 1)
	if err := Write(t.Context(), dir, "a.txt", file.Version, []Choice{{Part: 0, Take: Ours}, {Part: 1, Take: Text, Text: edited}}); err != nil {
		t.Fatal(err)
	}
	if got, want := onDisk(t, dir), "A\r\n1\r\n2\n3\r\nfour\n5\n6\r\n"; got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestAnEditWhileItsWrittenIsKept(t *testing.T) {
	dir := merged(t, "a\n", "A\n", "AA\n")
	r, err := readFile(t.Context(), dir, "a.txt")
	if err != nil {
		t.Fatal(err)
	}
	gittest.WriteFile(t, dir, "a.txt", "since\n")
	if err := replace(r.name, string(r.data), "A\n", r.mode); !errors.Is(err, ErrChanged) || onDisk(t, dir) != "since\n" {
		t.Errorf("err = %v, file = %q", err, onDisk(t, dir))
	}
}

func TestWriteNeverOverwritesWhatCameLater(t *testing.T) {
	for _, test := range []struct {
		name  string
		later func(t *testing.T, dir string)
	}{
		{"an edit on disk", func(t *testing.T, dir string) { gittest.WriteFile(t, dir, "a.txt", onDisk(t, dir)+"later\n") }},
		{"another conflict in the same file", func(t *testing.T, dir string) {
			disk := onDisk(t, dir)
			gittest.Run(t, dir, "merge", "--abort")
			gittest.CommitFile(t, dir, "a.txt", "A\nmore\n", "ours again")
			mustConflict(t, dir, "merge", "feature")
			gittest.WriteFile(t, dir, "a.txt", disk)
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := merged(t, "a\n", "A\n", "AA\n")
			version := mustRead(t, dir).Version
			test.later(t, dir)
			before := onDisk(t, dir)
			if err := Write(t.Context(), dir, "a.txt", version, []Choice{{Take: Ours}}); !errors.Is(err, ErrChanged) {
				t.Errorf("err = %v", err)
			}
			if onDisk(t, dir) != before {
				t.Error("it wrote over it")
			}
		})
	}
}
