package moved

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gspeager/current-client/internal/gittest"
)

const total = `func total(items []Item) int {
	sum := 0
	for _, item := range items {
		sum += item.Price * item.Count
	}
	return sum
}
`

const describe = `func describe(order Order) string {
	name := strings.TrimSpace(order.Name)
	if name == "" {
		name = "Unnamed order"
	}
	return name + " for " + order.Customer
}
`

// found writes a block as "from:line > to:line moved/changed".
func found(t *testing.T, before, after map[string]string) []string {
	t.Helper()
	repo := gittest.InitRepo(t)
	gittest.WriteFile(t, repo, "keep.txt", "keep\n")
	for name, content := range before {
		gittest.WriteFile(t, repo, name, content)
	}
	gittest.Run(t, repo, "add", "-A")
	gittest.Run(t, repo, "commit", "-q", "-m", "before")
	for name := range before {
		if _, kept := after[name]; !kept {
			gittest.Run(t, repo, "rm", "-q", name)
		}
	}
	for name, content := range after {
		gittest.WriteFile(t, repo, name, content)
	}
	gittest.Run(t, repo, "add", "-A")
	report, err := Find(context.Background(), repo, nil, "--cached")
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	moved, changed := 0, 0
	for _, b := range report.Blocks {
		moved, changed = moved+b.Moved, changed+b.Changed
		if b.From.OrigPath != "" {
			b.From.Path = b.From.OrigPath + "=" + b.From.Path
		}
		out = append(out, fmt.Sprintf("%s:%d > %s:%d %d/%d", b.From.Path, b.From.Line, b.To.Path, b.To.Line, b.Moved, b.Changed))
	}
	if moved != report.Moved || changed != report.Changed {
		t.Errorf("the report says %d and %d, its blocks %d and %d", report.Moved, report.Changed, moved, changed)
	}
	return out
}

const elsewhere = "var somethingElse = compute(everything, everywhere)\n"

func numbered(from, to int) string {
	var b strings.Builder
	for i := from; i <= to; i++ {
		fmt.Fprintf(&b, "var number%d = compute(first%d, second%d)\n", i, i, i)
	}
	return b.String()
}

func within(code string) string {
	return "    " + strings.TrimSuffix(strings.ReplaceAll(code, "\n", "\n    "), "    ")
}

func setup(name, indent string) string {
	return "def test_" + name + "():\n" + indent + "client = make_client(settings)\n" + indent + "client.login(user, password)\n" +
		indent + "response = client.get(address)\n\n" + indent + "assert response.status == " + name + "\n"
}

func TestFind(t *testing.T) {
	const shop, ship = "package shop\n\n", "package shop\n\nvar rate = 3\n\n"
	// Enough of its own that Git doesn't read a new file as an old one renamed.
	var other strings.Builder
	for i := range 40 {
		fmt.Fprintf(&other, "var other%d = %d\n", i, i*i)
	}
	indented := "\t" + strings.ReplaceAll(strings.TrimSuffix(total, "\n"), "\n", "\n\t") + "\n"
	tests := []struct {
		name          string
		before, after map[string]string
		want          []string
	}{
		{
			"from one file to another",
			map[string]string{"a.go": shop + total + "\n" + describe, "b.go": ship},
			map[string]string{"a.go": shop + describe, "b.go": ship + total},
			[]string{"a.go:3 > b.go:5 7/0"},
		},
		{
			"split between two files",
			map[string]string{"a.go": shop + total + "\n" + describe + "\nvar left = 1\n"},
			map[string]string{"a.go": shop + "var left = 1\n", "b.go": shop + total, "c.go": shop + describe},
			[]string{"a.go:3 > b.go:3 7/0", "a.go:11 > c.go:3 7/0"},
		},
		{
			"with a line changed, one added and one taken out",
			map[string]string{"a.go": shop + total + "\n" + describe, "b.go": ship},
			map[string]string{"a.go": shop, "b.go": ship +
				strings.Replace(total, "item.Price * item.Count", "item.Cost * item.Count", 1) + "\n" +
				strings.Replace(strings.Replace(describe, "\tif name", "\tlog(name)\n\tif name", 1), "\t\tname = \"Unnamed order\"\n", "", 1)},
			[]string{"a.go:3 > b.go:5 13/3"},
		},
		{
			"indented differently",
			map[string]string{"a.go": shop + total, "b.go": ship},
			map[string]string{"a.go": shop, "b.go": ship + "if ready {\n" + indented + "}\n"},
			[]string{"a.go:3 > b.go:6 7/0"},
		},
		{
			"within a file",
			map[string]string{"a.go": shop + total + "\n" + describe},
			map[string]string{"a.go": shop + describe + "\n" + total},
			[]string{"a.go:3 > a.go:11 7/0"},
		},
		{
			"out of a file that is renamed",
			map[string]string{"a.go": shop + total + "\n" + describe + strings.Repeat("\nvar kept = 1\n", 12), "b.go": ship},
			map[string]string{"z.go": shop + describe + strings.Repeat("\nvar kept = 1\n", 12), "b.go": ship + total},
			[]string{"a.go=z.go:3 > b.go:5 7/0"},
		},
		{
			"indented where it was",
			map[string]string{"a.go": shop + total},
			map[string]string{"a.go": shop + "if ready {\n" + indented + "}\n"},
			nil,
		},
		{
			"indented again, with lines it repeats",
			map[string]string{"t.py": setup("one", "    ") + "\n" + setup("two", "    ")},
			map[string]string{"t.py": setup("one", "\t") + "\n" + setup("two", "\t")},
			nil,
		},
		{
			"indented again under a new line, with the space between changed",
			map[string]string{"t.py": setup("one", "    ") + "\n\n" + setup("two", "    ") + "\n\n" + setup("three", "    ")},
			map[string]string{"t.py": "class TestOrders:\n" + within(setup("one", "    ")+"\n"+setup("two", "    ")+"\n"+setup("three", "    "))},
			nil,
		},
		{
			"indented where it was, and copied to another file",
			map[string]string{"a.go": shop + total, "b.go": ship},
			map[string]string{"a.go": shop + "if ready {\n" + indented + "}\n", "b.go": ship + total},
			nil,
		},
		{
			"with new code in its place that has one of its lines",
			map[string]string{"a.go": shop + numbered(1, 7), "b.go": ship},
			map[string]string{"a.go": shop + "func other() {\n\t" + numbered(4, 4) + "}\n", "b.go": ship + numbered(1, 7)},
			[]string{"a.go:3 > b.go:5 7/0"},
		},
		{
			"with a line from elsewhere in one of two edits",
			map[string]string{"a.go": shop + numbered(1, 24), "c.go": ship + elsewhere, "b.go": ship},
			map[string]string{"a.go": shop, "c.go": ship, "b.go": ship + numbered(1, 6) + elsewhere + numbered(8, 15) +
				"var changed = 1\n" + numbered(17, 24)},
			[]string{"a.go:3 > b.go:5 22/2"},
		},
		{
			"lines many files share",
			map[string]string{
				"a.go": "package shop\n\nimport (\n\t\"example.com/shop/internal/prices\"\n\t\"example.com/shop/internal/orders\"\n)\n\n\tif err != nil {\n\t\treturn nil, err\n\t}\n}\n",
				"a.ts": "import {\n  PriceService,\n  OrderService,\n} from '@shop/services'\nimport { useMemo } from 'react'\n",
			},
			map[string]string{
				"b.go": other.String() + "import (\n\t\"example.com/shop/internal/prices\"\n\t\"example.com/shop/internal/orders\"\n)\n\n\tif err != nil {\n\t\treturn nil, err\n\t}\n}\n",
				"b.ts": other.String() + "import {\n  PriceService,\n  OrderService,\n} from '@shop/services'\nimport { useMemo } from 'react'\n",
			},
			nil,
		},
		{
			"a line that is everywhere in the change",
			map[string]string{"a.txt": strings.Repeat("the same long sentence again\nand another one just like it\n", 6)},
			map[string]string{"b.go": other.String() + "the same long sentence again\nand another one just like it\n"},
			nil,
		},
		{
			"a line that is everywhere it went",
			map[string]string{"a.txt": "the same long sentence again\nand another one just like it\n"},
			map[string]string{"b.go": other.String() + strings.Repeat("the same long sentence again\nand another one just like it\n", 6)},
			nil,
		},
		{
			"from two places in a file to one",
			map[string]string{"a.go": shop + total + "\nvar left = 1\n" + describe, "b.go": ship},
			map[string]string{"a.go": shop + "var left = 1\n", "b.go": ship + total + "\n" + describe},
			[]string{"a.go:3 > b.go:5 7/0", "a.go:12 > b.go:13 7/0"},
		},
		{
			"with too much between to be one block",
			map[string]string{"a.go": shop + total + "\n" + describe, "b.go": ship},
			map[string]string{"a.go": shop, "b.go": ship + total + other.String()[:120] + "\n" + describe},
			[]string{"a.go:3 > b.go:5 7/0", "a.go:11 > b.go:20 7/0"},
		},
		{
			"where a few of its lines are elsewhere too",
			map[string]string{"a.go": shop + total, "b.go": ship, "c.go": ship},
			map[string]string{"a.go": shop, "b.go": ship + "\tfor _, item := range items {\n\t\tsum += item.Price * item.Count\n", "c.go": ship + total},
			[]string{"a.go:3 > c.go:5 7/0"},
		},
		{
			"mostly rewritten",
			map[string]string{"a.go": shop + total + "\n" + describe},
			map[string]string{"a.go": shop, "b.go": ship + "func describe(order Order) string {\n\ta := 1\n\tb := 2\n\tc := 3\n\td := 4\n\te := 5\n\treturn name + \" for \" + order.Customer\n}\n"},
			nil,
		},
		{
			"a lockfile",
			map[string]string{"go.sum": total},
			map[string]string{"Cargo.lock": "first\n" + total + strings.Repeat("more of it\n", 20)},
			nil,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := found(t, tt.before, tt.after); strings.Join(got, "\n") != strings.Join(tt.want, "\n") {
				t.Errorf("got  %q\nwant %q", got, tt.want)
			}
		})
	}
}

func TestFindIsQuickOnALargeChange(t *testing.T) {
	var removed, added []line
	for i := range 200_000 {
		l := line{letters: 20}
		l.Text = fmt.Sprintf("a line of the file, number %d", i%60_000)
		l.Line, l.OldPath = i+1, "a.txt"
		removed = append(removed, l)
		l.Hunk, l.Added, l.OldPath, l.NewPath = 1, true, "", "b.txt"
		added = append(added, l)
	}
	start := time.Now()
	if report := find(removed, added); report.Moved != 200_000 {
		t.Errorf("moved = %d", report.Moved)
	}
	if took := time.Since(start); took > 5*time.Second {
		t.Errorf("took %v", took)
	}
}

func TestUncommittedMovesByWhatIsStaged(t *testing.T) {
	repo := gittest.InitRepo(t)
	gittest.WriteFile(t, repo, "a.go", "package shop\n\n"+total+"\n"+describe)
	gittest.Run(t, repo, "add", "-A")
	gittest.Run(t, repo, "commit", "-q", "-m", "before")
	gittest.WriteFile(t, repo, "a.go", "package shop\n\n"+describe)
	gittest.Run(t, repo, "add", "-A")
	gittest.WriteFile(t, repo, "a.go", "package shop\n")
	gittest.WriteFile(t, repo, "b c.go", "package shop\n\n"+total+"\n"+describe)
	index := gittest.Output(t, repo, "diff", "--cached")

	ctx := context.Background()
	if staged, err := Staged(ctx, repo); err != nil || len(staged.Blocks) != 0 {
		t.Errorf("staged = %+v, %v", staged, err)
	}
	unstaged, err := Unstaged(ctx, repo)
	if err != nil || len(unstaged.Blocks) != 1 {
		t.Fatalf("unstaged = %+v, %v; want only what the index still holds", unstaged, err)
	}
	if b := unstaged.Blocks[0]; b.From != (Place{Path: "a.go", Line: 3}) || b.To != (Place{Path: "b c.go", Line: 11}) {
		t.Errorf("from %+v to %+v", b.From, b.To)
	}
	if after := gittest.Output(t, repo, "diff", "--cached"); after != index {
		t.Errorf("the index changed: %s", after)
	}
	gittest.Run(t, repo, "add", "-A")
	if staged, err := Staged(ctx, repo); err != nil || staged.Moved != 15 {
		t.Errorf("staged = %+v, %v; want both functions", staged, err)
	}
}

func TestPartialCloneFetchesAndKeepsNothing(t *testing.T) {
	origin := gittest.InitRepo(t)
	gittest.Run(t, origin, "config", "uploadpack.allowFilter", "true")
	gittest.CommitFile(t, origin, "a.go", total, "one")
	gittest.CommitFile(t, origin, "a.go", "package a\n", "two")
	gittest.CommitFile(t, origin, "a.go", "package b\n", "three")
	clone := filepath.Join(t.TempDir(), "clone")
	gittest.Run(t, origin, "clone", "-q", "--filter=blob:none", "file://"+filepath.ToSlash(origin), clone)
	objects := func() string {
		return gittest.Run(t, clone, "count-objects", "-v") +
			gittest.Run(t, clone, "rev-list", "--objects", "--all", "--missing=print")
	}
	before := objects()

	report, err := Find(context.Background(), clone, nil, "HEAD~2", "HEAD~1")
	if err != nil || len(report.Blocks) != 0 {
		t.Errorf("without the old versions: %v, %v", report, err)
	}
	gittest.WriteFile(t, clone, "a.go", "package b\n\n"+total)
	gittest.Run(t, clone, "config", "user.name", "Test")
	if _, err := Unstaged(context.Background(), clone); err != nil {
		t.Error(err)
	}
	if after := objects(); after != before {
		t.Errorf("objects before:\n%s\nand after:\n%s", before, after)
	}
}
