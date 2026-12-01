package app

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gspeager/current-client/core/gitexec"
)

// TestNewAreasTiming times the calls behind Explore, Handoff, Read through, the
// worktree board, the conflict grid, hooks, blame and Go to anything, and counts
// the git processes each starts, which is what costs most on Windows.
// Opt-in: NEW_AREAS_TIMING=1 go test -run TestNewAreasTiming -v ./app
//
// AUDIT_REPO=<path> times an existing repository instead of a generated one,
// leaving out the calls that change it; AUDIT_BRANCH names its branch to read
// through (default feature/big) and AUDIT_BLAME its file to blame. AUDIT_COMMANDS=1
// lists each call's git commands, AUDIT_TOPICS sets the generated topic branches
// (default 25, at least 3), and AUDIT_OUT=<dir> keeps the generated repository.
func TestNewAreasTiming(t *testing.T) {
	if os.Getenv("NEW_AREAS_TIMING") == "" {
		t.Skip("set NEW_AREAS_TIMING=1")
	}
	configHome := t.TempDir()
	t.Setenv("APPDATA", configHome)
	t.Setenv("XDG_CONFIG_HOME", configHome)
	t.Setenv("HOME", configHome)
	// As the app does at start: on Windows, the real git behind the launcher.
	gitexec.SetDefaultBinary("")
	t.Cleanup(func() { gitexec.SetDefaultBinary("git") })

	dir := os.Getenv("AUDIT_REPO")
	branch := os.Getenv("AUDIT_BRANCH")
	if branch == "" {
		branch = "feature/big"
	}
	generated := dir == ""
	if generated {
		dir = generateAuditRepo(t)
	}
	trace := filepath.Join(t.TempDir(), "trace2.log")
	t.Setenv("GIT_TRACE2", trace)
	// AUDIT_COMMANDS=1 lists each call's git commands.
	listCommands := os.Getenv("AUDIT_COMMANDS") != ""
	procs := func() int {
		b, _ := os.ReadFile(trace)
		n := 0
		for _, line := range strings.Split(string(b), "\n") {
			if _, args, ok := strings.Cut(line, " start "); ok {
				n++
				if listCommands {
					t.Logf("    %.160s", args)
				}
			}
		}
		os.Remove(trace)
		return n
	}
	ctx := context.Background()
	timeIt := func(name string, fn func() (int, error)) {
		procs()
		s := time.Now()
		n, err := fn()
		t.Logf("%-46s %8s  git=%-5d items=%-6d err=%v", name, time.Since(s).Round(time.Millisecond), procs(), n, err)
	}

	timeIt("baseline: git rev-parse HEAD", func() (int, error) { _, err := gitexec.RunIn(ctx, dir, "rev-parse", "HEAD"); return 1, err })
	explore := &ExploreService{}
	t.Log("— Explore")
	timeIt("Files HEAD (code map)", func() (int, error) { r, err := explore.Files(ctx, dir, "HEAD"); return len(r), err })
	timeIt("Activity (code map heat)", func() (int, error) { r, err := explore.Activity(ctx, dir); return len(r.Files), err })
	timeIt("Changes working", func() (int, error) {
		r, err := explore.Changes(ctx, dir, ExploreComparison{Kind: "working"})
		return len(r.Files), err
	})
	timeIt("Changes branch", func() (int, error) {
		r, err := explore.Changes(ctx, dir, ExploreComparison{Kind: "branch", Ref: branch})
		return len(r.Files), err
	})
	tags, _ := (&TagService{}).ListTags(dir)
	lastTag := ""
	if len(tags) > 0 {
		lastTag = tags[0].Name
	}
	timeIt("Changes release (since "+lastTag+")", func() (int, error) {
		r, err := explore.Changes(ctx, dir, ExploreComparison{Kind: "release", Ref: lastTag})
		return len(r.Files), err
	})
	timeIt("Timeline release", func() (int, error) {
		r, err := explore.Timeline(ctx, dir, ExploreComparison{Kind: "release", Ref: lastTag})
		return len(r.Commits), err
	})
	timeIt("Timeline branch", func() (int, error) {
		r, err := explore.Timeline(ctx, dir, ExploreComparison{Kind: "branch", Ref: branch})
		return len(r.Commits), err
	})
	if len(tags) > 4 {
		older := tags[4].Name
		timeIt("Timeline release (since "+older+")", func() (int, error) {
			r, err := explore.Timeline(ctx, dir, ExploreComparison{Kind: "release", Ref: older})
			return len(r.Commits), err
		})
	}
	timeIt("Structure root (cold)", func() (int, error) { r, err := explore.Structure(ctx, dir, "", nil); return len(r.Nodes), err })
	timeIt("Structure root (again)", func() (int, error) { r, err := explore.Structure(ctx, dir, "", nil); return len(r.Nodes), err })
	firstFolder := ""
	if r, err := explore.Structure(ctx, dir, "", nil); err == nil && len(r.Nodes) > 0 {
		firstFolder = r.Nodes[0].Path
	}
	timeIt("Structure into "+firstFolder, func() (int, error) {
		r, err := explore.Structure(ctx, dir, firstFolder, nil)
		return len(r.Nodes), err
	})
	timeIt("Structure root vs branch", func() (int, error) {
		r, err := explore.Structure(ctx, dir, "", &ExploreComparison{Kind: "branch", Ref: branch})
		return len(r.Nodes), err
	})

	t.Log("— Read through / Handoff")
	rt := &ReadThroughService{}
	req := ReadThroughRequest{Ref: "refs/heads/" + branch}
	var info ReadThroughInfo
	timeIt("Open", func() (int, error) { r, err := rt.Open(ctx, dir, req); info = r; return len(r.Files), err })
	timeIt("Progress (status bar)", func() (int, error) { r, err := rt.Progress(ctx, dir, req); return r.Files, err })
	timeIt("Standing", func() (int, error) { _, err := rt.Standing(ctx, info); return 1, err })
	timeIt("Conflicts", func() (int, error) { _, err := rt.Conflicts(ctx, info); return 1, err })
	timeIt("Conflicts (again)", func() (int, error) { _, err := rt.Conflicts(ctx, info); return 1, err })
	timeIt("Findings", func() (int, error) { r, err := rt.Findings(info); return len(r.Findings), err })
	timeIt("Rework", func() (int, error) { r, err := rt.Rework(ctx, info); return len(r.Files), err })
	timeIt("Structure (change)", func() (int, error) { r, err := rt.Structure(ctx, info); return len(r.Areas), err })
	timeIt("Notes", func() (int, error) { r, err := rt.Notes(info); return len(r), err })
	if len(info.Files) > 0 {
		f := info.Files[0]
		timeIt("FileDiff "+f.Path, func() (int, error) {
			r, err := rt.FileDiff(info, f.OrigPath, f.Path, false, false)
			return len(r.Hunks), err
		})
		// Marking a file read and editing one change the repository, so only a generated one.
		if generated {
			timeIt("SetRead (1 file)", func() (int, error) { return 1, rt.SetRead(info, info.Files[:1], true) })
		}
		timeIt("SinceDiff "+f.Path, func() (int, error) { r, err := rt.SinceDiff(info, f.Path, false, false); return len(r.Hunks), err })
	}
	timeIt("TaskService.Results", func() (int, error) { r, err := (&TaskService{}).Results(dir); return len(r), err })

	t.Log("— Worktrees, conflicts, hooks")
	worktrees := &WorktreeService{}
	timeIt("WorktreeService.List", func() (int, error) { r, err := (&WorktreeService{}).List(dir); return len(r), err })
	timeIt("WorktreeService.Board (cold)", func() (int, error) { r, err := worktrees.Board(dir); return len(r.Columns), err })
	timeIt("WorktreeService.Board (nothing changed)", func() (int, error) { r, err := worktrees.Board(dir); return len(r.Columns), err })
	if generated {
		os.WriteFile(filepath.Join(dir, "web/src/m001/c01.ts"), []byte("edited\n"), 0o644)
		timeIt("WorktreeService.Board (one edit)", func() (int, error) { r, err := worktrees.Board(dir); return len(r.Columns), err })
	}
	timeIt("OverlapService.Grid (cold)", func() (int, error) {
		r, err := (&OverlapService{}).Grid(dir)
		t.Logf("    grid: %d branches, %d conflicting pairs, %d unchecked, %d maybe merged", len(r.Branches), len(r.Conflicts), len(r.Unchecked), r.MaybeMerged)
		return len(r.Branches), err
	})
	timeIt("OverlapService.Grid (again)", func() (int, error) { r, err := (&OverlapService{}).Grid(dir); return len(r.Branches), err })
	timeIt("HookService.Hooks", func() (int, error) { r, err := (&HookService{}).Hooks(dir); return len(r.Hooks), err })

	t.Log("— Blame, search, History filters")
	churned := os.Getenv("AUDIT_BLAME")
	if churned == "" {
		churned = "internal/p000/f01.go"
	}
	timeIt("GetBlame "+churned, func() (int, error) { r, err := (&BlameService{}).GetBlame(dir, churned); return len(r), err })
	timeIt("GetBlameAt HEAD~50", func() (int, error) {
		r, err := (&BlameService{}).GetBlameAt(dir, churned, "HEAD~50")
		return len(r), err
	})
	timeIt("GetFileHistory (Structure's latest)", func() (int, error) {
		r, err := (&HistoryService{}).GetFileHistory(dir, churned, 200, 0)
		return len(r), err
	})
	for _, q := range []string{"f0", "fix", "p01"} {
		timeIt("SearchService.InRepository "+q, func() (int, error) {
			r, err := (&SearchService{}).InRepository(ctx, dir, q)
			return len(r.Files) + len(r.Commits) + len(r.Branches), err
		})
	}
	timeIt("GetHistory author+since filter", func() (int, error) {
		r, err := (&HistoryService{}).GetHistory(ctx, dir, 200, 0, HistoryFilterInfo{Ref: "--all", Author: "Author 07", Since: "90 days ago"})
		return len(r), err
	})
}

// generateAuditRepo writes a repository shaped like a real project: Go and
// TypeScript packages importing each other, 20,000 commits by 40 authors over two
// years, tags, a long feature branch with work it rewrote, 25 topic branches,
// three worktrees and uncommitted changes.
func generateAuditRepo(t *testing.T) string {
	const pkgs, filesPer, linesPer, commits, authors = 120, 30, 80, 20000, 40
	const branchFrom, branchCommits, tagEvery = 400, 150, 1000
	topics := 25
	if n, err := strconv.Atoi(os.Getenv("AUDIT_TOPICS")); err == nil && n >= 3 {
		topics = n
	}
	dir := t.TempDir()
	// AUDIT_OUT keeps the generated repository, for timing by hand.
	if out := os.Getenv("AUDIT_OUT"); out != "" {
		dir = filepath.Join(out, "repo")
		os.MkdirAll(dir, 0o755)
	}
	run := func(in *os.File, d string, args ...string) {
		cmd := exec.Command("git", args...)
		cmd.Dir = d
		if in != nil {
			cmd.Stdin = in
		}
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	run(nil, dir, "init", "-q", "-b", "main")
	start := time.Now()

	type file struct {
		path  string
		lines []string
	}
	var files []*file
	for p := 0; p < pkgs; p++ {
		for f := 0; f < filesPer; f++ {
			var fl file
			if p%2 == 0 {
				fl.path = fmt.Sprintf("internal/p%03d/f%02d.go", p, f)
				fl.lines = []string{fmt.Sprintf("package p%03d", p), "", "import (", "\t\"fmt\""}
				for _, q := range []int{(p + 2) % pkgs, (p*7 + 4) % pkgs} {
					if q%2 == 0 && q != p {
						fl.lines = append(fl.lines, fmt.Sprintf("\t\"example.com/audit/internal/p%03d\"", q))
					}
				}
				fl.lines = append(fl.lines, ")", "")
				for len(fl.lines) < linesPer {
					fl.lines = append(fl.lines, fmt.Sprintf("func F%02d_%d() { fmt.Println(%d) }", f, len(fl.lines), len(fl.lines)))
				}
			} else {
				fl.path = fmt.Sprintf("web/src/m%03d/c%02d.ts", p, f)
				for _, q := range []int{(p + 2) % pkgs, (p*5 + 3) % pkgs} {
					if q%2 == 1 && q != p {
						fl.lines = append(fl.lines, fmt.Sprintf("import { c%d } from '../m%03d/c%02d'", f, q, f))
					}
				}
				for len(fl.lines) < linesPer {
					fl.lines = append(fl.lines, fmt.Sprintf("export const v%d = %d", len(fl.lines), len(fl.lines)))
				}
			}
			files = append(files, &fl)
		}
	}

	script := filepath.Join(t.TempDir(), "audit.fi")
	f, err := os.Create(script)
	if err != nil {
		t.Fatal(err)
	}
	w := bufio.NewWriterSize(f, 1<<20)
	data := func(s string) { fmt.Fprintf(w, "data %d\n%s\n", len(s), s) }
	blob := func(fl *file) {
		fmt.Fprintf(w, "M 100644 inline %s\n", fl.path)
		data(strings.Join(fl.lines, "\n") + "\n")
	}
	begin := time.Now().Add(-730 * 24 * time.Hour).Unix()
	mark := 0
	when := func(c int) int64 { return begin + int64(c)*730*86400/int64(commits+branchCommits) }
	commit := func(ref string, from int, c int, author int, msg string) int {
		mark++
		fmt.Fprintf(w, "commit %s\nmark :%d\ncommitter Author %02d <a%02d@example.com> %d +0000\n", ref, mark, author, author, when(c))
		data(msg)
		if from > 0 {
			fmt.Fprintf(w, "from :%d\n", from)
		}
		return mark
	}
	edit := func(fl *file, c int) {
		l := 6 + (c*31)%(len(fl.lines)-6)
		fl.lines[l] = fmt.Sprintf("%s // edit %d", strings.SplitN(fl.lines[l], " // edit", 2)[0], c)
		if c%5 == 0 {
			fl.lines = append(fl.lines, fmt.Sprintf("// added in %d", c))
		}
	}
	prefixes := []string{"feat: ", "fix: ", "chore: ", "refactor: ", "docs: ", ""}
	head := commit("refs/heads/main", 0, 0, 0, "initial import")
	fmt.Fprintf(w, "M 100644 inline go.mod\n")
	data("module example.com/audit\n\ngo 1.26\n")
	fmt.Fprintf(w, "M 100644 inline web/tsconfig.json\n")
	data("{ \"compilerOptions\": { \"strict\": true } }\n")
	for _, fl := range files {
		blob(fl)
	}
	marks := []int{head}
	var branchBase int
	for c := 1; c < commits; c++ {
		// Some authors write most of it, as in a real project.
		author := (c * c) % authors
		if c%3 != 0 {
			author %= 8
		}
		head = commit("refs/heads/main", head, c, author, fmt.Sprintf("%schange %d", prefixes[c%len(prefixes)], c))
		for k := 0; k <= c%3; k++ {
			fl := files[(c*13+k*977)%len(files)]
			edit(fl, c)
			blob(fl)
		}
		marks = append(marks, head)
		if c%tagEvery == 0 {
			fmt.Fprintf(w, "reset refs/tags/v1.%d.0\nfrom :%d\n\n", c/tagEvery, head)
		}
		if c == commits-branchFrom {
			branchBase = head
		}
	}
	// The feature branch: 300 files over 150 commits, often rewriting its own lines.
	bhead := branchBase
	for c := 0; c < branchCommits; c++ {
		bhead = commit("refs/heads/feature/big", bhead, commits-branchFrom+c, 3, fmt.Sprintf("feat(big): step %d", c))
		for k := 0; k < 4; k++ {
			fl := files[((c*4+k)%300)*11%len(files)]
			edit(fl, 900000+c)
			blob(fl)
		}
	}
	for b := 0; b < topics; b++ {
		base := marks[commits-50-b*120]
		commit(fmt.Sprintf("refs/heads/topic-%02d", b), base, commits-50-b*120, 9, fmt.Sprintf("fix: topic %d", b))
		fl := files[((commits-50-b*120)*13)%len(files)]
		edit(fl, 800000+b)
		blob(fl)
	}
	w.Flush()
	f.Close()
	in, _ := os.Open(script)
	run(in, dir, "fast-import", "--quiet")
	in.Close()
	run(nil, dir, "checkout", "-q", "-f", "main")
	run(nil, dir, "config", "user.name", "Audit")
	run(nil, dir, "config", "user.email", "audit@example.com")
	for i, b := range []string{"feature/big", "topic-01", "topic-02"} {
		wt := filepath.Join(filepath.Dir(dir), fmt.Sprintf("wt%d", i))
		run(nil, dir, "worktree", "add", "-q", wt, b)
		for k := 0; k < 20; k++ {
			p := filepath.Join(wt, files[k*37].path)
			os.WriteFile(p, []byte("changed in the worktree\n"), 0o644)
		}
	}
	for k := 0; k < 50; k++ {
		os.WriteFile(filepath.Join(dir, files[k*53].path), []byte("uncommitted\n"), 0o644)
	}
	t.Logf("setup: %s (%d commits, %d files, %d topics, 3 worktrees) in %s", time.Since(start).Round(time.Second), commits+branchCommits+topics, len(files)+2, topics, dir)
	return dir
}
