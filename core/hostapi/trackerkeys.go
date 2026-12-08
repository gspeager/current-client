package hostapi

import (
	"regexp"

	"github.com/gspeager/current-client/core/hostlink"
)

// TrackerKeys is the IssueTracker key syntax of a tracker site, whose keys
// are their own references: "PROJ-123", "OP#123". A provider embeds it.
type TrackerKeys struct {
	Tracker hostlink.Tracker
}

func (k TrackerKeys) KeyPattern() *regexp.Regexp {
	return k.Tracker.KeyPattern()
}

func (k TrackerKeys) KeyInBranch(branch string) string {
	return k.Tracker.KeyInBranch(branch)
}

func (TrackerKeys) Reference(key string) string {
	return key
}
