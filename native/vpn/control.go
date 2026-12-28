package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"os"
	"os/signal"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"glasshouse/vpn/profile"

	"github.com/vishvananda/netlink"
)

// One controller runs while any tunnel is up, and holds them all, so changing
// which VPN is used is only a change of routes. Programs talk to it over this
// socket: a request on a line, as JSON, and the answer on a line.
const socket = run + "/control"

const maxConf = 200 << 10

var badFile = profile.Fail{Key: "badFile"}

type request struct {
	Do    string `json:"do"`
	ID    string `json:"id"`
	Value string `json:"value"`
	// add
	Name string `json:"name"`
	Conf string `json:"conf"`
	// apps: which profiles to have up, which of them to use, the one of the app
	// in front, which comes first, and the one for all other apps.
	Ready []string `json:"ready"`
	Use   []string `json:"use"`
	Front string   `json:"front"`
	Rest  string   `json:"rest"`
	// wait: how many milliseconds to give a profile's server to answer.
	Wait int `json:"wait"`
}

type control struct {
	sync.Mutex
	tunnels []*tunnel
	// Those that traffic is sent to, and how.
	used    []*tunnel
	have    routes
	problem map[string]string
	// What the apps need.
	apps request
	stop func()
	last time.Time
	// The TV's own network interface, and whether the firewall is behind.
	device string
	wall   chan []*tunnel
}

func (c *control) get(id string) *tunnel {
	for _, t := range c.tunnels {
		if t.id == id {
			return t
		}
	}
	return nil
}

// using is the profiles to send traffic to, the most wanted first.
func (c *control) using() []string {
	ids := []string{}
	for _, id := range append([]string{c.apps.Front, c.apps.Rest}, c.apps.Use...) {
		if id != "" && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	return ids
}

// settle brings the tunnels, routes and DNS to what is asked for. It returns
// what kept the first profile from starting.
func (c *control) settle() error {
	use := c.using()
	want := append(slices.Clone(use), c.apps.Ready...)
	changed := false
	var first error
	for _, id := range want {
		if c.get(id) != nil {
			continue
		}
		numbers, taken := map[int]bool{}, map[string]bool{}
		for _, t := range c.tunnels {
			numbers[t.n] = true
			for _, p := range t.pipe.pairs {
				taken[p.here.String()] = true
			}
		}
		t, e := up(id, c.device, numbers, taken)
		if e != nil {
			c.problem[id] = e.Error()
			if f, ok := e.(profile.Fail); ok {
				c.problem[id] = f.Key
			}
			if id == want[0] {
				first = e
			}
			continue
		}
		delete(c.problem, id)
		c.tunnels = append(c.tunnels, t)
		changed = true
	}
	drop := []*tunnel{}
	keep := []*tunnel{}
	for _, t := range c.tunnels {
		if slices.Contains(want, t.id) {
			keep = append(keep, t)
		} else {
			drop = append(drop, t)
		}
	}
	c.tunnels = keep
	changed = changed || len(drop) > 0
	if changed {
		all := map[netip.Addr]*pipe{}
		dns := false
		for _, t := range c.tunnels {
			for _, p := range t.pipe.pairs {
				all[p.here] = t.pipe
			}
			dns = dns || t.set.Wide() && len(t.set.DNS) > 0
		}
		owners.Store(&all)
		if dns && c.stop == nil {
			readDNS()
			stop, e := pointDNS()
			if e != nil {
				fmt.Fprintln(os.Stderr, "DNS:", e)
			}
			c.stop = stop
		}
		if !dns && c.stop != nil {
			c.stop()
			c.stop = nil
		}
	}

	var wide *tunnel
	order := []*tunnel{}
	for i, id := range use {
		t := c.get(id)
		if t == nil {
			continue
		}
		order = append(order, t)
		// What an app that was left needs may stay in use beside another's, but
		// not take the TV's other traffic.
		if wide == nil && t.set.Wide() && (id == c.apps.Front || id == c.apps.Rest) {
			wide = t
		}
		if i == 0 || t == wide {
			t.greet()
		}
	}
	c.used = slices.DeleteFunc(slices.Clone(order), func(t *tunnel) bool { return t.set.Wide() && t != wide })
	var dns *upstream
	if wide != nil && len(wide.set.DNS) > 0 {
		dns = &upstream{wide.set.DNS, wide.name}
	}
	vpnDNS.Store(dns)
	if e := c.have.apply(plan(order, wide)); e != nil && first == nil {
		first = e
	}
	for _, t := range drop {
		t.close()
	}
	if changed {
		// Beside the work: it takes longer than all the rest, and no app waits for it.
		select {
		case <-c.wall:
		default:
		}
		c.wall <- slices.Clone(c.tunnels)
	}
	return first
}

func (c *control) status() (result, error) {
	ps, e := list()
	if e != nil {
		return nil, e
	}
	for i := range ps {
		p := &ps[i]
		if set, e := load(p.ID); e != nil {
			// Its networks may be the TV's own by now.
			p.Problem = e.Error()
			if f, ok := e.(profile.Fail); ok {
				p.Problem = f.Key
			}
		} else {
			p.Wide = set.Wide()
		}
		if why := c.problem[p.ID]; why != "" {
			p.Problem = why
		}
		t := c.get(p.ID)
		if t == nil {
			continue
		}
		p.Used = slices.Contains(c.used, t)
		last, down, up := t.numbers()
		p.Down, p.Up = down, up
		switch {
		case last.IsZero():
			p.State = "waiting"
		case !p.Used:
			p.State = "ready"
		case time.Since(last) > 200*time.Second && t.asking():
			p.State = "waiting"
		default:
			p.State = "connected"
		}
		if t.lost.Load() && last.IsZero() {
			p.Problem = refused
		}
	}
	return result{"profiles": ps}, nil
}

func (c *control) handle(q request) (result, error) {
	c.Lock()
	c.last = time.Now()
	e := c.change(q)
	if q.Do == "wait" {
		// Not holding up other requests, such as for another app.
		until := time.Now().Add(time.Duration(min(q.Wait, 10000)) * time.Millisecond)
		for t := c.get(q.ID); t != nil && c.get(q.ID) == t && time.Since(t.seen()) > 3*time.Minute && time.Now().Before(until); {
			c.Unlock()
			time.Sleep(10 * time.Millisecond)
			c.Lock()
		}
	}
	defer c.Unlock()
	r, se := c.status()
	if se != nil {
		return nil, se
	}
	return r, e
}

func (c *control) change(q request) error {
	switch q.Do {
	case "status", "wait":
		return nil
	case "apps":
		c.apps = q
		c.apps.Conf = ""
		return c.settle()
	case "add":
		return add(q.Name, q.Conf, q.Value)
	case "delete", "networks", "rename":
	default:
		return errors.New("unknown request")
	}
	if !idOK.MatchString(q.ID) {
		return profile.Fail{Key: notFound}
	}
	file := profiles + "/" + q.ID
	if _, e := os.Stat(file + ".conf"); e != nil {
		return profile.Fail{Key: notFound}
	}
	switch q.Do {
	case "rename":
		name := title(q.Value)
		if name == "" {
			return nil
		}
		return save(file+".name", []byte(name))
	case "networks":
		if e := setNetworks(file, q.Value); e != nil {
			return e
		}
		if c.get(q.ID) != nil {
			c.without(q.ID)
			return c.settle()
		}
		delete(c.problem, q.ID)
		return nil
	}
	// delete
	if e := os.Remove(file + ".conf"); e != nil {
		return e
	}
	os.Remove(file + ".name")
	os.Remove(file + ".networks")
	delete(c.problem, q.ID)
	gone := func(id string) bool { return id == q.ID }
	if c.apps.Front == q.ID {
		c.apps.Front = ""
	}
	if c.apps.Rest == q.ID {
		c.apps.Rest = ""
	}
	c.apps.Use = slices.DeleteFunc(c.apps.Use, gone)
	c.apps.Ready = slices.DeleteFunc(c.apps.Ready, gone)
	return c.settle()
}

// without takes a tunnel down so that settle starts it again, as its profile
// now is.
func (c *control) without(id string) {
	apps := c.apps
	other := func(ids []string) []string {
		return slices.DeleteFunc(slices.Clone(ids), func(x string) bool { return x == id })
	}
	if apps.Front == id {
		c.apps.Front = ""
	}
	if apps.Rest == id {
		c.apps.Rest = ""
	}
	c.apps.Use, c.apps.Ready = other(apps.Use), other(apps.Ready)
	c.settle()
	c.apps = apps
}

// title is a name fit to show: one line, not too long.
func title(s string) string {
	s = strings.Join(strings.Fields(strings.ToValidUTF8(s, "")), " ")
	if r := []rune(s); len(r) > 60 {
		s = string(r[:60])
	}
	return s
}

// add keeps a new profile once it is known to be good.
func add(name, conf, networks string) error {
	if e := tunDevice(); e != nil {
		return e
	}
	if len(conf) == 0 || len(conf) > maxConf {
		return badFile
	}
	p, e := profile.Parse(conf)
	if e != nil {
		return e
	}
	only, e := profile.Networks(networks)
	if e == nil {
		e = p.Limit(only, localNetworks())
	}
	if e != nil {
		return e
	}
	if name = title(name); name == "" {
		name = "VPN"
	}
	file := profiles + "/" + token(8)
	if e = save(file+".name", []byte(name)); e == nil && len(only) > 0 {
		e = save(file+".networks", []byte(strings.Join(only, " ")))
	}
	// Last, as a profile is listed by its .conf.
	if e == nil {
		e = save(file+".conf", []byte(conf))
	}
	return e
}

// setNetworks keeps the networks a profile is limited to; none lifts the limit.
func setNetworks(file, text string) error {
	networks, e := profile.Networks(text)
	if e != nil {
		return e
	}
	raw, e := os.ReadFile(file + ".conf")
	if e != nil {
		return e
	}
	p, e := profile.Parse(string(raw))
	if e != nil {
		return e
	}
	if e = p.Limit(networks, localNetworks()); e != nil {
		return e
	}
	if len(networks) == 0 {
		if e = os.Remove(file + ".networks"); os.IsNotExist(e) {
			e = nil
		}
		return e
	}
	return save(file+".networks", []byte(strings.Join(networks, " ")))
}

// serve is the controller. It ends by itself a while after it has nothing to do.
func serve() error {
	for _, p := range []string{profiles, run} {
		if e := os.MkdirAll(p, 0700); e != nil {
			return e
		}
	}
	lock, e := os.OpenFile(run+"/lock", os.O_CREATE|os.O_RDWR, 0600)
	if e != nil {
		return e
	}
	if e = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); e != nil {
		// Another was started at the same moment.
		return nil
	}
	// Who to stop, for tvwebctl.
	if e = lock.Truncate(0); e == nil {
		_, e = fmt.Fprintln(lock, os.Getpid())
	}
	if e != nil {
		return e
	}
	debug.SetGCPercent(50)
	debug.SetMemoryLimit(96 << 20)
	sweep()
	c := &control{have: routes{}, problem: map[string]string{}, last: time.Now(), device: physical(), wall: make(chan []*tunnel, 1)}
	os.Remove(socket)
	l, e := net.Listen("unix", socket)
	if e != nil {
		return e
	}
	go func() {
		for t := range c.wall {
			firewall(t)
		}
	}()
	go c.watch()
	end := make(chan os.Signal, 1)
	signal.Notify(end, syscall.SIGTERM, syscall.SIGINT)
	signal.Ignore(syscall.SIGHUP, syscall.SIGPIPE)
	go c.tend(end)
	go func() {
		for {
			conn, e := l.Accept()
			if e != nil {
				return
			}
			go c.talk(conn)
		}
	}()
	<-end
	c.Lock()
	l.Close()
	c.apps = request{}
	c.settle()
	sweep()
	return nil
}

func (c *control) talk(conn net.Conn) {
	defer conn.Close()
	in := bufio.NewReaderSize(conn, 64<<10)
	for {
		line, e := in.ReadBytes('\n')
		if e != nil {
			return
		}
		var q request
		var r result
		if e = json.Unmarshal(line, &q); e == nil {
			r, e = c.handle(q)
		}
		if json.NewEncoder(conn).Encode(answer(r, e)) != nil {
			return
		}
	}
}

// watch follows the TV from one network to another, as from Wi-Fi to a cable.
func (c *control) watch() {
	changes := make(chan netlink.RouteUpdate, 64)
	if netlink.RouteSubscribe(changes, nil) != nil {
		return
	}
	for range changes {
		time.Sleep(300 * time.Millisecond)
		for len(changes) > 0 {
			<-changes
		}
		now := physical()
		c.Lock()
		if now != c.device {
			c.device = now
			for _, t := range c.tunnels {
				t.bind.use(now)
				if now != "" {
					t.greet()
				}
			}
		}
		c.Unlock()
	}
}

// tend looks a server up again when it has stopped answering, and ends a
// controller with nothing to do.
func (c *control) tend(end chan os.Signal) {
	self, _ := os.Readlink("/proc/self/exe")
	for range time.Tick(15 * time.Second) {
		c.Lock()
		use := c.using()
		var silent []*tunnel
		for _, t := range c.tunnels {
			if slices.Contains(use, t.id) && time.Since(t.seen()) > 150*time.Second {
				silent = append(silent, t)
			}
		}
		idle := time.Since(c.last) > time.Minute
		// An update of Glasshouse: the next request starts the new one.
		now, _ := os.Readlink("/proc/self/exe")
		if idle && (len(c.tunnels) == 0 || now != self && len(use) == 0) {
			select {
			case end <- syscall.SIGTERM:
			default:
			}
		}
		c.Unlock()
		for _, t := range silent {
			t.again()
		}
	}
}

// start returns once a controller answers.
func start() error {
	self, e := os.Executable()
	if e != nil {
		return e
	}
	for i := 0; i < 250; i++ {
		var conn net.Conn
		if conn, e = net.Dial("unix", socket); e == nil {
			return conn.Close()
		}
		// Again now and then: one that was ending may have held the lock.
		if i%50 == 0 {
			if e = spawn(self, "run"); e != nil {
				return e
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	return e
}
