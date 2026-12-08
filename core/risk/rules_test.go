package risk

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
	"testing"

	"github.com/gspeager/current-client/core/gitexec"
	"github.com/gspeager/current-client/internal/gittest"
)

// Each case is a commit and then a change to it, checked when staged and as a
// range once committed. "" deletes the file.
type ruleCase struct {
	name   string
	before map[string]string
	after  map[string]string
	want   []Finding
}

func checkBoth(t *testing.T, rule string, cases []ruleCase) {
	t.Helper()
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			dir := newRepo(t)
			write := func(files map[string]string) {
				for _, name := range slices.Sorted(maps.Keys(files)) {
					if files[name] == "" {
						gittest.Run(t, dir, "rm", "-q", "--", name)
					} else {
						stage(t, dir, name, files[name])
					}
				}
			}
			write(c.before)
			gittest.Run(t, dir, "commit", "-q", "--allow-empty", "-m", "before")
			write(c.after)
			want := mapped(c.want, rule)
			staged := withRule(check(t, dir), rule)
			if !slices.Equal(staged, want) {
				t.Errorf("staged:\n got %+v\nwant %+v", staged, want)
			}
			gittest.Run(t, dir, "commit", "-q", "-m", "after")
			ranged := withRule(checkRange(t, dir, "HEAD~1", "HEAD").Findings, rule)
			if !slices.Equal(ranged, want) {
				t.Errorf("range:\n got %+v\nwant %+v", ranged, want)
			}
			if off := checkRange(t, dir, "HEAD~1", "HEAD", rule).Findings; len(withRule(off, rule)) != 0 {
				t.Errorf("turned off: %+v", off)
			}
		})
	}
}

func mapped(findings []Finding, rule string) []Finding {
	var all []Finding
	for _, finding := range findings {
		finding.Rule = rule
		all = append(all, finding)
	}
	return all
}

func checkRange(t *testing.T, dir, from, to string, off ...string) Report {
	t.Helper()
	report, err := CheckRange(context.Background(), dir, Range{From: from, To: to}, off)
	if err != nil {
		t.Fatal(err)
	}
	return report
}

func TestFewerTests(t *testing.T) {
	const two = "package a\n\nfunc TestOne(t *testing.T) {}\n\nfunc TestTwo(t *testing.T) {}\n"
	const one = "package a\n\nfunc TestOne(t *testing.T) {}\n"
	checkBoth(t, RuleFewerTests, []ruleCase{
		{"one removed", map[string]string{"a_test.go": two}, map[string]string{"a_test.go": one},
			[]Finding{{Path: "a_test.go", OldLine: 5, Message: "1 test fewer."}}},
		{"a test file deleted", map[string]string{"a_test.go": two}, map[string]string{"a_test.go": ""},
			[]Finding{{Path: "a_test.go", OldLine: 3, Message: "2 tests fewer."}}},
		{"a test renamed", map[string]string{"a_test.go": two}, map[string]string{"a_test.go": strings.Replace(two, "TestTwo", "TestThree", 1)}, nil},
		{"a test moved", map[string]string{"a_test.go": two}, map[string]string{"a_test.go": one, "b_test.go": "package a\n\nfunc TestTwo(t *testing.T) {}\n"}, nil},
		{"a test file moved", map[string]string{"a_test.go": two}, map[string]string{"a_test.go": "", "b/a_test.go": two}, nil},
		{"a file renamed, without one of its tests", map[string]string{"a_test.go": longTest(10)}, map[string]string{"a_test.go": "", "b_test.go": longTest(9)},
			[]Finding{{Path: "b_test.go", OldLine: 30, Message: "1 test fewer."}}},
		{"one lost and another gained", map[string]string{"a_test.go": two, "b_test.go": one}, map[string]string{"a_test.go": "package a\n", "b_test.go": strings.Replace(two, "TestTwo", "TestNew", 1)},
			[]Finding{{Path: "a_test.go", OldLine: 3, Message: "1 test fewer."}}},
		{"a hook removed", map[string]string{"a.spec.ts": "test.beforeEach(f)\ntest('a', f)\n"}, map[string]string{"a.spec.ts": "test('a', f)\n"}, nil},
		{"one skipped", map[string]string{"a.test.ts": "it('a', f)\n"}, map[string]string{"a.test.ts": "xit('a', f)\n"}, nil},
		{"not a test file", map[string]string{"a.go": two}, map[string]string{"a.go": one}, nil},
		{"TypeScript", map[string]string{"a.test.ts": "test('a', () => {})\nit.each([1])('b', () => {})\n"}, map[string]string{"a.test.ts": "test('a', () => {})\n"},
			[]Finding{{Path: "a.test.ts", OldLine: 2, Message: "1 test fewer."}}},
		{"Rust, beside its code", map[string]string{"src/lib.rs": "#[test]\nfn a() {}\n#[tokio::test]\nasync fn b() {}\n"}, map[string]string{"src/lib.rs": "#[test]\nfn a() {}\n"},
			[]Finding{{Path: "src/lib.rs", OldLine: 3, Message: "1 test fewer."}}},
	})
}

func longTest(count int) string {
	text := "package a\n\n"
	for i := range count {
		text += fmt.Sprintf("func TestN%d(t *testing.T) {\n\twant := \"the value of test %d\"\n}\n", i, i)
	}
	return text
}

func TestSkippedTests(t *testing.T) {
	checkBoth(t, RuleSkippedTests, []ruleCase{
		{"Go", map[string]string{"a_test.go": "package a\n"}, map[string]string{"a_test.go": "package a\n\tt.Skip(\"later\")\n"},
			[]Finding{{Path: "a_test.go", Line: 2, Message: `Test skipped: t.Skip("later")`}}},
		{"TypeScript", map[string]string{"a.test.ts": "it('a', f)\n"}, map[string]string{"a.test.ts": "it.skip('a', f)\n"},
			[]Finding{{Path: "a.test.ts", Line: 1, Message: "Test skipped: it.skip('a', f)"}}},
		{"one focused", map[string]string{"a.test.ts": "it('a', f)\n"}, map[string]string{"a.test.ts": "it.only('a', f)\n"},
			[]Finding{{Path: "a.test.ts", Line: 1, Message: "Other tests skipped: it.only('a', f)"}}},
		{"Python", map[string]string{"test_a.py": "x\n"}, map[string]string{"test_a.py": "@pytest.mark.skip(reason='x')\nx\n"},
			[]Finding{{Path: "test_a.py", Line: 1, Message: "Test skipped: @pytest.mark.skip(reason='x')"}}},
		{"already skipped, and moved", map[string]string{"a.test.ts": "it.skip('a', f)\n"}, map[string]string{"a.test.ts": "", "b.test.ts": "x\nit.skip('a', f)\n"}, nil},
		{"one no longer skipped", map[string]string{"a.test.ts": "it.skip('a', f)\n"}, map[string]string{"a.test.ts": "it('a', f)\n"}, nil},
		{"not a test file", map[string]string{"a.ts": "x\n"}, map[string]string{"a.ts": "it.skip('a', f)\n"}, nil},
	})
}

func TestTestExpectations(t *testing.T) {
	const code, fixed = "export const f = () => 1\n", "export const f = () => 2\n"
	const test = "it('returns the expected value', () => {\n  expect(f()).toBe(1)\n})\n"
	const goTest = "package a\n\nfunc TestF(t *testing.T) {\n\twant := 1\n\tif F() != want {\n\t\tt.Fail()\n\t}\n}\n"
	checkBoth(t, RuleTestExpectations, []ruleCase{
		{"changed alongside the code", map[string]string{"a.ts": code, "a.test.ts": test},
			map[string]string{"a.ts": fixed, "a.test.ts": strings.Replace(test, "toBe(1)", "toBe(2)", 1)},
			[]Finding{{Path: "a.test.ts", OldLine: 2, Message: "Expectation changed: expect(f()).toBe(1)"}}},
		{"removed alongside the code", map[string]string{"a.ts": code, "a.test.ts": test},
			map[string]string{"a.ts": fixed, "a.test.ts": strings.Replace(test, "  expect(f()).toBe(1)\n", "", 1)},
			[]Finding{{Path: "a.test.ts", OldLine: 2, Message: "Expectation removed: expect(f()).toBe(1)"}}},
		{"Go, a wanted value", map[string]string{"a.go": "package a\n", "a_test.go": goTest},
			map[string]string{"a.go": "package a\n\nvar b = 2\n", "a_test.go": strings.Replace(goTest, "want := 1", "want := 2", 1)},
			[]Finding{{Path: "a_test.go", OldLine: 4, Message: "Expectation changed: want := 1"}}},
		{"Python, an assert statement", map[string]string{"a.py": "x = 1\n", "test_a.py": "def test_a():\n    assert x == 1\n"},
			map[string]string{"a.py": "x = 2\n", "test_a.py": "def test_a():\n    pass\n"},
			[]Finding{{Path: "test_a.py", OldLine: 2, Message: "Expectation removed: assert x == 1"}}},
		{"Swift, a macro", map[string]string{"A.swift": "let x = 1\n", "Tests/ATests.swift": "@Test func a() {\n  #expect(x == 1)\n}\n"},
			map[string]string{"A.swift": "let x = 2\n", "Tests/ATests.swift": "@Test func a() {\n  #expect(x == 2)\n}\n"},
			[]Finding{{Path: "Tests/ATests.swift", OldLine: 2, Message: "Expectation changed: #expect(x == 1)"}}},
		{"tests alone", map[string]string{"a.ts": code, "a.test.ts": test}, map[string]string{"a.test.ts": strings.Replace(test, "toBe(1)", "toEqual(1)", 1)}, nil},
		{"a test's title", map[string]string{"a.ts": code, "a.test.ts": test}, map[string]string{"a.ts": fixed, "a.test.ts": strings.Replace(test, "the expected", "an expected", 1)}, nil},
		{"moved to another test file", map[string]string{"a.ts": code, "a.test.ts": test}, map[string]string{"a.ts": fixed, "a.test.ts": "", "b.test.ts": test}, nil},
		{"a test file deleted", map[string]string{"a.ts": code, "a.test.ts": test}, map[string]string{"a.ts": fixed, "a.test.ts": ""}, nil},
		{"a comment", map[string]string{"a.ts": code, "a.test.ts": "// expect(f()).toBe(1)\n" + test}, map[string]string{"a.ts": fixed, "a.test.ts": test}, nil},
	})
}

func TestSilencedChecker(t *testing.T) {
	checkBoth(t, RuleSilencedChecker, []ruleCase{
		{"ESLint", map[string]string{"a.ts": "x\n"}, map[string]string{"a.ts": "// eslint-disable-next-line no-console\nx\n"},
			[]Finding{{Path: "a.ts", Line: 1, Message: "Checker silenced: // eslint-disable-next-line no-console"}}},
		{"TypeScript", map[string]string{"a.ts": "x\n"}, map[string]string{"a.ts": "x // @ts-ignore\n"},
			[]Finding{{Path: "a.ts", Line: 1, Message: "Checker silenced: x // @ts-ignore"}}},
		{"Go", map[string]string{"a.go": "x\n"}, map[string]string{"a.go": "x() //nolint:errcheck\n"},
			[]Finding{{Path: "a.go", Line: 1, Message: "Checker silenced: x() //nolint:errcheck"}}},
		{"C#", map[string]string{"a.cs": "x\n"}, map[string]string{"a.cs": "#pragma warning disable CS0168\n"},
			[]Finding{{Path: "a.cs", Line: 1, Message: "Checker silenced: #pragma warning disable CS0168"}}},
		{"Python", map[string]string{"a.py": "x\n"}, map[string]string{"a.py": "import x  # noqa: F401\n"},
			[]Finding{{Path: "a.py", Line: 1, Message: "Checker silenced: import x  # noqa: F401"}}},
		{"already there, and moved", map[string]string{"a.ts": "// @ts-ignore\nx\n"}, map[string]string{"a.ts": "", "b.ts": "y\n// @ts-ignore\nx\n"}, nil},
		{"taken out", map[string]string{"a.ts": "// @ts-ignore\nx\n"}, map[string]string{"a.ts": "x\n"}, nil},
		{"written about", map[string]string{"a.md": "x\n"}, map[string]string{"a.md": "Use // eslint-disable-line here.\n"}, nil},
		{"a name that holds it", map[string]string{"a.ts": "x\n"}, map[string]string{"a.ts": "const eslintDisabled = 'eslint-disable'\n"}, nil},
	})
}

func TestPlaceholders(t *testing.T) {
	checkBoth(t, RulePlaceholder, []ruleCase{
		{"comments", nil, map[string]string{"a.go": "package a\n\n// TODO: handle the error\nvar a = 1 // FIXME\n", "a.py": "x = 1  # XXX\n"},
			[]Finding{
				{Path: "a.go", Line: 3, Message: "Placeholder: // TODO: handle the error"},
				{Path: "a.go", Line: 4, Message: "Placeholder: var a = 1 // FIXME"},
				{Path: "a.py", Line: 1, Message: "Placeholder: x = 1  # XXX"},
			}},
		{"stubs", nil, map[string]string{
			"a.ts": "export function f() {\n  throw new Error('Not implemented')\n}\n",
			"a.rs": "fn f() {\n    todo!()\n}\n",
			"a.py": "def f():\n    raise NotImplementedError\n",
			"a.kt": "fun f(): Int = TODO()\n",
		},
			[]Finding{
				{Path: "a.kt", Line: 1, Message: "Placeholder: fun f(): Int = TODO()"},
				{Path: "a.py", Line: 2, Message: "Placeholder: raise NotImplementedError"},
				{Path: "a.rs", Line: 2, Message: "Placeholder: todo!()"},
				{Path: "a.ts", Line: 2, Message: "Placeholder: throw new Error('Not implemented')"},
			}},
		{"words that only look like one", nil, map[string]string{"a.go": "package a\n\n// todo lists are sorted\nvar todos = 1\nvar implemented = true // hacky but fine\n"}, nil},
		{"documentation", nil, map[string]string{"README.md": "- TODO: write this\n"}, nil},
		{"moved", map[string]string{"a.go": "package a\n\n// TODO: later\n"}, map[string]string{"a.go": "package a\n", "b.go": "package a\n\n// TODO: later\n"}, nil},
	})
}

func TestPathRules(t *testing.T) {
	one := func(path string, content string) map[string]string { return map[string]string{path: content} }
	t.Run("CI files", func(t *testing.T) {
		checkBoth(t, RuleCI, []ruleCase{
			{"changed", one(".github/workflows/ci.yml", "a\n"), one(".github/workflows/ci.yml", "b\n"), []Finding{{Path: ".github/workflows/ci.yml", Message: "CI file changed."}}},
			{"added", nil, one(".gitlab-ci.yml", "a\n"), []Finding{{Path: ".gitlab-ci.yml", Message: "CI file added."}}},
			{"deleted", one("Jenkinsfile", "a\n"), one("Jenkinsfile", ""), []Finding{{Path: "Jenkinsfile", Message: "CI file deleted."}}},
			{"another file there", nil, one(".github/ISSUE_TEMPLATE/bug.yml", "a\n"), nil},
			{"one in a folder of samples", nil, one("docs/.gitlab-ci.yml", "a\n"), nil},
		})
	})
	t.Run("agent instructions", func(t *testing.T) {
		checkBoth(t, RuleAgentInstructions, []ruleCase{
			{"changed", one("AGENTS.md", "a\n"), one("AGENTS.md", "b\n"), []Finding{{Path: "AGENTS.md", Message: "Agent instructions changed."}}},
			{"added in a folder", nil, one("web/.cursor/rules/a.mdc", "a\n"), []Finding{{Path: "web/.cursor/rules/a.mdc", Message: "Agent instructions added."}}},
			{"a like name", nil, one("docs/AGENTS.md.txt", "a\n"), nil},
		})
	})
	t.Run("migrations", func(t *testing.T) {
		checkBoth(t, RuleMigration, []ruleCase{
			{"added", nil, one("db/migrate/20260101_add_users.rb", "a\n"), []Finding{{Path: "db/migrate/20260101_add_users.rb", Message: "Database migration added."}}},
			{"changed", one("app/migrations/0001_initial.py", "a\n"), one("app/migrations/0001_initial.py", "b\n"), []Finding{{Path: "app/migrations/0001_initial.py", Message: "Database migration changed."}}},
			{"Flyway", nil, one("src/main/resources/sql/V2__users.sql", "a\n"), []Finding{{Path: "src/main/resources/sql/V2__users.sql", Message: "Database migration added."}}},
			{"a test of one", nil, one("app/migrations/tests/test_one.py", "a\n"), nil},
			{"its notes", nil, one("app/migrations/README.md", "a\n"), nil},
			{"a like name", nil, one("src/migrations.ts", "a\n"), nil},
			{"code in a folder of that name", nil, one("src/migration/importer.ts", "a\n"), nil},
			{"Alembic", nil, one("migrations/versions/3f2a_users.py", "a\n"), []Finding{{Path: "migrations/versions/3f2a_users.py", Message: "Database migration added."}}},
		})
	})
}

func TestExports(t *testing.T) {
	const a = "package a\n\nfunc Kept() {}\n\nfunc Old() {}\n\ntype T[K any] struct{}\n\nfunc (t *T[K]) Method() {}\n\nfunc hidden() {}\n"
	checkBoth(t, RuleExports, []ruleCase{
		{"removed and added", map[string]string{"pkg/a.go": a}, map[string]string{"pkg/a.go": strings.Replace(a, "Old", "New", 1)},
			[]Finding{{Path: "pkg/a.go", OldLine: 5, Message: "pkg no longer exports Old."}, {Path: "pkg/a.go", Line: 5, Message: "pkg now exports New."}}},
		{"a method and grouped constants", map[string]string{"pkg/a.go": a}, map[string]string{"pkg/a.go": strings.Replace(a, "Method", "Renamed", 1) + "\nconst (\n\tOne = iota\n\ttwo\n)\n"},
			[]Finding{{Path: "pkg/a.go", OldLine: 9, Message: "pkg no longer exports T.Method."}, {Path: "pkg/a.go", Line: 9, Message: "pkg now exports T.Renamed, One."}}},
		{"a package deleted", map[string]string{"pkg/a.go": a}, map[string]string{"pkg/a.go": ""},
			[]Finding{{Path: "pkg/a.go", OldLine: 3, Message: "pkg no longer exports Kept, Old, T, T.Method."}}},
		{"moved within the package", map[string]string{"pkg/a.go": a}, map[string]string{"pkg/a.go": "package a\n\nfunc Kept() {}\n", "pkg/b.go": strings.Replace(a, "func Kept() {}\n\n", "", 1)}, nil},
		{"an unexported one", map[string]string{"pkg/a.go": a}, map[string]string{"pkg/a.go": strings.Replace(a, "hidden", "concealed", 1)}, nil},
		{"an internal package", map[string]string{"internal/pkg/a.go": a}, map[string]string{"internal/pkg/a.go": "package a\n"}, nil},
		{"a command", map[string]string{"cmd/a.go": "package main\n\nfunc Old() {}\n"}, map[string]string{"cmd/a.go": "package main\n"}, nil},
		{"a test", map[string]string{"pkg/a_test.go": a}, map[string]string{"pkg/a_test.go": "package a\n"}, nil},
		{"a package's index", map[string]string{"web/package.json": "{}", "web/src/index.ts": "export { a, b as c } from './a'\nexport default x\n"},
			map[string]string{"web/src/index.ts": "export { a } from './a'\nexport default x\nexport * from './d'\nexport const e = 1\n"},
			[]Finding{{Path: "web/src/index.ts", OldLine: 1, Message: "web/src no longer exports c."}, {Path: "web/src/index.ts", Line: 3, Message: "web/src now exports everything from './d', e."}}},
		{"an index that isn't a package's", map[string]string{"web/package.json": "{}", "web/src/ui/index.ts": "export const a = 1\n"}, map[string]string{"web/src/ui/index.ts": "export const b = 1\n"}, nil},
	})
}

func TestNewDependencies(t *testing.T) {
	const pkg = "{\n  \"dependencies\": {\n    \"react\": \"^18.0.0\"\n  }\n}\n"
	const goMod = "module a\n\ngo 1.26\n\nrequire github.com/a/b v1.0.0\n"
	checkBoth(t, RuleNewDependency, []ruleCase{
		{"one added", map[string]string{"package.json": pkg},
			map[string]string{"package.json": strings.Replace(pkg, `"^18.0.0"`, "\"^18.0.0\",\n    \"left-pad\": \"1.3.0\"", 1)},
			[]Finding{{Path: "package.json", Line: 4, Message: "New dependency: left-pad 1.3.0."}}},
		{"a version bumped", map[string]string{"package.json": pkg}, map[string]string{"package.json": strings.Replace(pkg, "^18.0.0", "^19.0.0", 1)}, nil},
		{"only in the lockfile", map[string]string{"package-lock.json": `{"packages":{}}`},
			map[string]string{"package-lock.json": `{"packages":{"node_modules/a":{"version":"1.0.0"}}}`}, nil},
		{"Go, direct and indirect", map[string]string{"go.mod": goMod},
			map[string]string{"go.mod": goMod + "require github.com/c/d v0.2.0\nrequire github.com/e/f v1.1.0 // indirect\n"},
			[]Finding{{Path: "go.mod", Line: 6, Message: "New dependency: github.com/c/d v0.2.0."}}},
		{"a new requirements file", nil, map[string]string{"requirements.txt": "requests==2.32.0\nflask\n"},
			[]Finding{{Path: "requirements.txt", Line: 2, Message: "New dependency: flask."}, {Path: "requirements.txt", Line: 1, Message: "New dependency: requests ==2.32.0."}}},
		{"a Python name written another way", map[string]string{"requirements.txt": "flask\n"}, map[string]string{"requirements.txt": "flask\nFlask_Login>=0.6\n"},
			[]Finding{{Path: "requirements.txt", Line: 2, Message: "New dependency: flask-login >=0.6."}}},
		{"a manifest moved and edited", map[string]string{"package.json": pkg}, map[string]string{"package.json": "", "web/package.json": strings.Replace(pkg, "{\n", "{\n  \"name\": \"web\",\n", 1)}, nil},
		{"a manifest moved", map[string]string{"package.json": pkg}, map[string]string{"package.json": "", "web/package.json": pkg}, nil},
		{"a manifest that doesn't parse", map[string]string{"package.json": pkg}, map[string]string{"package.json": "{"}, nil},
	})
}

func TestARangeIsItsTotalChangeAndEachCommitsSecrets(t *testing.T) {
	dir := newRepo(t)
	base := gittest.Run(t, dir, "rev-parse", "HEAD")
	stage(t, dir, "kept.txt", fakeGitHubToken+"\n")
	stage(t, dir, "conflict.txt", "<<<<<<< HEAD\n")
	stage(t, dir, "removed.txt", "first\n"+strings.Replace(fakeGitHubToken, "aB3", "zZ9", 1)+"\n")
	gittest.Run(t, dir, "commit", "-q", "-m", "add")
	added := gittest.Run(t, dir, "rev-parse", "--short", "HEAD")
	stage(t, dir, "conflict.txt", "resolved\n")
	stage(t, dir, "removed.txt", "first\n")
	gittest.Run(t, dir, "commit", "-q", "-m", "clean up")

	report := checkRange(t, dir, base, "HEAD")
	if markers := withRule(report.Findings, RuleConflictMarker); len(markers) != 0 {
		t.Errorf("a marker that's gone = %+v", markers)
	}
	secrets := withRule(report.Findings, RuleSecret)
	if len(secrets) != 2 || secrets[0].Path != "removed.txt" || secrets[0].Line != 0 || !strings.HasSuffix(secrets[0].Message, "added in "+added+" and removed since.") {
		t.Fatalf("secrets = %+v", secrets)
	}
	if secrets[1].Path != "kept.txt" || secrets[1].Line != 1 {
		t.Errorf("secrets = %+v", secrets)
	}
	for _, secret := range secrets {
		if strings.Contains(secret.Message, fakeGitHubToken[8:]) {
			t.Errorf("value not masked: %q", secret.Message)
		}
	}
	if off := checkRange(t, dir, base, "HEAD", RuleSecret); len(off.Findings) != 0 {
		t.Errorf("turned off = %+v", off.Findings)
	}
}

func TestASecretFromBeforeTheRangeIsNotCalledRemoved(t *testing.T) {
	dir := newRepo(t)
	gittest.CommitFile(t, dir, "old.txt", "key "+fakeGitHubToken+"\n", "an old secret")
	base := gittest.Run(t, dir, "rev-parse", "HEAD")
	gittest.CommitFile(t, dir, "old.txt", "key: "+fakeGitHubToken+"\n", "edit its line")
	gittest.CommitFile(t, dir, "old.txt", "key "+fakeGitHubToken+"\n", "and back")
	if findings := checkRange(t, dir, base, "HEAD").Findings; len(findings) != 0 {
		t.Errorf("findings = %+v", findings)
	}
}

func TestADeletedLargeFileIsNotRead(t *testing.T) {
	dir := newRepo(t)
	gittest.CommitFile(t, dir, "a.spec.ts", strings.Repeat("test('a', f)\n", largeFileBytes/12), "a large test")
	gittest.Run(t, dir, "rm", "-q", "a.spec.ts")
	if findings := check(t, dir); len(findings) != 0 {
		t.Errorf("findings = %+v", findings)
	}
}

func TestSettingsDoNotShiftLines(t *testing.T) {
	dir := newRepo(t)
	gittest.Run(t, dir, "config", "diff.interHunkContext", "10")
	gittest.Run(t, dir, "config", "diff.mnemonicPrefix", "true")
	stage(t, dir, "a.ts", "one\ntwo\nthree\nfour\n")
	gittest.Run(t, dir, "commit", "-q", "-m", "a")
	stage(t, dir, "a.ts", "ONE\ntwo\nthree\nfour // @ts-ignore\n")
	if findings := check(t, dir); len(findings) != 1 || findings[0].Path != "a.ts" || findings[0].Line != 4 {
		t.Errorf("findings = %+v", findings)
	}
}

func TestARangeToATree(t *testing.T) {
	dir := newRepo(t)
	head := gittest.Run(t, dir, "rev-parse", "HEAD")
	stage(t, dir, "a.txt", "<<<<<<< HEAD\n")
	stage(t, dir, "pkg/a.go", "package a\n\nfunc A() {}\n")
	tree := gittest.Run(t, dir, "write-tree")
	report, err := CheckRange(context.Background(), dir, Range{From: head, To: tree, Head: head}, nil)
	if err != nil || len(report.Findings) != 2 {
		t.Errorf("report = %+v, %v", report, err)
	}
}

func TestALongListKeepsSomeOfEveryRule(t *testing.T) {
	dir := newRepo(t)
	stage(t, dir, "a.txt", strings.Repeat("<<<<<<< HEAD\n", 2*mostFindings))
	for i := range 60 {
		stage(t, dir, fmt.Sprintf(".github/workflows/%d.yml", i), "x\n")
	}
	stage(t, dir, "AGENTS.md", "x\n")
	report, err := CheckStaged(context.Background(), dir, nil)
	if err != nil || len(report.Findings) != mostFindings {
		t.Fatalf("report = %d findings, %v", len(report.Findings), err)
	}
	kept := map[string]int{}
	for _, finding := range report.Findings {
		kept[finding.Rule]++
	}
	if kept[RuleAgentInstructions] != 1 || kept[RuleCI] < 49 || kept[RuleConflictMarker] < 49 {
		t.Errorf("kept = %v", kept)
	}
	if report.LeftOut[RuleConflictMarker] != 2*mostFindings-kept[RuleConflictMarker] || report.LeftOut[RuleCI] != 60-kept[RuleCI] || report.LeftOut[RuleAgentInstructions] != 0 {
		t.Errorf("left out = %v", report.LeftOut)
	}
}

func TestTooManyCommitsToReadEach(t *testing.T) {
	dir := newRepo(t)
	base := gittest.Run(t, dir, "rev-parse", "HEAD")
	var commits strings.Builder
	for i := range mostCommits + 1 {
		fmt.Fprintf(&commits, "commit refs/heads/many\nmark :%d\ncommitter t <t@example.com> %d +0000\ndata 0\n", i+1, i)
		if i == 0 {
			fmt.Fprintf(&commits, "from %s\n", base)
		}
		fmt.Fprintf(&commits, "M 100644 inline n\ndata <<END\n%d\nEND\n\n", i)
	}
	if _, err := gitexec.NewExecutor("").RunChecked(context.Background(), gitexec.Command{
		Dir: dir, Args: []string{"fast-import", "--quiet"}, Stdin: strings.NewReader(commits.String()),
	}); err != nil {
		t.Fatal(err)
	}
	if report := checkRange(t, dir, base, "many"); !report.CommitsNotRead {
		t.Error("the report doesn't say commits weren't read")
	}
	if report := checkRange(t, dir, "many~"+fmt.Sprint(mostCommits), "many"); report.CommitsNotRead {
		t.Error("the limit itself should be read")
	}
}

func TestPushSecretsReadsEachCommitAndMergeAndListsPublishedOnesOnce(t *testing.T) {
	dir := newRepo(t)
	base := gittest.Run(t, dir, "rev-parse", "HEAD")
	commit := func(name, content, message string) {
		stage(t, dir, name, content)
		gittest.Run(t, dir, "commit", "-q", "-m", message)
	}
	gittest.Run(t, dir, "switch", "-q", "-c", "old")
	commit("old.env", fakeGitHubToken+"\n", "published")
	gittest.Run(t, dir, "switch", "-q", "-")
	commit("old.env", fakeGitHubToken+"\n", "rebased copy")
	commit("gone.env", strings.Replace(fakeGitHubToken, "aB3", "zZ9", 1)+"\n", "add")
	commit("gone.env", "x\n", "remove")
	gittest.Run(t, dir, "switch", "-q", "-c", "side")
	commit("side.txt", "s\n", "side")
	gittest.Run(t, dir, "switch", "-q", "-")
	gittest.Run(t, dir, "merge", "-q", "--no-ff", "--no-commit", "side")
	commit("k.env", strings.Replace(fakeGitHubToken, "dE6", "xY1", 1)+"\n", "merge")

	sent, published, err := PushSecrets(context.Background(), dir, []string{"HEAD", "--not", base}, []string{"HEAD..old"})
	if err != nil {
		t.Fatal(err)
	}
	if len(published.Found) != 1 || published.Found[0].Path != "old.env" {
		t.Fatalf("published = %+v", published)
	}
	var paths []string
	for _, s := range sent.Found {
		paths = append(paths, s.Path)
	}
	if !slices.Equal(paths, []string{"gone.env", "k.env"}) || sent.Count != 2 {
		t.Fatalf("sent = %+v", sent)
	}
}
