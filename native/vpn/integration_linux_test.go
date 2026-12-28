//go:build integration

package main

// Runs the built controller in a small internet of its own, on a Linux that
// can be thrown away: see test.sh. The TV is this process; a router and
// two VPN servers, A and B, are others, each with its own network. Every one
// of them has a web server at the same address, so an answer says which way
// the TV's traffic went.

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"testing"
	"time"

	"glasshouse/vpn/profile"

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
	"github.com/amnezia-vpn/amneziawg-go/v3/device"
	"github.com/amnezia-vpn/amneziawg-go/v3/tun"
	"github.com/vishvananda/netlink"
	"golang.org/x/crypto/curve25519"
)

const (
	program = "/runtime/vpn"
	web     = "198.51.100.1"
	awg     = "Jc = 3\nJmin = 32\nJmax = 72\nS1 = 23\nS2 = 28\nH1 = 112233\nH2 = 223344\nH3 = 334455\nH4 = 445566\n"
)

func must(t testing.TB, e error) {
	t.Helper()
	if e != nil {
		t.Fatal(e)
	}
}
func check(e error) {
	if e != nil {
		panic(e)
	}
}

// keys are made from a name, so that both sides know them.
func keys(name string) (private, public string) {
	k := make([]byte, 32)
	copy(k[1:], name)
	p, _ := curve25519.X25519(k, curve25519.Basepoint)
	return base64.StdEncoding.EncodeToString(k), base64.StdEncoding.EncodeToString(p)
}
func addr(link netlink.Link, a string) {
	x, e := netlink.ParseAddr(a)
	check(e)
	check(netlink.AddrAdd(link, x))
}
func link(name string) netlink.Link {
	for {
		if l, e := netlink.LinkByName(name); e == nil {
			check(netlink.LinkSetUp(l))
			return l
		}
		time.Sleep(10 * time.Millisecond)
	}
}
func TestMain(m *testing.M) {
	if role := os.Getenv("ROLE"); role != "" {
		play(role)
		select {}
	}
	os.Exit(m.Run())
}

// play is the router R or a VPN server.
func play(role string) {
	lo := link("lo")
	addr(lo, web+"/32")
	eth := link("eth" + role)
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, role+" "+r.RemoteAddr) })
	mux.HandleFunc("/much", func(w http.ResponseWriter, r *http.Request) {
		b := make([]byte, 1<<20)
		for until := time.Now().Add(4 * time.Second); time.Now().Before(until); {
			if _, e := w.Write(b); e != nil {
				return
			}
		}
	})
	// A connection that stays open, to see what becomes of it.
	l, e := net.Listen("tcp", web+":7")
	check(e)
	go func() {
		for {
			c, _ := l.Accept()
			go io.Copy(c, c)
		}
	}()
	go http.ListenAndServe(web+":80", mux)
	dns := "192.168.41.1:53"
	if role == "R" {
		addr(eth, "192.168.41.1/24")
		os.WriteFile("/proc/sys/net/ipv4/ip_forward", []byte("1"), 0)
		for i, s := range []string{"A", "B"} {
			l := link("eth" + s + "R")
			addr(l, fmt.Sprintf("192.168.%d.1/24", 42+i))
			_, to, _ := net.ParseCIDR(fmt.Sprintf("203.0.113.%d/32", i+1))
			for netlink.RouteAdd(&netlink.Route{Dst: to, Gw: net.IPv4(192, 168, byte(42+i), 2)}) != nil {
				time.Sleep(10 * time.Millisecond)
			}
		}
	} else {
		i := int(role[0] - 'A')
		addr(eth, fmt.Sprintf("192.168.%d.2/24", 42+i))
		addr(lo, fmt.Sprintf("203.0.113.%d/32", i+1))
		check(netlink.RouteAdd(&netlink.Route{Gw: net.IPv4(192, 168, byte(42+i), 1)}))
		private, _ := keys(role)
		_, tv := keys("tv" + role)
		extra := ""
		if role == "B" {
			extra = awg
		}
		// The parser wants an address, which the test sets itself.
		p, e := profile.Parse("[Interface]\nPrivateKey = " + private + "\nListenPort = 51820\nAddress = 10.2.0.1\n" + extra + "[Peer]\nPublicKey = " + tv + "\nAllowedIPs = 10.2.0.2/32\n")
		check(e)
		d, e := tun.CreateTUN("wg", 1420)
		check(e)
		dev := device.NewDevice(d, conn.NewDefaultBind(), device.NewLogger(device.LogLevelError, role+" "))
		check(dev.IpcSet(p.Device + "public_key=" + p.Peers[0].Key + "\n" + p.Peers[0].Lines))
		w := link("wg")
		addr(w, "10.2.0.1/24")
		addr(w, "192.168.50.1/24")
		check(dev.Up())
		dns = "10.2.0.1:53"
	}
	// Any name is at an address that tells the servers apart.
	u, e := net.ListenPacket("udp", dns)
	check(e)
	for {
		b := make([]byte, 512)
		n, from, e := u.ReadFrom(b)
		if e != nil || n < 12 {
			continue
		}
		q := b[:n]
		end := 12
		for q[end] != 0 {
			end += int(q[end]) + 1
		}
		a := append([]byte{q[0], q[1], 0x81, 0x80, 0, 1, 0, 0, 0, 0, 0, 0}, q[12:end+5]...)
		if q[end+2] == 1 {
			a[7] = 1
			a = append(a, 0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4, 9, 9, 9, role[0])
		}
		u.WriteTo(a, from)
	}
}
func internet(t *testing.T) {
	pids := map[string]int{}
	for _, role := range []string{"R", "A", "B"} {
		c := exec.Command("/proc/self/exe")
		c.Env = append(os.Environ(), "ROLE="+role)
		c.Stderr, c.Stdout = os.Stderr, os.Stderr
		c.SysProcAttr = &syscall.SysProcAttr{Cloneflags: syscall.CLONE_NEWNET, Pdeathsig: syscall.SIGKILL}
		must(t, c.Start())
		pids[role] = c.Process.Pid
	}
	wire := func(a, b string, nsA, nsB int) {
		must(t, netlink.LinkAdd(&netlink.Veth{LinkAttrs: netlink.LinkAttrs{Name: a}, PeerName: b}))
		for name, ns := range map[string]int{a: nsA, b: nsB} {
			if ns != 0 {
				l, e := netlink.LinkByName(name)
				must(t, e)
				must(t, netlink.LinkSetNsPid(l, ns))
			}
		}
	}
	link("lo")
	wire("lan0", "ethR", 0, pids["R"])
	wire("ethAR", "ethA", pids["R"], pids["A"])
	wire("ethBR", "ethB", pids["R"], pids["B"])
	addr(link("lan0"), "192.168.41.5/24")
	must(t, netlink.RouteAdd(&netlink.Route{Gw: net.IPv4(192, 168, 41, 1)}))
	must(t, os.WriteFile(resolvConf, []byte("nameserver 192.168.41.1\n"), 0644))
}

// ask is a request to the controller, which is started first.
func ask(t testing.TB, q request) result {
	t.Helper()
	c := exec.Command(program, "start")
	c.Stderr = os.Stderr
	must(t, c.Run())
	conn, e := net.Dial("unix", socket)
	must(t, e)
	defer conn.Close()
	must(t, json.NewEncoder(conn).Encode(q))
	line, e := bufio.NewReader(conn).ReadBytes('\n')
	must(t, e)
	r := result{}
	must(t, json.Unmarshal(line, &r))
	return r
}
func fine(t testing.TB, q request) result {
	t.Helper()
	r := ask(t, q)
	if r["error"] != nil {
		t.Fatalf("%v: %v", q.Do, r)
	}
	return r
}
func status(t testing.TB) []interface{} {
	t.Helper()
	return fine(t, request{Do: "status"})["profiles"].([]interface{})
}

// apps is Glasshouse's request, and how long it took.
func apps(t testing.TB, front string, use, ready []string) time.Duration {
	t.Helper()
	return tell(t, request{Front: front, Use: use, Ready: ready})
}
func tell(t testing.TB, q request) time.Duration {
	t.Helper()
	q.Do = "apps"
	conn, e := net.Dial("unix", socket)
	if e != nil {
		fine(t, q)
	} else {
		at := time.Now()
		must(t, json.NewEncoder(conn).Encode(q))
		r := result{}
		must(t, json.NewDecoder(conn).Decode(&r))
		took := time.Since(at)
		conn.Close()
		if r["error"] != nil {
			t.Fatal(r)
		}
		first := q.Front
		if first == "" {
			first = q.Rest
		}
		fine(t, request{Do: "wait", ID: first, Wait: 3000})
		return took
	}
	return 0
}
func stateOf(t testing.TB, id string) string {
	t.Helper()
	for _, p := range status(t) {
		if p := p.(map[string]interface{}); p["id"] == id {
			return p["state"].(string)
		}
	}
	return ""
}

// way is who answers on the internet, over new connections.
func way(t testing.TB) string {
	t.Helper()
	c := http.Client{Timeout: 4 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	r, e := c.Get("http://" + web + "/")
	if e != nil {
		return e.Error()
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(r.Body)
	return string(b[:1])
}

// name looks a name up as the TV's programs do, by the first server that
// answers. Go's own resolver would read the file again only every 5 seconds.
func name() string {
	last := "no server"
	for _, l := range strings.Split(read(resolvConf), "\n") {
		server := strings.TrimPrefix(l, "nameserver ")
		r := net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, server+":53")
		}}
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		a, e := r.LookupIP(ctx, "ip4", "video.example")
		cancel()
		if e == nil {
			return string(a[0].To4()[3:])
		}
		last = e.Error()
	}
	return last
}
func expect(t testing.TB, what, want string) {
	t.Helper()
	if w, n := way(t), name(); w != want || n != want {
		t.Fatalf("%s: web by %s, names by %s, not %s", what, w, n, want)
	}
}
func echo(c net.Conn) error {
	c.SetDeadline(time.Now().Add(3 * time.Second))
	if _, e := c.Write([]byte("x")); e != nil {
		return e
	}
	_, e := io.ReadFull(c, make([]byte, 1))
	return e
}
func open(t testing.TB) net.Conn {
	t.Helper()
	c, e := net.DialTimeout("tcp", web+":7", 4*time.Second)
	must(t, e)
	must(t, echo(c))
	return c
}
func conf(role, ips string) string {
	private, _ := keys("tv" + role)
	_, public := keys(role)
	extra := ""
	if role == "B" {
		extra = awg
	}
	return "[Interface]\nPrivateKey = " + private + "\nAddress = 10.2.0.2/32\nDNS = 10.2.0.1\n" + extra +
		"[Peer]\nPublicKey = " + public + "\nAllowedIPs = " + ips + "\nEndpoint = 203.0.113." + map[string]string{"A": "1", "B": "2"}[role] + ":51820\n"
}

func TestController(t *testing.T) {
	internet(t)
	before := read(resolvConf)
	if l := status(t); len(l) != 0 {
		t.Fatal(l)
	}
	must(t, os.WriteFile(profiles+"/A.conf", []byte(conf("A", "0.0.0.0/0")), 0600))
	// From here on B has the same address as A, as some providers give out.
	must(t, os.WriteFile(profiles+"/B.conf", []byte(conf("B", "0.0.0.0/0")), 0600))
	must(t, os.WriteFile(profiles+"/L.conf", []byte(conf("A", "0.0.0.0/0")), 0600))
	expect(t, "no VPN", "R")

	// Ready is not used.
	both := []string{"A", "B"}
	apps(t, "", nil, both)
	expect(t, "ready", "R")
	for _, id := range both {
		for until := time.Now().Add(3 * time.Second); stateOf(t, id) != "ready"; time.Sleep(20 * time.Millisecond) {
			if time.Now().After(until) {
				t.Fatal(id, " is ", stateOf(t, id))
			}
		}
	}
	plain := open(t)

	took := apps(t, "A", nil, both)
	expect(t, "A in front", "A")
	if at := time.Now(); echo(plain) == nil || time.Since(at) > time.Second {
		t.Fatal("a connection from before the VPN is not ended at once")
	}
	a := open(t)
	took2 := apps(t, "B", nil, both)
	expect(t, "B in front", "B")
	b := open(t)
	if e := echo(a); e != nil {
		t.Fatal("A's connection did not stay with A: ", e)
	}
	apps(t, "A", nil, both)
	expect(t, "A again", "A")
	if e := echo(b); e != nil {
		t.Fatal("B's connection did not stay with B: ", e)
	}
	if e := echo(a); e != nil {
		t.Fatal(e)
	}
	t.Logf("changing the VPN took %v and %v", took, took2)
	if took > 100*time.Millisecond || took2 > 100*time.Millisecond {
		t.Fatal("slow")
	}
	apps(t, "", nil, both)
	expect(t, "left", "R")
	if at := time.Now(); echo(a) == nil || time.Since(at) > time.Second {
		t.Fatal("a connection over a VPN no longer used is not ended at once")
	}
	apps(t, "A", nil, both)
	speed(t)

	// One for a home network beside one for everything.
	apps(t, "B", nil, []string{"B"})
	fine(t, request{Do: "networks", ID: "L", Value: "192.168.50.0/24, 192.168.41.9"})
	apps(t, "B", []string{"L"}, []string{"L", "B"})
	expect(t, "B beside a home network", "B")
	c, e := net.DialTimeout("tcp", "192.168.50.1:80", time.Second)
	if e == nil {
		t.Fatal("no web server there, yet connected")
	}
	if !strings.Contains(e.Error(), "refused") {
		t.Fatal("the home network is out of reach: ", e, c)
	}
	apps(t, "", []string{"L"}, []string{"L", "B"})
	expect(t, "only a home network", "R")
	if r := ask(t, request{Do: "networks", ID: "L", Value: "192.168.41.0/24"}); r["arg"] != "192.168.41.0/24" || r["key"] != profile.SameNetwork {
		t.Fatal("the TV's own network: ", r)
	}

	// The one for all other apps, under the apps' own.
	apps(t, "", nil, nil)
	// L has A's keys, and a server takes no second greeting under one key within 20 ms.
	time.Sleep(50 * time.Millisecond)
	tell(t, request{Rest: "A"})
	expect(t, "all other apps", "A")
	tell(t, request{Front: "B", Rest: "A"})
	expect(t, "an app over it", "B")
	tell(t, request{Rest: "A"})
	expect(t, "back", "A")

	// A controller that is killed leaves the TV with its own network.
	syscall.Kill(controller(t), syscall.SIGKILL)
	time.Sleep(200 * time.Millisecond)
	expect(t, "killed", "R")
	tell(t, request{Rest: "A"})
	expect(t, "started again", "A")
	tell(t, request{})
	expect(t, "none", "R")
	if read(resolvConf) != before {
		t.Fatal("DNS: ", read(resolvConf))
	}
	if _, e := net.InterfaceByName(iface + "0"); e == nil {
		t.Fatal("left up")
	}

	if r := ask(t, request{Do: "delete", ID: "gone"}); r["key"] != notFound {
		t.Fatal(r)
	}
	if r := ask(t, request{Do: "add", Name: " Added\n one ", Conf: conf("B", "10.0.0.0/8"), Value: "10.9.0.0/16"}); r["error"] != nil || !strings.Contains(fmt.Sprint(r["profiles"]), "name:Added one networks:[10.9.0.0/16]") {
		t.Fatal(r)
	}
	if r := ask(t, request{Do: "add", Name: "Bad", Conf: "[Interface]\nPostUp = reboot\n"}); r["key"] != profile.Unsupported || r["arg"] != "PostUp" {
		t.Fatal(r)
	}
	fine(t, request{Do: "rename", ID: "B", Value: "Films"})
	if s := fmt.Sprint(status(t)); !strings.Contains(s, "name:Films") || strings.Contains(s, "PrivateKey") {
		t.Fatal(s)
	}
	apps(t, "B", nil, []string{"B"})
	fine(t, request{Do: "delete", ID: "B"})
	expect(t, "deleted while used", "R")
	syscall.Kill(controller(t), syscall.SIGTERM)
	time.Sleep(500 * time.Millisecond)
	out, _ := exec.Command("iptables", "-S").Output()
	if strings.Contains(string(out), chain) {
		t.Fatal("firewall: ", string(out))
	}
}
func controller(t testing.TB) int {
	pid := 0
	fmt.Sscan(read(run+"/lock"), &pid)
	if b, _ := os.ReadFile(fmt.Sprintf("/proc/%d/cmdline", pid)); string(b) != program+"\x00run\x00" {
		t.Fatal("no controller")
	}
	return pid
}

// speed downloads as fast as it can, and looks at what that takes.
func speed(t *testing.T) {
	pid := controller(t)
	memory := func(what string) string {
		for _, l := range strings.Split(read(fmt.Sprintf("/proc/%d/status", pid)), "\n") {
			if strings.HasPrefix(l, what) {
				return strings.TrimSpace(l[len(what):])
			}
		}
		return ""
	}
	idle := memory("VmRSS:")
	at := time.Now()
	r, e := http.Get("http://" + web + "/much")
	must(t, e)
	n, _ := io.Copy(io.Discard, r.Body)
	r.Body.Close()
	t.Logf("%.0f Mbit/s down; memory %s at rest, %s at most", float64(n)*8/1e6/time.Since(at).Seconds(), idle, memory("VmHWM:"))
}
