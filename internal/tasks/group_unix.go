//go:build !windows

package tasks

import (
	"os/exec"
	"syscall"
)

// group is everything a command starts, whether or not the shell is still there.
type group struct{ shell int }

// A session has no terminal, so a command that asks for one fails. In a group alone it
// would hang, suspended, when the app was started from a terminal.
func prepare(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
}

func groupOf(cmd *exec.Cmd) *group {
	return &group{shell: cmd.Process.Pid}
}

func (g *group) kill() {
	_ = syscall.Kill(-g.shell, syscall.SIGKILL)
}

func (g *group) close() {}
