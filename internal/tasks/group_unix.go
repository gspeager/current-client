//go:build !windows

package tasks

import (
	"os/exec"
	"syscall"
)

// A session has no terminal, so a command that asks for one fails. In a group alone it
// would hang, suspended, when the app was started from a terminal.
func inOwnSession(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
}

// killLeft ends what the shell left in the background.
func killLeft(shell int) {
	_ = syscall.Kill(-shell, syscall.SIGKILL)
}
