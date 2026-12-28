package main

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/vishvananda/netlink"
	"golang.org/x/sys/unix"
)

// Marks the routes as ours, so that one left by a crash is known.
const protocol = 71

// physical is the TV's own network interface, the one with the default route.
func physical() string {
	routes, _ := netlink.RouteList(nil, netlink.FAMILY_ALL)
	best, name := 0, ""
	for _, r := range routes {
		if r.LinkIndex == 0 || r.Protocol == protocol || r.Dst != nil && !r.Dst.IP.IsUnspecified() || r.Type != unix.RTN_UNICAST {
			continue
		}
		if ones := 0; r.Dst != nil {
			if ones, _ = r.Dst.Mask.Size(); ones != 0 {
				continue
			}
		}
		link, e := netlink.LinkByIndex(r.LinkIndex)
		if e == nil && link.Attrs().Name != "lo" && (name == "" || r.Priority < best) {
			best, name = r.Priority, link.Attrs().Name
		}
	}
	return name
}

// localNetworks is each of the TV's own addresses with its network, leaving
// out the tunnels'.
func localNetworks() []*net.IPNet {
	out := []*net.IPNet{}
	devices, _ := net.Interfaces()
	for _, d := range devices {
		if strings.HasPrefix(d.Name, iface) || d.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, _ := d.Addrs()
		for _, a := range addrs {
			if n, ok := a.(*net.IPNet); ok {
				out = append(out, n)
			}
		}
	}
	return out
}

// The routes that are set, by network, with the interface each leads to.
type routes map[string]int

// nowhere stands for no interface: the addresses are out of reach.
const nowhere = -1

// plan is where traffic goes. using is the tunnels in use, the most wanted
// first; wide is the one that the TV's other traffic goes through, if any.
func plan(using []*tunnel, wide *tunnel) routes {
	want := routes{}
	for _, t := range using {
		if t.set.Wide() && t != wide {
			continue
		}
		for _, r := range t.set.Routes {
			parts := []string{r}
			// Two halves go before the TV's own default route and leave it be.
			switch r {
			case "0.0.0.0/0":
				parts = []string{"0.0.0.0/1", "128.0.0.0/1"}
			case "::/0":
				parts = []string{"::/1", "8000::/1"}
			}
			for _, p := range parts {
				if _, ok := want[p]; !ok {
					want[p] = t.index
				}
			}
		}
	}
	if wide != nil {
		six := false
		for _, r := range wide.set.Routes {
			six = six || strings.Contains(r, ":")
		}
		if !six {
			// Otherwise IPv6 would go around the VPN.
			want["2000::/3"] = nowhere
		}
	}
	return want
}
func route(network string, to int) *netlink.Route {
	_, dst, _ := net.ParseCIDR(network)
	r := &netlink.Route{Dst: dst, Protocol: protocol, LinkIndex: to}
	if to == nowhere {
		r.Type, r.LinkIndex = unix.RTN_UNREACHABLE, 0
	}
	return r
}

// apply changes the routes that differ. New ones first, so that nothing slips
// out beside the VPN in between.
func (have routes) apply(want routes) error {
	var first error
	for n, to := range want {
		if old, ok := have[n]; ok && old == to {
			continue
		}
		if e := netlink.RouteReplace(route(n, to)); e != nil {
			if to != nowhere && !strings.Contains(n, ":") && first == nil {
				first = failed("route " + n + ": " + e.Error())
			}
			continue
		}
		have[n] = to
	}
	for n, to := range have {
		if _, ok := want[n]; !ok {
			netlink.RouteDel(route(n, to))
			delete(have, n)
		}
	}
	return first
}

// sweep takes away what a controller that was killed left behind.
func sweep() {
	all, _ := netlink.RouteList(nil, netlink.FAMILY_ALL)
	for i := range all {
		if all[i].Protocol == protocol {
			netlink.RouteDel(&all[i])
		}
	}
	for strings.Contains(read(resolvConf), dnsAddress) && syscall.Unmount(real(resolvConf), 0) == nil {
	}
	firewall(nil)
}

// When a VPN is no longer used, a connection opened over it would be sent out
// of the TV's own network under the tunnel's address and wait for an answer
// that cannot come. The firewall ends it instead. A kernel without one leaves
// such connections to their timeout.
const chain = "TVWEB_VPN"

var wall sync.Mutex

func firewall(tunnels []*tunnel) {
	wall.Lock()
	defer wall.Unlock()
	if len(tunnels) == 0 {
		for cmd("iptables", "-D", "OUTPUT", "-j", chain) == nil {
		}
		cmd("iptables", "-F", chain)
		cmd("iptables", "-X", chain)
		return
	}
	if cmd("iptables", "-F", chain) != nil {
		if cmd("iptables", "-N", chain) != nil {
			return
		}
		cmd("iptables", "-I", "OUTPUT", "-j", chain)
	}
	cmd("iptables", "-A", chain, "-o", iface+"+", "-j", "RETURN")
	cmd("iptables", "-A", chain, "-o", "lo", "-j", "RETURN")
	for _, t := range tunnels {
		for _, a := range t.pipe.pairs {
			if a.here.Is4() {
				cmd("iptables", "-A", chain, "-s", a.here.String(), "-p", "tcp", "-j", "REJECT", "--reject-with", "tcp-reset")
			}
		}
	}
}

// DNS. The TV is pointed once at the controller, which passes each question to
// the servers of the VPN in use, or to the TV's own. So a change of VPN is not
// a change of the TV's settings, which running apps may not notice.
const (
	resolvConf = "/etc/resolv.conf"
	dnsAddress = "127.0.54.1"
)

type upstream struct {
	servers []string
	device  string
}

var (
	// The TV's own servers, kept from before the TV was pointed here.
	ownDNS []string
	// The VPN's, nil where it has none.
	vpnDNS atomic.Pointer[upstream]
)

func real(file string) string {
	if f, e := filepath.EvalSymlinks(file); e == nil {
		return f
	}
	return file
}
func readDNS() {
	ownDNS = nil
	for _, line := range strings.Split(read(resolvConf), "\n") {
		if f := strings.Fields(line); len(f) > 1 && f[0] == "nameserver" && f[1] != dnsAddress {
			ownDNS = append(ownDNS, f[1])
		}
	}
}

// ask opens a connection to the first DNS server that takes one.
func (u *upstream) dial(ctx context.Context, network string, skip int) (net.Conn, error) {
	if skip >= len(u.servers) {
		return nil, errors.New("no DNS server")
	}
	d := net.Dialer{Timeout: 3 * time.Second}
	if u.device != "" {
		d.Control = func(_, _ string, c syscall.RawConn) error {
			var e error
			c.Control(func(fd uintptr) { e = unix.BindToDevice(int(fd), u.device) })
			return e
		}
	}
	return d.DialContext(ctx, network, net.JoinHostPort(u.servers[skip], "53"))
}
func servers() *upstream {
	if u := vpnDNS.Load(); u != nil {
		return u
	}
	return &upstream{servers: ownDNS}
}

// lookup finds a VPN server by the TV's own DNS, never by a VPN's.
func lookup(ctx context.Context, host string) (netip.Addr, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	turn := atomic.Int32{}
	r := net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
		own := &upstream{servers: ownDNS}
		return own.dial(ctx, network, int(turn.Add(1)-1)%max(1, len(ownDNS)))
	}}
	for _, family := range []string{"ip4", "ip6"} {
		if all, e := r.LookupNetIP(ctx, family, host); e == nil && len(all) > 0 {
			return all[0].Unmap(), nil
		}
	}
	return netip.Addr{}, fmt.Errorf("no address for the server")
}

// serveDNS answers on dnsAddress until stop is called.
func serveDNS() (stop func(), err error) {
	u, e := net.ListenPacket("udp4", dnsAddress+":53")
	if e != nil {
		return nil, e
	}
	l, e := net.Listen("tcp4", dnsAddress+":53")
	if e != nil {
		u.Close()
		return nil, e
	}
	go func() {
		for {
			b := make([]byte, 4096)
			n, from, e := u.ReadFrom(b)
			if errors.Is(e, net.ErrClosed) {
				return
			}
			if e == nil && n > 12 {
				go func() {
					if a := question(b[:n]); a != nil {
						u.WriteTo(a, from)
					}
				}()
			}
		}
	}()
	go func() {
		for {
			c, e := l.Accept()
			if e != nil {
				return
			}
			go func() {
				defer c.Close()
				up, e := servers().dial(context.Background(), "tcp", 0)
				if e != nil {
					return
				}
				defer up.Close()
				until := time.Now().Add(15 * time.Second)
				c.SetDeadline(until)
				up.SetDeadline(until)
				go io.Copy(up, c)
				io.Copy(c, up)
			}()
		}
	}()
	return func() { u.Close(); l.Close() }, nil
}

// question passes a question on and returns the answer, nil where there is
// none: the asker then tries again, or the TV's own servers.
func question(b []byte) []byte {
	to := servers()
	for i := range to.servers {
		c, e := to.dial(context.Background(), "udp", i)
		if e != nil {
			continue
		}
		c.SetDeadline(time.Now().Add(2 * time.Second))
		c.Write(b)
		a := make([]byte, 4096)
		for {
			n, e := c.Read(a)
			if e != nil {
				break
			}
			if n >= 12 && binary.BigEndian.Uint16(a) == binary.BigEndian.Uint16(b) {
				c.Close()
				return a[:n]
			}
		}
		c.Close()
	}
	return nil
}

// pointDNS points the TV at the controller, with its own servers after it:
// should the controller die, names are still found.
func pointDNS() (stop func(), err error) {
	stopServing, e := serveDNS()
	if e != nil {
		return nil, e
	}
	file := run + "/resolv.conf"
	old, _ := os.ReadFile(resolvConf)
	if e = os.WriteFile(file, append([]byte("nameserver "+dnsAddress+"\n"), old...), 0644); e == nil {
		e = os.Chmod(file, 0644)
	}
	over := real(resolvConf)
	// Kept open from before, to touch the file under the mount: programs that
	// watch it, as the TV's browser does, then read it again.
	under, _ := os.Open(over)
	touch := func() {
		if under != nil {
			now := unix.NsecToTimeval(time.Now().UnixNano())
			unix.Futimes(int(under.Fd()), []unix.Timeval{now, now})
		}
	}
	if e == nil {
		e = syscall.Mount(file, over, "", syscall.MS_BIND, "")
	}
	if e != nil {
		stopServing()
		return nil, e
	}
	touch()
	return func() {
		if e := syscall.Unmount(over, 0); e != nil {
			syscall.Unmount(over, syscall.MNT_DETACH)
		}
		touch()
		if under != nil {
			under.Close()
		}
		stopServing()
	}, nil
}
