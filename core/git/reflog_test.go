package git

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/gspeager/current-client/internal/gittest"
)

func TestParseReflogFixture(t *testing.T) {
	output := "sha1\x1fHEAD@{2000}\x1freset: moving to sha1\x1fv2\x00" +
		"sha2\x1fHEAD@{1000}\x1fcommit: v3\x1fv3\x00"
	got, err := parseReflog(output)
	if err != nil {
		t.Fatalf("parseReflog: %v", err)
	}
	want := []ReflogEntry{
		{SHA: "sha1", Selector: "HEAD@{0}", Action: "reset: moving to sha1", Date: time.Unix(2000, 0), Subject: "v2"},
		{SHA: "sha2", Selector: "HEAD@{1}", Action: "commit: v3", Date: time.Unix(1000, 0), Subject: "v3"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestReflogLeavesSignaturesOut(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "a.txt", "a\n", "first")
	signed := gittest.Output(t, dir, "cat-file", "commit", "HEAD")
	head, message, _ := strings.Cut(signed, "\n\n")
	gittest.WriteFile(t, dir, "signed", head+"\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n"+message+"\n")
	sha := gittest.Output(t, dir, "hash-object", "-t", "commit", "-w", "signed")
	gittest.Run(t, dir, "reset", "-q", "--hard", sha)
	gittest.Run(t, dir, "config", "log.showSignature", "true")
	// Any program that says something does for checking a signature.
	gpg := filepath.Join(dir, "gpg")
	if err := os.WriteFile(gpg, []byte("#!/bin/sh\necho checked >&2\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	gittest.Run(t, dir, "config", "gpg.program", filepath.ToSlash(gpg))
	entries, err := Reflog(context.Background(), dir, 0)
	if err != nil {
		t.Fatal(err)
	}
	if entries[0].SHA != sha {
		t.Errorf("SHA = %q, want %q", entries[0].SHA, sha)
	}
}

func TestReflogRecoversCommitLostToHardReset(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "file.txt", "v1", "v1")
	v1SHA := gittest.Run(t, dir, "rev-parse", "HEAD")
	gittest.CommitFile(t, dir, "file.txt", "v2", "v2")
	v2SHA := gittest.Run(t, dir, "rev-parse", "HEAD")

	gittest.Run(t, dir, "reset", "--hard", v1SHA)

	// v2 is no longer reachable from any branch, but the reflog remembers it.
	entries, err := Reflog(context.Background(), dir, 0)
	if err != nil {
		t.Fatalf("Reflog: %v", err)
	}
	var found *ReflogEntry
	for i := range entries {
		if entries[i].SHA == v2SHA {
			found = &entries[i]
		}
	}
	if found == nil {
		t.Fatalf("got %+v, want an entry for the lost v2 commit %q", entries, v2SHA)
	}
	if found.Subject != "v2" {
		t.Fatalf("Subject = %q, want %q", found.Subject, "v2")
	}

	// Prove it's genuinely recoverable: branching from the reflog SHA works.
	if err := CreateBranchAt(context.Background(), dir, "recovered", found.SHA); err != nil {
		t.Fatalf("CreateBranchAt(recovered SHA): %v", err)
	}
	recoveredHead := gittest.Run(t, dir, "rev-parse", "recovered")
	if recoveredHead != v2SHA {
		t.Fatalf("recovered branch HEAD = %q, want %q", recoveredHead, v2SHA)
	}
}

// An entry is dated by when it happened, not by the commit it moved to: checking out an old
// commit today is today's entry.
func TestReflogDatesEntriesByWhenTheyHappened(t *testing.T) {
	dir := gittest.InitRepo(t)
	gittest.CommitFile(t, dir, "file.txt", "v1", "v1")
	gittest.Run(t, dir, "commit", "-q", "--amend", "--no-edit", "--date=2001-02-03T04:05:06Z")
	old := gittest.Run(t, dir, "rev-parse", "HEAD")
	gittest.CommitFile(t, dir, "file.txt", "v2", "v2")
	before := time.Now().Add(-time.Minute)
	gittest.Run(t, dir, "checkout", "-q", old)

	entries, err := Reflog(context.Background(), dir, 0)
	if err != nil {
		t.Fatalf("Reflog: %v", err)
	}
	checkout := entries[0]
	if checkout.SHA != old || checkout.Selector != "HEAD@{0}" || checkout.Date.Before(before) {
		t.Fatalf("newest entry = %+v, want the checkout of %s dated now, not 2001", checkout, old)
	}
	for i, e := range entries {
		if e.Selector != fmt.Sprintf("HEAD@{%d}", i) {
			t.Errorf("entry %d's selector = %q", i, e.Selector)
		}
		if i > 0 && e.Date.After(entries[i-1].Date) {
			t.Errorf("entry %d (%s) is newer than the one before it", i, e.Date)
		}
	}
}
