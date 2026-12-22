package tasks

import (
	"os/exec"

	"github.com/gspeager/current-client/internal/terminal"
)

func inOwnSession(*exec.Cmd) {}

func killLeft(shell int) {
	terminal.KillOrphansOf(shell)
}
