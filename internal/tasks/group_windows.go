package tasks

import "os/exec"

func inOwnGroup(*exec.Cmd) {}

func killGroup(int) {}
