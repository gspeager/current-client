package hostapi

import (
	"errors"
	"testing"
)

func TestIssueTrackerKeysAreNumbers(t *testing.T) {
	var keys NumberedKeys
	if got := keys.KeyPattern().FindAllStringSubmatch("Fix #12, see group/x#7 and v1.2#3x", -1); len(got) != 2 || got[0][1] != "12" || got[1][1] != "7" {
		t.Fatalf("KeyPattern matches = %v", got)
	}
	_, err := IssueNumber("PROJ-7")
	var hostErr *HostError
	if !errors.As(err, &hostErr) || hostErr.Status != 404 {
		t.Fatalf("a non-numeric key should be a 404, got %v", err)
	}
}
