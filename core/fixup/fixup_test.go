package fixup

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/gspeager/current-client/core/git"
	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/internal/gittest"
)

// numbered is lines first to last, with some of them replaced.
func numbered(first, last int, replaced map[int]string) string {
	var out strings.Builder
	for i := first; i <= last; i++ {
		if text, ok := replaced[i]; ok {
			out.WriteString(text)
		} else {
			fmt.Fprintf(&out, "line %d\n", i)
		}
	}
	return out.String()
}

// branch is a feature branch of main whose commits wrote lines 10 ("ten") and 100
// ("hundred") of a.txt, and added b.txt ("other").
func branch(t *testing.T) string {
	t.Helper()
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "a.txt", numbered(1, 200, nil), "base")
	gittest.Run(t, dir, "switch", "-qc", "feature")
	gittest.CommitFile(t, dir, "a.txt", numbered(1, 200, map[int]string{10: "ten\n", 11: "eleven\n"}), "ten")
	gittest.CommitFile(t, dir, "a.txt", numbered(1, 200, map[int]string{10: "ten\n", 11: "eleven\n", 100: "hundred\n"}), "hundred")
	gittest.CommitFile(t, dir, "b.txt", "one\ntwo\n", "other")
	return dir
}

func edited(edits map[int]string) string {
	lines := map[int]string{10: "ten\n", 11: "eleven\n", 100: "hundred\n"}
	for at, text := range edits {
		lines[at] = text
	}
	return numbered(1, 200, lines)
}

func targets(t *testing.T, dir, path string, staged bool) []Target {
	t.Helper()
	b, err := Read(t.Context(), dir)
	if err != nil {
		t.Fatal(err)
	}
	found, err := b.Targets(t.Context(), []string{path}, staged)
	if err != nil {
		t.Fatal(err)
	}
	return found
}

func subjects(found []Target) []string {
	var out []string
	for _, target := range found {
		out = append(out, fmt.Sprintf("%d %s", target.Hunk.OldStart, target.Subject))
	}
	return out
}

func expect(t *testing.T, what string, got, want []string) {
	t.Helper()
	if !slices.Equal(got, want) {
		t.Errorf("%s = %q, want %q", what, got, want)
	}
}

func TestTargets(t *testing.T) {
	write := func(content string) func(*testing.T, string) {
		return func(t *testing.T, dir string) { gittest.WriteFile(t, dir, "a.txt", content) }
	}
	run := func(args ...string) func(*testing.T, string) {
		return func(t *testing.T, dir string) { gittest.Run(t, dir, args...) }
	}
	both := func(steps ...func(*testing.T, string)) func(*testing.T, string) {
		return func(t *testing.T, dir string) {
			for _, step := range steps {
				step(t, dir)
			}
		}
	}
	change := write(edited(map[int]string{10: "TEN\n", 100: ""}))
	for _, test := range []struct {
		name   string
		change func(*testing.T, string)
		want   []string
	}{
		{"one commit each, for a changed line and a removed one", change, []string{"1 ten", "80 hundred"}},
		{"lines from two commits", both(write(edited(map[int]string{15: "fifteen\n"})), run("commit", "-qam", "fifteen"),
			write(edited(map[int]string{10: "TEN\n", 15: "15\n"}))), nil},
		{"one of them older than the branch", write(edited(map[int]string{10: "TEN\n", 30: "thirty\n"})), nil},
		{"lines older than the branch", write(edited(map[int]string{150: "", 151: "x\n"})), nil},
		{"only added lines", write(edited(map[int]string{10: "ten\nmore\n"})), nil},
		{"with staged lines among them", both(write(edited(map[int]string{11: "ELEVEN\n"})), run("add", "a.txt"),
			write(edited(map[int]string{10: "TEN\n", 11: "11\n"}))), nil},
		{"in a file deleted", run("rm", "-q", "--cached", "a.txt"), nil},
		{"a commit already pushed", both(run("update-ref", "refs/remotes/origin/feature", "HEAD~2"), change),
			[]string{"80 hundred"}},
		{"to the commit a fixup is for", both(write(edited(map[int]string{10: "10\n"})), run("commit", "-qam", "fixup! ten"), change),
			[]string{"1 ten", "80 hundred"}},
		{"two commits with the same subject", both(run("commit", "-q", "--allow-empty", "-m", "ten"), change),
			[]string{"80 hundred"}},
		{"a merge on the branch", both(run("switch", "-q", "main"), run("commit", "-q", "--allow-empty", "-m", "later"),
			run("switch", "-q", "feature"), run("merge", "-q", "--no-edit", "main"), change), nil},
		{"a detached HEAD", both(run("checkout", "-q", "--detach"), change), nil},
		{"a merge under way", both(run("switch", "-q", "main"), run("commit", "-q", "--allow-empty", "-m", "later"),
			run("switch", "-q", "feature"), run("merge", "-q", "--no-commit", "main"), change), nil},
		{"a squash under way", both(func(t *testing.T, dir string) {
			gittest.WriteFile(t, dir, ".git/SQUASH_MSG", "commit 1\n\n    one\n")
		}, change), nil},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := branch(t)
			test.change(t, dir)
			expect(t, "targets", subjects(targets(t, dir, "a.txt", false)), test.want)
		})
	}
}

func TestADeletedFileHasNoTarget(t *testing.T) {
	dir := branch(t)
	if err := os.Remove(filepath.Join(dir, "b.txt")); err != nil {
		t.Fatal(err)
	}
	expect(t, "targets", subjects(targets(t, dir, "b.txt", false)), nil)
}

func TestBlameSettingsDontMoveATarget(t *testing.T) {
	dir := branch(t)
	gittest.CommitFile(t, dir, "a.txt", edited(map[int]string{150: "line 150 again\n"}), "again")
	gittest.WriteFile(t, dir, ".ignored", gittest.Output(t, dir, "rev-parse", "HEAD"))
	gittest.Run(t, dir, "config", "blame.ignoreRevsFile", ".ignored")
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{150: "line 150 once more\n"}))
	expect(t, "targets", subjects(targets(t, dir, "a.txt", false)), []string{"130 again"})
}

func picks(found ...Target) []Pick {
	var out []Pick
	for _, target := range found {
		out = append(out, Pick{Path: target.Path, ID: target.ID, SHA: target.SHA})
	}
	return out
}

// show is a file's contents with the end as it is, which gittest.Output trims.
func show(t *testing.T, dir, spec string) string {
	t.Helper()
	result, err := gitexec.RunIn(t.Context(), dir, "show", spec)
	if err != nil {
		t.Fatal(err)
	}
	return result.Stdout
}

func log(t *testing.T, dir string) []string {
	t.Helper()
	return strings.Split(strings.TrimSpace(gittest.Output(t, dir, "log", "--format=%s", "main..HEAD")), "\n")
}

func read(t *testing.T, dir, name string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestCommitLeavesEverythingElse(t *testing.T) {
	dir := branch(t)
	// Staged: a line far above, another file, and a mode. Not staged: two hunks.
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{50: "fifty\nfifty and a half\n"}))
	gittest.WriteFile(t, dir, "b.txt", "one\nTWO\n")
	gittest.Run(t, dir, "add", "a.txt", "b.txt")
	gittest.Run(t, dir, "update-index", "--chmod=+x", "a.txt")
	work := edited(map[int]string{10: "TEN\n", 50: "fifty\nfifty and a half\n", 100: "HUNDRED\n"})
	gittest.WriteFile(t, dir, "a.txt", work)

	found := targets(t, dir, "a.txt", false)
	expect(t, "targets", subjects(found), []string{"1 ten", "81 hundred"})
	if err := Commit(t.Context(), dir, false, picks(found[1])); err != nil {
		t.Fatal(err)
	}
	expect(t, "log", log(t, dir), []string{"fixup! hundred", "other", "hundred", "ten"})
	if got := show(t, dir, "HEAD:a.txt"); got != edited(map[int]string{100: "HUNDRED\n"}) {
		t.Errorf("committed %q", got)
	}
	if got := show(t, dir, ":a.txt"); got != edited(map[int]string{50: "fifty\nfifty and a half\n", 100: "HUNDRED\n"}) {
		t.Errorf("staged %q", got)
	}
	expect(t, "files committed", strings.Fields(gittest.Output(t, dir, "show", "--format=", "--raw", "HEAD")),
		strings.Fields(gittest.Output(t, dir, "show", "--format=", "--raw", "HEAD", "--", "a.txt")))
	if mode := gittest.Output(t, dir, "ls-tree", "HEAD", "a.txt")[:6]; mode != "100644" {
		t.Errorf("mode committed = %s", mode)
	}
	if mode := gittest.Output(t, dir, "ls-files", "-s", "a.txt")[:6]; mode != "100755" {
		t.Errorf("mode staged = %s", mode)
	}
	if got := show(t, dir, ":b.txt"); got != "one\nTWO\n" {
		t.Errorf("b.txt staged %q", got)
	}
	if read(t, dir, "a.txt") != work {
		t.Error("the working tree changed")
	}
}

func TestCommitSeveralAndTidyFoldsThem(t *testing.T) {
	dir := branch(t)
	// Repeated text around both, and no newline at the end.
	gittest.CommitFile(t, dir, "c.txt", strings.Repeat("same\n", 60)+"end", "same")
	gittest.WriteFile(t, dir, "c.txt", strings.Repeat("same\n", 60)+"END")
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "TEN\nand more\n", 100: "HUNDRED\n"}))
	found := append(targets(t, dir, "a.txt", false), targets(t, dir, "c.txt", false)...)
	expect(t, "targets", subjects(found), []string{"1 ten", "80 hundred", "41 same"})
	if err := Commit(t.Context(), dir, false, picks(found...)); err != nil {
		t.Fatal(err)
	}
	expect(t, "log", log(t, dir)[:3], []string{"fixup! same", "fixup! hundred", "fixup! ten"})
	if status := gittest.Output(t, dir, "status", "--porcelain"); status != "" {
		t.Errorf("status = %q", status)
	}

	plan, err := git.PlanTidy(t.Context(), dir)
	if err != nil {
		t.Fatal(err)
	}
	var steps []git.TidyStep
	for _, commit := range plan.Commits {
		action := commit.Suggested
		if action == "" {
			action = git.TidyKeep
		}
		steps = append(steps, git.TidyStep{SHA: commit.SHA, Action: action})
	}
	if err := git.RunTidy(t.Context(), dir, plan.Head, steps); err != nil {
		t.Fatal(err)
	}
	expect(t, "log", log(t, dir), []string{"same", "other", "hundred", "ten"})
	if got := show(t, dir, "HEAD~3:a.txt"); got != numbered(1, 200, map[int]string{10: "TEN\nand more\n", 11: "eleven\n"}) {
		t.Errorf("ten is %q", got)
	}
}

func addHook(t *testing.T, dir, script string) {
	t.Helper()
	hook := filepath.Join(dir, ".git", "hooks", "pre-commit")
	if err := os.MkdirAll(filepath.Dir(hook), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(hook, []byte("#!/bin/sh\n"+script+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestAHookThatFormatsTheCommit(t *testing.T) {
	// Once, so what it did to the first is there to be undone by the second.
	const format = `[ -e .git/formatted ] && exit 0
touch .git/formatted
git show :a.txt | sed -e 's/;$//' > formatted
git update-index --cacheinfo "100644,$(git hash-object -w formatted),a.txt"
sed -e 's/;$//' a.txt > formatted && cp formatted a.txt
git update-index --add --cacheinfo "100644,$(git hash-object -w b.txt),made.txt"
cp b.txt made.txt; rm formatted`
	for _, staged := range []bool{false, true} {
		t.Run(fmt.Sprintf("staged %v", staged), func(t *testing.T) {
			dir := branch(t)
			addHook(t, dir, format)
			if !staged {
				gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{150: "fifty\n"}))
				gittest.Run(t, dir, "add", "a.txt")
			}
			gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "TEN;\n", 150: "fifty\n", 100: "HUNDRED\n"}))
			if staged {
				gittest.Run(t, dir, "add", "a.txt")
			}
			ours := func() []Pick {
				return picks(slices.DeleteFunc(targets(t, dir, "a.txt", staged), func(target Target) bool { return target.Subject == "base" })...)
			}
			// The second was worked out without what the hook did.
			err := Commit(t.Context(), dir, staged, ours())
			if err == nil || !strings.HasPrefix(err.Error(), "1 of 2 fixups committed. A hook changed") {
				t.Fatalf("err = %v", err)
			}
			if err := Commit(t.Context(), dir, staged, ours()); err != nil {
				t.Fatal(err)
			}
			if got := show(t, dir, "HEAD:a.txt"); got != edited(map[int]string{10: "TEN\n", 100: "HUNDRED\n"}) {
				t.Errorf("committed %q", got)
			}
			// Only the line that was left out, and nothing the hook did.
			expect(t, "staged", strings.Fields(gittest.Output(t, dir, "diff", "--cached", "--numstat")), []string{"1", "1", "a.txt"})
			expect(t, "not staged", strings.Fields(gittest.Output(t, dir, "diff", "--numstat")), nil)
		})
	}
}

// It formats and adds the files as they are on disk, whatever is staged or in conflict.
func TestAHookThatAddsWholeFiles(t *testing.T) {
	dir := branch(t)
	gittest.WriteFile(t, dir, "b.txt", "stashed\n")
	gittest.Run(t, dir, "stash", "-q")
	gittest.CommitFile(t, dir, "i.png", "\x00", "image")
	gittest.CommitFile(t, dir, "b.txt", "later\n", "later")
	if _, err := gitexec.RunIn(t.Context(), dir, "stash", "pop"); err == nil {
		t.Fatal("no conflict")
	}
	conflict := gittest.Output(t, dir, "ls-files", "-s", "b.txt")
	// An image staged one way and different on disk can't be merged with what the hook adds.
	gittest.WriteFile(t, dir, "i.png", "\x00staged")
	gittest.Run(t, dir, "add", "i.png")
	gittest.WriteFile(t, dir, "i.png", "\x00later")
	image := gittest.Output(t, dir, "ls-files", "-s", "i.png")
	addHook(t, dir, `for f in a.txt b.txt; do sed -e 's/;$//' $f > formatted; cp formatted $f; done; rm formatted; git add a.txt b.txt i.png`)
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{150: "own;\n"}))
	gittest.Run(t, dir, "add", "a.txt")
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "TEN;\n", 150: "own;\n"}))
	if err := Commit(t.Context(), dir, false, picks(targets(t, dir, "a.txt", false)...)); err != nil {
		t.Fatal(err)
	}
	if got := gittest.Output(t, dir, "ls-files", "-s", "b.txt"); got != conflict {
		t.Errorf("the conflict is now %q", got)
	}
	if got := gittest.Output(t, dir, "ls-files", "-s", "i.png"); got != image {
		t.Errorf("the image staged is now %q", got)
	}
	// What was staged by hand stays, and the hook's change elsewhere isn't undone.
	if got := show(t, dir, ":a.txt"); got != edited(map[int]string{10: "TEN\n", 150: "own;\n"}) {
		t.Errorf("staged %q", got)
	}
}

func TestWhatIsStagedMeanwhileIsKept(t *testing.T) {
	dir := branch(t)
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "TEN\n", 100: "HUNDRED\n"}))
	staged := edited(map[int]string{10: "TEN\n", 190: "mine\n"})
	gittest.WriteFile(t, dir, "mine", staged)
	addHook(t, dir, `unset GIT_INDEX_FILE; git update-index --cacheinfo "100644,$(git hash-object -w mine),a.txt"`)
	if err := Commit(t.Context(), dir, false, picks(targets(t, dir, "a.txt", false)...)); err == nil || !strings.HasPrefix(err.Error(), "1 of 2") {
		t.Errorf("err = %v", err)
	}
	if got := show(t, dir, ":a.txt"); got != staged {
		t.Errorf("staged %q", got)
	}
}

func TestLineEndingsAreKept(t *testing.T) {
	dir := branch(t)
	windows := func(text string) string { return strings.ReplaceAll(text, "\n", "\r\n") }
	gittest.CommitFile(t, dir, "w.txt", windows("one\ntwo\nthree\n"), "windows")
	gittest.Run(t, dir, "config", "core.autocrlf", "true")
	gittest.WriteFile(t, dir, "w.txt", windows("one\nTWO\nthree\n"))
	if err := Commit(t.Context(), dir, false, picks(targets(t, dir, "w.txt", false)...)); err != nil {
		t.Fatal(err)
	}
	if got := show(t, dir, "HEAD:w.txt"); got != windows("one\nTWO\nthree\n") {
		t.Errorf("committed %q", got)
	}
}

func TestTwoAtOnceCommitOnce(t *testing.T) {
	dir := branch(t)
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "TEN\n", 100: "HUNDRED\n"}))
	found := targets(t, dir, "a.txt", false)
	errs := make([]error, 3)
	var wg sync.WaitGroup
	for i, target := range []Target{found[0], found[0], found[1]} {
		wg.Go(func() { errs[i] = Commit(t.Context(), dir, false, picks(target)) })
	}
	wg.Wait()
	if errs[2] != nil || (errs[0] == nil) == (errs[1] == nil) {
		t.Errorf("errs = %v", errs)
	}
	made := log(t, dir)[:2]
	slices.Sort(made)
	expect(t, "log", made, []string{"fixup! hundred", "fixup! ten"})
	for _, at := range []string{"HEAD", "HEAD~1"} {
		subject, change := gittest.Output(t, dir, "log", "-1", "--format=%s", at), gittest.Output(t, dir, "show", "--format=", at)
		if strings.Contains(change, "+TEN") != (subject == "fixup! ten") {
			t.Errorf("%s has %s", subject, change)
		}
	}
	if status := gittest.Output(t, dir, "status", "--porcelain"); status != "" {
		t.Errorf("status = %q", status)
	}
}

func TestTheFilesOwnTextIsCommitted(t *testing.T) {
	for _, staged := range []bool{false, true} {
		dir := branch(t)
		gittest.WriteFile(t, dir, ".git/info/attributes", "*.txt diff=masked\n")
		gittest.Run(t, dir, "config", "diff.masked.textconv", "sed s/[tT][eE][nN]/XXX/")
		gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "TEN\n"}))
		if staged {
			gittest.Run(t, dir, "add", "a.txt")
		}
		if err := Commit(t.Context(), dir, staged, picks(targets(t, dir, "a.txt", staged)...)); err != nil {
			t.Fatal(err)
		}
		if got := show(t, dir, "HEAD:a.txt"); got != edited(map[int]string{10: "TEN\n"}) {
			t.Errorf("committed %q", got)
		}
	}
}

func TestNothingIsFetchedToFindATarget(t *testing.T) {
	from := branch(t)
	gittest.Run(t, from, "config", "uploadpack.allowFilter", "true")
	dir := filepath.Join(t.TempDir(), "partial")
	gittest.Run(t, from, "clone", "-q", "--filter=blob:none", "file://"+filepath.ToSlash(from), dir)
	gittest.Run(t, dir, "config", "user.email", "test@example.com")
	gittest.Run(t, dir, "config", "user.name", "Test")
	gittest.CommitFile(t, dir, "a.txt", edited(map[int]string{150: "mine\n"}), "mine")
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "TEN\n", 150: "MINE\n"}))
	missing := func() string { return gittest.Output(t, dir, "rev-list", "--objects", "--all", "--missing=print") }
	before := missing()
	if !strings.Contains(before, "\n?") {
		t.Fatal("nothing is missing to begin with")
	}
	expect(t, "targets", subjects(targets(t, dir, "a.txt", false)), nil)
	if missing() != before {
		t.Error("it fetched")
	}
}

func TestAHookRefusingTheSecondCommitKeepsTheFirst(t *testing.T) {
	dir := branch(t)
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "TEN\n", 100: "HUNDRED\n"}))
	addHook(t, dir, "! git diff --cached | grep -q HUNDRED")
	err := Commit(t.Context(), dir, false, picks(targets(t, dir, "a.txt", false)...))
	if err == nil || !strings.HasPrefix(err.Error(), "1 of 2 fixups committed.") {
		t.Fatalf("the second commit = %v", err)
	}
	expect(t, "log", log(t, dir)[:2], []string{"fixup! ten", "other"})
	expect(t, "status", strings.Fields(gittest.Output(t, dir, "status", "--porcelain")), []string{"M", "a.txt"})
	expect(t, "targets left", subjects(targets(t, dir, "a.txt", false)), []string{"80 hundred"})
}

func TestCommitAStagedHunk(t *testing.T) {
	dir := branch(t)
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "TEN\n", 100: "HUNDRED\n"}))
	gittest.Run(t, dir, "add", "a.txt")
	gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "TEN\n", 100: "HUNDRED\n", 190: "x\n"}))
	found := targets(t, dir, "a.txt", true)
	expect(t, "targets", subjects(found), []string{"1 ten", "80 hundred"})
	if err := Commit(t.Context(), dir, true, picks(found[0])); err != nil {
		t.Fatal(err)
	}
	if got := show(t, dir, "HEAD:a.txt"); got != edited(map[int]string{10: "TEN\n"}) {
		t.Errorf("committed %q", got)
	}
	if got := show(t, dir, ":a.txt"); got != edited(map[int]string{10: "TEN\n", 100: "HUNDRED\n"}) {
		t.Errorf("staged %q", got)
	}
}

func TestCommitRefusedLeavesTheIndex(t *testing.T) {
	for _, test := range []struct {
		name, want string
		staged     map[int]string
		before     func(t *testing.T, dir string, picked []Pick)
	}{
		{"by a hook", "", nil, func(t *testing.T, dir string, _ []Pick) {
			addHook(t, dir, "exit 1")
		}},
		{"as the hunk has changed", errChanged.Message, nil, func(t *testing.T, dir string, _ []Pick) {
			gittest.WriteFile(t, dir, "a.txt", edited(map[int]string{10: "10\n"}))
		}},
		{"as its commit has", errChanged.Message, nil, func(t *testing.T, _ string, picked []Pick) {
			picked[0].SHA = strings.Repeat("0", 40)
		}},
		{"as staged lines are next to it", errTooNear.Message, map[int]string{12: "twelve\n"}, func(*testing.T, string, []Pick) {}},
	} {
		t.Run(test.name, func(t *testing.T) {
			dir := branch(t)
			gittest.WriteFile(t, dir, "a.txt", edited(test.staged))
			gittest.Run(t, dir, "add", "a.txt")
			work := map[int]string{11: "ELEVEN\n"}
			for at, text := range test.staged {
				work[at] = text
			}
			gittest.WriteFile(t, dir, "a.txt", edited(work))
			picked := picks(targets(t, dir, "a.txt", false)...)
			if len(picked) != 1 {
				t.Fatalf("picked %v", picked)
			}
			test.before(t, dir, picked)
			index, head := gittest.Output(t, dir, "ls-files", "-s"), gittest.Output(t, dir, "rev-parse", "HEAD")
			err := Commit(t.Context(), dir, false, picked)
			if err == nil || (test.want != "" && err.Error() != test.want) {
				t.Errorf("err = %v", err)
			}
			if got := gittest.Output(t, dir, "ls-files", "-s"); got != index {
				t.Errorf("index = %q, was %q", got, index)
			}
			if got := gittest.Output(t, dir, "rev-parse", "HEAD"); got != head {
				t.Error("something was committed")
			}
		})
	}
}
