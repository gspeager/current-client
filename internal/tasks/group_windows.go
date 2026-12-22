package tasks

import (
	"os/exec"
	"sync"

	"golang.org/x/sys/windows"
)

// group is a job object, which a process's children belong to even once it's gone.
// Going by their parent's number instead could end another program, as Windows reuses
// the numbers.
type group struct {
	mu  sync.Mutex
	job windows.Handle
}

func prepare(*exec.Cmd) {}

func groupOf(cmd *exec.Cmd) *group {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return &group{}
	}
	shell, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(cmd.Process.Pid))
	if err == nil {
		err = windows.AssignProcessToJobObject(job, shell)
		_ = windows.CloseHandle(shell)
	}
	if err != nil {
		_ = windows.CloseHandle(job)
		return &group{}
	}
	return &group{job: job}
}

func (g *group) kill() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.job != 0 {
		_ = windows.TerminateJobObject(g.job, 1)
	}
}

// close lets go of the job, not of what's in it.
func (g *group) close() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.job != 0 {
		_ = windows.CloseHandle(g.job)
		g.job = 0
	}
}
