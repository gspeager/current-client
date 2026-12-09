package hostapi

import (
	"bytes"
	"errors"
	"fmt"
	"net/http"
	"strconv"
)

// StatusOf is the status of a HostError, or 0 for any other error.
func StatusOf(err error) int {
	var hostErr *HostError
	if errors.As(err, &hostErr) {
		return hostErr.Status
	}
	return 0
}

func IsNotFound(err error) bool {
	return StatusOf(err) == http.StatusNotFound
}

// WithScope names the token scope a refused request needed, so a 403 can
// say which one to add.
func WithScope(err error, scope string) error {
	return WithPermission(err, scope, "")
}

// WithPermission is WithScope plus the fine-grained permission that grants
// the same, such as "write access to Actions".
func WithPermission(err error, scope, permission string) error {
	var hostErr *HostError
	if errors.As(err, &hostErr) && hostErr.Scope == "" {
		hostErr.Scope, hostErr.Permission = scope, permission
	}
	return err
}

// TailLog keeps the last maxBytes of a log, cut at a line start; truncated
// says something was dropped. maxBytes of zero keeps everything.
func TailLog(body []byte, maxBytes int) (log string, truncated bool) {
	if maxBytes <= 0 || len(body) <= maxBytes {
		return string(body), false
	}
	cut := body[len(body)-maxBytes:]
	if i := bytes.IndexByte(cut, '\n'); i >= 0 {
		cut = cut[i+1:]
	}
	return string(cut), true
}

// Retryable is whether a job that ended this way is worth running again.
func Retryable(status CIStatus) bool {
	return status == CIFailed || status == CICanceled
}

// A host without pipeline ids, such as GitHub or Gitea, names a commit's
// checks by its SHA's first 13 hex digits: 52 bits, so the id survives being
// a JavaScript number in the frontend (a 53-bit mantissa) and comes back
// exact.
const shaPipelineChars = 13

func PipelineIDForSHA(sha string) (int64, error) {
	if len(sha) < shaPipelineChars {
		return 0, fmt.Errorf("%q is not a full commit id", sha)
	}
	return strconv.ParseInt(sha[:shaPipelineChars], 16, 64)
}

// SHAForPipelineID is the abbreviated commit PipelineIDForSHA was made from,
// which a host resolves like any short SHA.
func SHAForPipelineID(id int64) string {
	return fmt.Sprintf("%0*x", shaPipelineChars, id)
}

// CombineCI reads several results as one, the way a host's own merge box
// does: a failure first, then anything still going, then a cancellation.
func CombineCI(statuses []CIStatus) CIStatus {
	seen := map[CIStatus]bool{}
	for _, s := range statuses {
		seen[s] = true
	}
	for _, s := range []CIStatus{CIFailed, CIRunning, CIPending, CICanceled, CISuccess, CISkipped} {
		if seen[s] {
			return s
		}
	}
	return CIUnknown
}
