package conflict

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/gspeager/current-client/internal/gittest"
)

// mergedAs is a merge that stops on the file under that name.
func mergedAs(t *testing.T, name, base, ours, theirs string) string {
	t.Helper()
	dir := gittest.InitRepo(t)
	if err := os.MkdirAll(filepath.Dir(filepath.Join(dir, name)), 0o755); err != nil {
		t.Fatal(err)
	}
	gittest.CommitFile(t, dir, "other.txt", "other", "start")
	gittest.CommitFile(t, dir, name, base, "base")
	gittest.Run(t, dir, "switch", "-qc", "feature")
	gittest.CommitFile(t, dir, name, theirs, "theirs")
	gittest.Run(t, dir, "switch", "-q", "main")
	gittest.CommitFile(t, dir, name, ours, "ours")
	mustConflict(t, dir, "merge", "feature")
	return dir
}

func TestEachRuleProposes(t *testing.T) {
	const (
		same       = "Both sides made the same change, with different line endings"
		whitespace = "The sides differ only in whitespace"
		order      = "The sides have the same lines in a different order"
		added      = "Both sides only added lines"
	)
	for _, test := range []struct {
		name, file, base, ours, theirs string
		want                           *Proposal
	}{
		{"the same change", "a.go", "a\n", "b\nc\n", "b\r\nc\r\n", &Proposal{Ours, same, true}},
		{"almost the same change", "a.go", "a\n", "b\nc\n", "b\r\nC\r\n", nil},
		{"indented", "a.go", "a\n", "if x {\nb()\n}\n", "if x {\n\tb()\n\n}\n", &Proposal{Ours, whitespace, true}},
		{"spaces inside a line", "a.go", "a\n", "s := \"b c\"\n", "s := \"b  c\"\n", nil},
		{"spaces between words", "a.go", "a\n", "return x\n", "returnx\n", nil},
		{"indented Python", "a.py", "a\n", "if x:\n  b()\nc()\n", "if x:\n  b()\n  c()\n", nil},
		{"indented YAML", "ci/a.yaml", "a: 1\n", "a:\n  b: 1\n", "a:\nb: 1\n", nil},
		{"an indented Makefile", "Makefile", "a:\n", "a:\n\tb\n", "a:\n        b\n", nil},
		{"an indented Python script", "bin/run", "#!/usr/bin/env python3\na\n", "#!/usr/bin/env python3\nb\n", "#!/usr/bin/env python3\n  b\n", nil},
		{"in a string over several lines", "a.ts", "const x = `\na\n`\n", "const x = `\nb\n`\n", "const x = `\n  b\n`\n", nil},
		{"with a string on one line", "a.go", "x := `x`\na\n", "x := `x`\nb\n", "x := `x`\n\tb\n", &Proposal{Ours, whitespace, true}},
		{"in a template literal within another", "a.ts", "x = `${on ? `\na\n` : ''}`\n", "x = `${on ? `\nb\n` : ''}`\n", "x = `${on ? `\n  b\n` : ''}`\n", nil},
		{"in a verbatim string with values", "a.cs", "x = @$\"\na\n\";\n", "x = @$\"\nb\n\";\n", "x = @$\"\n  b\n\";\n", nil},
		{"in a raw string with an encoding", "a.cpp", "x = u8R\"(\na\n)\";\n", "x = u8R\"(\nb\n)\";\n", "x = u8R\"(\n  b\n)\";\n", nil},
		{"in front matter", "a.html", "---\na: 1\n---\n", "---\nb: 1\n---\n", "---\n  b: 1\n---\n", nil},
		{"in a heredoc", "a.tf", "x = <<EOF\na\nEOF\n", "x = <<EOF\nb\nEOF\n", "x = <<EOF\n  b\nEOF\n", nil},
		{"a file whose spacing isn't known to be free", "BUILD", "a\n", "b\n", "  b\n", nil},
		{"a space after a backslash", "a.c", "a\n", "#define A \\\nb\n", "#define A \\ \nb\n", nil},
		{"another order", "a.go", "a\n", "b\nc\nd\n", "d\nb\nc\n", &Proposal{Ours, order, false}},
		{"imports in another order", "a.ts", "a\n", "import a from 'a'\nimport type { B } from \"b\";\n", "import type { B } from \"b\";\nimport a from 'a'\n", &Proposal{Ours, order, true}},
		{"Python imports in another order", "a.py", "a\n", "import os\nfrom a.b import c, d\n", "from a.b import c, d\nimport os\n", &Proposal{Ours, order, true}},
		{"imports of one name in another order", "a.py", "a\n", "from fast import load\nfrom slow import load\n", "from slow import load\nfrom fast import load\n", &Proposal{Ours, order, false}},
		{"imports of everything in another order", "a.py", "a\n", "from fast import *\nfrom slow import *\n", "from slow import *\nfrom fast import *\n", &Proposal{Ours, order, false}},
		{"statements that look like another language's imports", "a.sql", "a\n", "use live;\nuse test;\n", "use test;\nuse live;\n", &Proposal{Ours, order, false}},
		{"more than an import on a line", "a.js", "a\n", "import a from 'a'; run(); import b from 'b'\nimport c from 'c'\n", "import c from 'c'\nimport a from 'a'; run(); import b from 'b'\n", &Proposal{Ours, order, false}},
		{"stylesheets imported by name", "a.ts", "a\n", "import a from './a.module.css'\nimport b from './b.module.css'\n", "import b from './b.module.css'\nimport a from './a.module.css'\n", &Proposal{Ours, order, false}},
		{"imports for their effects in another order", "a.ts", "a\n", "import './a.css'\nimport './b.css'\n", "import './b.css'\nimport './a.css'\n", &Proposal{Ours, order, false}},
		{"values that swapped places", "a.yaml", "a\n", "test:\n  count: 1\nlive:\n  count: 3\n", "test:\n  count: 3\nlive:\n  count: 1\n", nil},
		{"another order, one line twice", "a.go", "a\n", "b\nc\nc\n", "c\nb\nb\n", nil},
		{"only added", "a.go", "top\nend\n", "top\nb\nend\n", "top\nc\nend\n", &Proposal{OursFirst, added, false}},
		{"added and changed", "a.go", "top\nx\nend\n", "top\nx\nb\nend\n", "top\ny\nend\n", nil},
		{"a lockfile", "web/package-lock.json", "a\n", "b\nc\n", "c\nb\n", nil},
		{"a lockfile by its ending", "devbox.lock", "a\n", "b\nc\n", "c\nb\n", nil},
		{"a lockfile by another ending", "Brewfile.lock.json", "a\n", "b\nc\n", "c\nb\n", nil},
		{"a file that says it's auto-generated", "db/schema.rb", "# This file is auto-generated from the database.\na\n", "# This file is auto-generated from the database.\nb\nc\n",
			"# This file is auto-generated from the database.\nc\nb\n", nil},
		{"a generated folder", "dist/a.js", "a\n", "b\nc\n", "c\nb\n", nil},
		{"a file that says it's generated", "a.go", "// Code generated by x. DO NOT EDIT.\n\na\n", "// Code generated by x. DO NOT EDIT.\n\nb\nc\n",
			"// Code generated by x. DO NOT EDIT.\n\nc\nb\n", nil},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := mergedAs(t, test.file, test.base, test.ours, test.theirs)
			file, err := Read(t.Context(), dir, test.file)
			if err != nil {
				t.Fatal(err)
			}
			conflicts := 0
			for _, p := range file.Parts {
				if !p.Conflict {
					continue
				}
				conflicts++
				if !reflect.DeepEqual(p.Proposal, test.want) {
					t.Errorf("got %+v, want %+v", p.Proposal, test.want)
				}
			}
			if conflicts != 1 {
				t.Errorf("%d conflicts, want 1", conflicts)
			}
		})
	}
}

const (
	twoBase   = "a\n" + far + "z\n"
	twoOurs   = "b\nc\n" + far + "ours\n"
	twoTheirs = "c\nb\n" + far + "theirs\n"
)

func accept(t *testing.T, dir string, parts ...int) *Accepted {
	t.Helper()
	accepted, err := Accept(t.Context(), dir, []Acceptance{{Path: "a.txt", Version: mustRead(t, dir).Version, Parts: parts}})
	if err != nil {
		t.Fatal(err)
	}
	return accepted
}

func unmergedPaths(t *testing.T, dir string) string {
	t.Helper()
	return gittest.Output(t, dir, "diff", "--name-only", "--diff-filter=U")
}

func TestAcceptSettlesOnlyWhatIsListed(t *testing.T) {
	dir := merged(t, twoBase, twoOurs, twoTheirs)
	before := onDisk(t, dir)
	if _, err := Accept(t.Context(), dir, []Acceptance{{Path: "a.txt", Version: mustRead(t, dir).Version, Parts: []int{2}}}); err == nil {
		t.Error("a conflict without a proposal was accepted")
	}
	accepted := accept(t, dir, 0)
	if got, want := brief(mustRead(t, dir)), []string{"=b\nc\n" + far, "ours\n|theirs\n|z\n"}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
	if unmergedPaths(t, dir) != "a.txt" {
		t.Error("a file with a conflict left was staged")
	}
	if left, err := accepted.Undo(t.Context()); err != nil || len(left) > 0 || onDisk(t, dir) != before {
		t.Errorf("undo left %q, %v, with %q", left, err, onDisk(t, dir))
	}
}

func TestAcceptLeavesAConflictEditedByHand(t *testing.T) {
	dir := merged(t, twoBase, twoOurs, twoTheirs)
	gittest.WriteFile(t, dir, "a.txt", strings.Replace(onDisk(t, dir), "ours\n", "ours and more\n", 1))
	accept(t, dir, 0)
	if unmergedPaths(t, dir) != "a.txt" || !strings.Contains(onDisk(t, dir), "ours and more\n=======\n") {
		t.Errorf("a file with markers left was staged: %q", onDisk(t, dir))
	}
}

func TestUndoBringsBackASettledFile(t *testing.T) {
	dir := merged(t, "a\n"+far, "b\nc\n"+far, "c\nb\n"+far)
	// An edit of the user's own, elsewhere in the file.
	edited := onDisk(t, dir) + "mine\n"
	gittest.WriteFile(t, dir, "a.txt", edited)
	stages := gittest.Output(t, dir, "ls-files", "-s")

	accepted := accept(t, dir, 0)
	if got, want := onDisk(t, dir), "b\nc\n"+far+"mine\n"; got != want {
		t.Errorf("got %q, want %q", got, want)
	}
	if got := unmergedPaths(t, dir); got != "" {
		t.Errorf("still conflicted: %q", got)
	}
	if n, paths, err := accepted.Undoable(t.Context()); n != 1 || !reflect.DeepEqual(paths, []string{"a.txt"}) || err != nil {
		t.Errorf("%d can be undone in %q, %v", n, paths, err)
	}
	if left, err := accepted.Undo(t.Context()); err != nil || len(left) > 0 {
		t.Fatalf("undo left %q, %v", left, err)
	}
	if got := onDisk(t, dir); got != edited {
		t.Errorf("got %q back, want %q", got, edited)
	}
	if got := gittest.Output(t, dir, "ls-files", "-s"); got != stages {
		t.Errorf("the index has %q, want %q", got, stages)
	}
}

func TestUndoBringsBackAFileThatCouldNotBeStaged(t *testing.T) {
	dir := merged(t, "a\n", "b\nc\n", "c\nb\n")
	before, file := onDisk(t, dir), mustRead(t, dir)
	lock := filepath.Join(dir, ".git", "index.lock")
	gittest.WriteFile(t, dir, ".git/index.lock", "")
	accepted, err := Accept(t.Context(), dir, []Acceptance{{Path: "a.txt", Version: file.Version, Parts: []int{0}}})
	if removeErr := os.Remove(lock); removeErr != nil {
		t.Fatal(removeErr)
	}
	if err == nil || accepted == nil || onDisk(t, dir) != "b\nc\n" {
		t.Fatalf("got %+v, %v, with %q", accepted, err, onDisk(t, dir))
	}
	if left, err := accepted.Undo(t.Context()); err != nil || len(left) > 0 || onDisk(t, dir) != before {
		t.Errorf("undo left %q, %v, with %q", left, err, onDisk(t, dir))
	}
}

func TestUndoThatCantWriteCanBeTriedAgain(t *testing.T) {
	dir := merged(t, "a\n", "b\nc\n", "c\nb\n")
	accepted := accept(t, dir, 0)
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatal(err)
	}
	_, err := accepted.Undo(t.Context())
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err == nil {
		t.Skip("the folder can be written anyway, as on Windows")
	}
	if n, _, err := accepted.Undoable(t.Context()); n != 1 || err != nil {
		t.Errorf("%d can be undone, %v", n, err)
	}
}

func TestUndoLeavesWhatChangedSince(t *testing.T) {
	for name, change := range map[string]func(t *testing.T, dir string){
		"the file":  func(t *testing.T, dir string) { gittest.WriteFile(t, dir, "a.txt", "typed later\n") },
		"the index": func(t *testing.T, dir string) { gittest.Run(t, dir, "rm", "-q", "--cached", "a.txt") },
		"the merge": func(t *testing.T, dir string) { gittest.Run(t, dir, "commit", "-qm", "merged") },
	} {
		t.Run(name, func(t *testing.T) {
			dir := merged(t, "a\n", "b\nc\n", "c\nb\n")
			accepted := accept(t, dir, 0)
			change(t, dir)
			want := onDisk(t, dir)
			if n, _, err := accepted.Undoable(t.Context()); n != 0 || err != nil {
				t.Errorf("%d can be undone, %v", n, err)
			}
			left, err := accepted.Undo(t.Context())
			if err != nil || !reflect.DeepEqual(left, []string{"a.txt"}) || onDisk(t, dir) != want {
				t.Errorf("left %q, %v, with %q", left, err, onDisk(t, dir))
			}
		})
	}
}

// Ours is what the commit has, so afterwards the file and the index look the same.
func TestNothingIsLeftToUndoOnceItsOver(t *testing.T) {
	am := func(t *testing.T, dir string) {
		patch := filepath.Join(t.TempDir(), "a.patch")
		gittest.Run(t, dir, "format-patch", "-q", "-1", "feature", "--output="+patch)
		mustConflict(t, dir, "am", "-3", patch)
	}
	for _, test := range []struct {
		name  string
		start func(t *testing.T, dir string)
		end   []string
	}{
		{"merge", func(t *testing.T, dir string) { mustConflict(t, dir, "merge", "feature") }, []string{"merge", "--abort"}},
		{"am, aborted", am, []string{"am", "--abort"}},
		{"am, skipped", am, []string{"am", "--skip"}},
		{"squash", func(t *testing.T, dir string) { mustConflict(t, dir, "merge", "--squash", "feature") }, []string{"reset", "-q", "--hard"}},
		{"stash", func(t *testing.T, dir string) {
			gittest.WriteFile(t, dir, "a.txt", "c\nb\n")
			gittest.Run(t, dir, "stash", "-q")
			gittest.CommitFile(t, dir, "a.txt", "b\nc\n", "since")
			mustConflict(t, dir, "stash", "pop")
		}, []string{"reset", "-q", "--hard"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := repo(t, "a\n", "b\nc\n", "c\nb\n")
			if test.name == "stash" {
				gittest.CommitFile(t, dir, "a.txt", "x\n", "before")
			}
			test.start(t, dir)
			accepted := accept(t, dir, 0)
			if n, _, err := accepted.Undoable(t.Context()); n != 1 || err != nil {
				t.Fatalf("%d can be undone before, %v", n, err)
			}
			gittest.Run(t, dir, test.end...)
			if n, _, err := accepted.Undoable(t.Context()); n != 0 || err != nil {
				t.Errorf("%d can be undone, %v", n, err)
			}
		})
	}
}

func TestAcceptWritesNothingWhenAFileChanged(t *testing.T) {
	dir := merged(t, "a\n", "b\nc\n", "c\nb\n")
	file := mustRead(t, dir)
	edited := onDisk(t, dir) + "later\n"
	if err := os.WriteFile(filepath.Join(dir, "a.txt"), []byte(edited), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := Accept(t.Context(), dir, []Acceptance{{Path: "a.txt", Version: file.Version, Parts: []int{0}}})
	if err == nil || !strings.Contains(err.Error(), "nothing was accepted") || onDisk(t, dir) != edited {
		t.Errorf("err %v, with %q", err, onDisk(t, dir))
	}
}
