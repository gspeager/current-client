package hostlink

import (
	"reflect"
	"testing"
)

func TestTrackerSite(t *testing.T) {
	for raw, want := range map[string]string{
		"https://Example.atlassian.net":    "https://example.atlassian.net/",
		" https://jira.example.com/jira/ ": "https://jira.example.com/jira/",
		"http://10.0.0.5:8080/?x=1#frag":   "http://10.0.0.5:8080/",
		"https://example.atlassian.net/":   "https://example.atlassian.net/",
	} {
		if got, err := TrackerSite(raw); err != nil || got != want {
			t.Errorf("TrackerSite(%q) = %q, %v; want %q", raw, got, err, want)
		}
	}
	for _, raw := range []string{"example.atlassian.net", "ftp://x", "https://", "https://user:pw@x.net", "javascript:alert(1)"} {
		if _, err := TrackerSite(raw); err == nil {
			t.Errorf("TrackerSite(%q) accepted", raw)
		}
	}
}

func TestTrackerKeys(t *testing.T) {
	if got := JiraCloud.ProjectKeys([]string{" proj", "OPS", "proj", "9X", "", "a-b"}); !reflect.DeepEqual(got, []string{"PROJ", "OPS"}) {
		t.Fatalf("Jira ProjectKeys = %v", got)
	}
	if got := OpenProject.ProjectKeys([]string{" my-project", "OP", "op", "OP", "9x", "a b", ""}); !reflect.DeepEqual(got, []string{"my-project", "OP", "op"}) {
		t.Fatalf("OpenProject ProjectKeys = %v", got)
	}
	any := Tracker{Site: "https://example.atlassian.net/"}
	only := Tracker{Site: any.Site, Keys: []string{"PROJ"}}
	op := Tracker{Site: "https://op.example.com/", Kind: OpenProject, Keys: []string{"PROJ"}}
	for text, want := range map[string][3]string{
		"PROJ-123 fix login":      {"PROJ-123", "PROJ-123", ""},
		"feat: forms (OPS-7)":     {"OPS-7", "", ""},
		"feature/PROJ-9-x":        {"", "", ""},
		"UTF-8 handling":          {"UTF-8", "", ""},
		"see https://x/PROJ-1":    {"", "", ""},
		"MYPROJ-12":               {"MYPROJ-12", "", ""},
		"PROJ-0 and lower proj-5": {"", "", ""},
		"fix: login (OP#123)":     {"", "", "OP#123"},
		"#123, XOP#4, op#5, OP#0": {"", "", ""},
		"see https://x/OP#7":      {"", "", ""},
	} {
		for i, tracker := range []Tracker{any, only, op} {
			got := ""
			if m := tracker.KeyPattern().FindStringSubmatch(text); m != nil {
				got = m[1]
			}
			if got != want[i] {
				t.Errorf("%q with keys %v = %q, want %q", text, tracker.Keys, got, want[i])
			}
		}
	}
	for branch, want := range map[string][2]string{
		"PROJ-12-fix-login": {"PROJ-12", ""},
		"feature/OPS-3":     {"OPS-3", ""},
		"12-fix":            {"", ""},
		"feature/12-fix":    {"", ""},
		"xPROJ-1-a":         {"", ""},
		"feature/OP#12-fix": {"", "OP#12"},
		"OP#3":              {"", "OP#3"},
	} {
		for i, tracker := range []Tracker{any, op} {
			if got := tracker.KeyInBranch(branch); got != want[i] {
				t.Errorf("branch %q with %s = %q, want %q", branch, tracker.Kind, got, want[i])
			}
		}
	}
	if url := any.IssueURL("PROJ-1"); url != "https://example.atlassian.net/browse/PROJ-1" {
		t.Errorf("IssueURL = %q", url)
	}
	if url := op.IssueURL("OP#12"); url != "https://op.example.com/work_packages/12" {
		t.Errorf("OpenProject IssueURL = %q", url)
	}
}
