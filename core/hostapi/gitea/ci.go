package gitea

import (
	"context"
	"errors"
	"fmt"
	"strconv"

	"github.com/gspeager/current-client/core/hostapi"
)

// A commit's statuses have no pipeline id, so the id is the start of the
// SHA, as GitHub's: 13 hex digits fit a JavaScript number.
const pipelineIDChars = 13

// LatestPipeline reads the commit's statuses as one result, Actions jobs
// among them.
func (p *Provider) LatestPipeline(ctx context.Context, project, sha string) (hostapi.Pipeline, bool, error) {
	jobs, err := p.commitJobs(ctx, project, sha)
	if err != nil || len(jobs) == 0 {
		return hostapi.Pipeline{}, false, err
	}
	if len(sha) < pipelineIDChars {
		return hostapi.Pipeline{}, false, fmt.Errorf("%q is not a full commit id", sha)
	}
	id, err := strconv.ParseInt(sha[:pipelineIDChars], 16, 64)
	if err != nil {
		return hostapi.Pipeline{}, false, err
	}
	statuses := make([]hostapi.CIStatus, 0, len(jobs))
	for _, job := range jobs {
		statuses = append(statuses, job.Status)
	}
	return hostapi.Pipeline{ID: id, Status: combine(statuses), WebURL: p.webRoot() + project + "/commit/" + sha}, true, nil
}

// Jobs gets back the abbreviated commit the pipeline id was made from.
func (p *Provider) Jobs(ctx context.Context, project string, pipelineID int64) ([]hostapi.Job, error) {
	return p.commitJobs(ctx, project, fmt.Sprintf("%0*x", pipelineIDChars, pipelineID))
}

func (p *Provider) commitJobs(ctx context.Context, project, ref string) ([]hostapi.Job, error) {
	var combined combinedStatus
	if err := p.get(ctx, repoRead, repoPath(project, "commits", ref, "status"), nil, &combined); err != nil {
		return nil, err
	}
	jobs := make([]hostapi.Job, 0, len(combined.Statuses))
	for _, s := range combined.Statuses {
		jobs = append(jobs, hostapi.Job{ID: s.ID, Name: s.Context, Stage: "status", Status: statusState(s.Status), WebURL: s.TargetURL})
	}
	return jobs, nil
}

// ErrNoJobLog is the answer for every job: a status carries a link to its
// log, not the log's job id.
var ErrNoJobLog = errors.New("the log isn't available through the API; open the job on the host")

func (p *Provider) JobLog(context.Context, string, int64, int) (string, bool, error) {
	return "", false, ErrNoJobLog
}

// statusState reads a warning as a pass, since the model has no warning.
func statusState(state string) hostapi.CIStatus {
	switch state {
	case "success", "warning":
		return hostapi.CISuccess
	case "failure", "error":
		return hostapi.CIFailed
	case "pending":
		return hostapi.CIPending
	case "skipped":
		return hostapi.CISkipped
	}
	return hostapi.CIUnknown
}

// combine reads several results as one: a failure first, then anything
// still going, then a pass.
func combine(statuses []hostapi.CIStatus) hostapi.CIStatus {
	seen := map[hostapi.CIStatus]bool{}
	for _, s := range statuses {
		seen[s] = true
	}
	for _, s := range []hostapi.CIStatus{hostapi.CIFailed, hostapi.CIPending, hostapi.CISuccess, hostapi.CISkipped} {
		if seen[s] {
			return s
		}
	}
	return hostapi.CIUnknown
}
