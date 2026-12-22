package tasks

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"runtime"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gspeager/current-client/internal/terminal"
)

type Options struct {
	Env []string
	// Runs on the run's goroutine.
	OnOutput func(data []byte)
	// Runs on the run's goroutine.
	OnDone func(result Result)
}

type Result struct {
	ExitCode int
	Duration time.Duration
	Stopped  bool
}

type run struct {
	cmd     *exec.Cmd
	group   *group
	stopped atomic.Bool
	// The shell has ended, and what it started may not have.
	over atomic.Bool
	// Closed to end the run without waiting for the rest of its output.
	stop chan struct{}
	done chan struct{}
}

type Runner struct {
	mu   sync.Mutex
	runs map[string]*run
}

func NewRunner() *Runner {
	return &Runner{runs: map[string]*run{}}
}

func shellCommand(command string) *exec.Cmd {
	if runtime.GOOS == "windows" {
		return exec.Command("cmd.exe", "/C", command)
	}
	// A login shell, as the terminal uses: an app opened from the desktop has a
	// bare PATH, without Homebrew, nvm and the like.
	shell, _ := terminal.Shell("", "")
	return exec.Command(shell, "-lc", command)
}

// Start runs command in dir, with its output and errors together, as a terminal
// would show them. Nothing is kept here: output only goes to OnOutput. The caller
// picks the id, so it knows the run before the first of its output can arrive.
func (r *Runner) Start(id, dir, command string, options Options) error {
	cmd := shellCommand(command)
	cmd.Dir = dir
	cmd.Env = options.Env
	prepare(cmd)
	// A real pipe, so Wait doesn't wait for something left running in the background
	// that still has it open.
	reader, writer, err := os.Pipe()
	if err != nil {
		return err
	}
	cmd.Stdout = writer
	cmd.Stderr = writer
	started := time.Now()
	err = cmd.Start()
	writer.Close()
	if err != nil {
		reader.Close()
		return err
	}
	current := &run{cmd: cmd, group: groupOf(cmd), done: make(chan struct{}), stop: make(chan struct{})}
	r.mu.Lock()
	r.runs[id] = current
	r.mu.Unlock()

	read := make(chan struct{})
	go func() {
		defer close(read)
		defer reader.Close()
		chunk := make([]byte, 32<<10)
		for {
			n, err := reader.Read(chunk)
			if n > 0 && options.OnOutput != nil && !current.stopped.Load() {
				options.OnOutput(bytes.Clone(chunk[:n]))
			}
			if err != nil {
				return
			}
		}
	}()
	go func() {
		err := cmd.Wait()
		current.over.Store(true)
		select {
		case <-read:
		case <-current.stop:
		}
		r.mu.Lock()
		delete(r.runs, id)
		r.mu.Unlock()
		// Stop may still be ending the group.
		if current.stopped.Load() {
			<-current.stop
		}
		current.group.close()
		close(current.done)
		if options.OnDone != nil {
			options.OnDone(Result{ExitCode: exitCode(err), Duration: time.Since(started), Stopped: current.stopped.Load()})
		}
	}()
	return nil
}

func exitCode(err error) int {
	if err == nil {
		return 0
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		return exit.ExitCode()
	}
	return 1
}

// Stop ends the run and everything it started, and returns once it has.
func (r *Runner) Stop(id string) {
	r.mu.Lock()
	current, ok := r.runs[id]
	r.mu.Unlock()
	if !ok {
		return
	}
	first := current.stopped.CompareAndSwap(false, true)
	if !current.over.Load() {
		terminal.KillTree(current.cmd.Process.Pid)
	}
	current.group.kill()
	if first {
		close(current.stop)
	}
	select {
	case <-current.done:
	case <-time.After(3 * time.Second):
	}
}

func (r *Runner) StopAll() {
	r.mu.Lock()
	ids := make([]string, 0, len(r.runs))
	for id := range r.runs {
		ids = append(ids, id)
	}
	r.mu.Unlock()
	for _, id := range ids {
		r.Stop(id)
	}
}

func (r *Runner) Running() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.runs) > 0
}
