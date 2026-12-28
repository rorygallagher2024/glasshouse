package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"glasshouse/vpn/profile"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// The profiles, each a .conf with its .name and .networks, and the socket.
const profiles = "/var/lib/tvweb/vpn"
const run = "/var/run/tvweb-vpn"

// What the controller itself may have to say; the rest is in profile/.
const (
	notFound   = "notFound"
	noTun      = "noTun"
	notStarted = "notStarted"
	refused    = "refused"
)

// failed is for what the owner cannot put right: they are told it did not
// start, and the reason goes to stderr.
func failed(why string) error {
	fmt.Fprintln(os.Stderr, "start:", why)
	return profile.Fail{Key: notStarted}
}

type entry struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Networks []string `json:"networks"`
	// off, ready, waiting for the server, or connected.
	State string `json:"state"`
	// Used is whether traffic is sent to it.
	Used bool `json:"used"`
	// Wide is whether it takes the TV's other traffic too, not only its networks.
	Wide bool  `json:"wide"`
	Down int64 `json:"down"`
	Up   int64 `json:"up"`
	// Problem is why it is not up, as error and key are.
	Problem string `json:"problem,omitempty"`
}
type result map[string]interface{}

var idOK = regexp.MustCompile("^[a-zA-Z0-9_-]{1,80}$")

func token(n int) string {
	b := make([]byte, n)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return hex.EncodeToString(b)
}
func save(file string, data []byte) error {
	f, e := os.CreateTemp(filepath.Dir(file), ".new-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	_, e = f.Write(data)
	ce := f.Close()
	if e != nil {
		return e
	}
	if ce != nil {
		return ce
	}
	return os.Rename(f.Name(), file)
}
func read(file string) string { b, _ := os.ReadFile(file); return strings.TrimSpace(string(b)) }
func list() ([]entry, error) {
	entries, e := os.ReadDir(profiles)
	if e != nil {
		return nil, e
	}
	ps := []entry{}
	for _, f := range entries {
		id := strings.TrimSuffix(f.Name(), ".conf")
		if id == f.Name() || !idOK.MatchString(id) {
			continue
		}
		name := read(profiles + "/" + id + ".name")
		if name == "" {
			name = id
		}
		networks, _ := profile.Networks(read(profiles + "/" + id + ".networks"))
		ps = append(ps, entry{ID: id, Name: name, Networks: networks, State: "off"})
	}
	sort.Slice(ps, func(i, j int) bool {
		if ps[i].Name != ps[j].Name {
			return ps[i].Name < ps[j].Name
		}
		return ps[i].ID < ps[j].ID
	})
	return ps, nil
}

// cmd runs a program, which is given up on after a while: a name that does not
// resolve would otherwise hold the lock, and Disconnect with it.
func cmd(program string, args ...string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	c := exec.CommandContext(ctx, program, args...)
	if e := c.Run(); e != nil {
		return fmt.Errorf("%s failed (%s)", filepath.Base(program), e)
	}
	return nil
}
func spawn(program string, args ...string) error {
	c := exec.Command(program, args...)
	c.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if e := c.Start(); e != nil {
		return e
	}
	return c.Process.Release()
}

// native goes on as the 64-bit program where the TV can run it. Many TVs run
// their services in 32 bits on a 64-bit processor, for which Go has no fast
// encryption in 32 bits.
func native() {
	var u unix.Utsname
	if runtime.GOARCH != "arm" || unix.Uname(&u) != nil || unix.ByteSliceToString(u.Machine[:]) != "aarch64" {
		return
	}
	if self, e := os.Executable(); e == nil {
		// Comes back only if it cannot be run.
		syscall.Exec(self+"64", os.Args, os.Environ())
	}
}

// Run as "vpn start" it returns once a controller answers, starting one where
// there is none, and as "vpn run" it is the controller.
func main() {
	native()
	syscall.Umask(0077)
	do := start
	if len(os.Args) == 2 && os.Args[1] == "run" {
		do = serve
	} else if len(os.Args) != 2 || os.Args[1] != "start" {
		do = func() error { return errors.New("usage: vpn start | run") }
	}
	if e := do(); e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}

// answer adds what went wrong to a result.
func answer(r result, e error) result {
	if r == nil {
		r = result{}
	}
	if e != nil {
		r["error"] = e.Error()
		if f, ok := e.(profile.Fail); ok {
			r["key"], r["arg"] = f.Key, f.Arg
		}
	}
	return r
}
