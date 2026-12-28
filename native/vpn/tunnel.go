package main

import (
	"context"
	"encoding/hex"
	"fmt"
	"net"
	"net/netip"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"glasshouse/vpn/profile"

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
	"github.com/amnezia-vpn/amneziawg-go/v3/device"
	"github.com/amnezia-vpn/amneziawg-go/v3/tun"
	"github.com/vishvananda/netlink"
	"golang.org/x/sys/unix"
)

// The tunnels' interfaces are named with this and a number.
const iface = "tvwebvpn"

// A server that answered this recently still has valid keys.
const fresh = 120 * time.Second

// tunnel is a profile that is up. Up does not mean used: it carries only what
// the routes in net.go send it, and says nothing to its server otherwise.
type tunnel struct {
	id    string
	set   profile.Settings
	name  string
	index int
	n     int
	pipe  *pipe
	dev   *device.Device
	bind  *bind
	done  context.CancelFunc
	// The server's name was not found.
	lost atomic.Bool
	mu   sync.Mutex
	was  map[string]string
	// What was received and sent when something last came in.
	heard, said int64
}

// bind is the engine's connection to the servers, kept on the TV's own network
// whatever the routes say: a tunnel must not go through a tunnel.
type bind struct {
	conn.Bind
	mu     sync.Mutex
	device string
}

func (b *bind) Open(port uint16) ([]conn.ReceiveFunc, uint16, error) {
	fns, actual, e := b.Bind.Open(port)
	if e == nil {
		b.mu.Lock()
		b.tie()
		b.mu.Unlock()
	}
	return fns, actual, e
}
func (b *bind) use(device string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.device != device {
		b.device = device
		b.tie()
	}
}
func (b *bind) tie() {
	device := b.device
	if device == "" {
		// No network: out of the way of the tunnels, where nothing is found.
		device = "lo"
	}
	sockets := b.Bind.(conn.PeekLookAtSocketFd)
	for _, peek := range []func() (int, error){sockets.PeekLookAtSocketFd4, sockets.PeekLookAtSocketFd6} {
		if fd, e := peek(); e == nil && fd >= 0 {
			if e = unix.BindToDevice(fd, device); e != nil {
				fmt.Fprintln(os.Stderr, "bind:", e)
			}
		}
	}
}

// load reads a profile and limits it to the networks chosen for it.
func load(id string) (profile.Settings, error) {
	raw, e := os.ReadFile(profiles + "/" + id + ".conf")
	if e != nil {
		return profile.Settings{}, profile.Fail{Key: notFound}
	}
	p, e := profile.Parse(string(raw))
	if e != nil {
		return p, e
	}
	networks, e := profile.Networks(read(profiles + "/" + id + ".networks"))
	if e != nil {
		return p, e
	}
	return p, p.Limit(networks, localNetworks())
}

// tunDevice makes sure there is /dev/net/tun.
func tunDevice() error {
	if _, e := os.Stat("/dev/net/tun"); os.IsNotExist(e) {
		// devtmpfs on older webOS versions may omit the node for a built-in driver.
		if read("/sys/class/misc/tun/dev") != "10:200" {
			cmd("modprobe", "tun")
		}
		if read("/sys/class/misc/tun/dev") == "10:200" {
			os.MkdirAll("/dev/net", 0755)
			syscall.Mknod("/dev/net/tun", syscall.S_IFCHR|0600, 10*256+200)
		}
	}
	if _, e := os.Stat("/dev/net/tun"); e != nil {
		return profile.Fail{Key: noTun}
	}
	return nil
}

// up starts a profile's tunnel, with no traffic sent to it yet. taken is the
// numbers and addresses the other tunnels have.
func up(id, physical string, numbers map[int]bool, taken map[string]bool) (t *tunnel, err error) {
	set, e := load(id)
	if e != nil {
		return nil, e
	}
	if e = tunDevice(); e != nil {
		return nil, e
	}
	t = &tunnel{id: id, set: set}
	for numbers[t.n] {
		t.n++
	}
	t.name = iface + strconv.Itoa(t.n)
	native, e := tun.CreateTUN(t.name, set.MTU)
	if e != nil {
		return nil, failed("TUN: " + e.Error())
	}
	t.pipe = &pipe{Device: native, handed: make(chan []byte, 256)}
	t.bind = &bind{Bind: conn.NewStdNetBind(), device: physical}
	t.dev = device.NewDevice(t.pipe, t.bind, &device.Logger{Verbosef: device.DiscardLogf, Errorf: func(f string, a ...any) {
		fmt.Fprintf(os.Stderr, t.name+": "+f+"\n", a...)
	}})
	ctx, cancel := context.WithCancel(context.Background())
	t.done = cancel
	defer func() {
		if err != nil {
			t.close()
			t = nil
		}
	}()
	link, e := netlink.LinkByName(t.name)
	if e != nil {
		return t, failed(e.Error())
	}
	t.index = link.Attrs().Index
	for i, a := range set.Addresses {
		there, _ := netip.ParseAddr(a)
		here, bits := there, 32
		if there.Is6() {
			bits = 128
		}
		if taken[a] {
			// Two profiles with one address: the TV sees this one under another.
			own := fmt.Sprintf("198.18.71.%d", t.n*8+i+1)
			if there.Is6() {
				own = fmt.Sprintf("fd67:6c61:7373::%x", t.n*8+i+1)
			}
			here = netip.MustParseAddr(own)
		}
		t.pipe.pairs = append(t.pipe.pairs, pair{here, there})
		addr := &netlink.Addr{IPNet: &net.IPNet{IP: here.AsSlice(), Mask: net.CIDRMask(bits, bits)}}
		if bits == 128 {
			// No wait for duplicate address detection, which a tunnel has no use for.
			addr.Flags = unix.IFA_F_NODAD
		}
		if e = netlink.AddrAdd(link, addr); e != nil && !(bits == 128 && len(set.Addresses) > 1) {
			return t, failed("address: " + e.Error())
		}
	}
	netlink.LinkSetTxQLen(link, 1000)
	if e = netlink.LinkSetUp(link); e != nil {
		return t, failed(e.Error())
	}
	var conf strings.Builder
	conf.WriteString(set.Device)
	for _, p := range set.Peers {
		conf.WriteString("public_key=" + p.Key + "\n" + p.Lines)
	}
	if e = t.dev.IpcSet(conf.String()); e != nil {
		// The engine quotes the value it refused, which may be a key.
		return t, profile.Fail{Key: refused}
	}
	// A server given by its number needs no looking up, so is there at once.
	if all, _ := t.find(ctx, false); all {
		t.start()
	} else {
		go func() {
			for {
				if all, _ := t.find(ctx, true); all {
					break
				}
				select {
				case <-ctx.Done():
					return
				case <-time.After(3 * time.Second):
				}
			}
			t.start()
		}()
	}
	return t, nil
}

// start opens the connection to the server and greets it, so that a wrong
// profile shows before an app needs it, and the keys are ready for the app.
func (t *tunnel) start() {
	t.dev.Up()
	t.greet()
}

// find sets the servers' addresses, looked up again where they have a name:
// a home server's may change. It says whether every server has one,
// and whether any is new.
func (t *tunnel) find(ctx context.Context, names bool) (all, changed bool) {
	all = true
	for _, p := range t.set.Peers {
		if p.Host == "" {
			continue
		}
		ip, e := netip.ParseAddr(p.Host)
		if e != nil && names {
			ip, e = lookup(ctx, p.Host)
			t.lost.Store(e != nil)
		}
		if e != nil {
			all = false
			continue
		}
		to := netip.AddrPortFrom(ip, port(p.Port)).String()
		t.mu.Lock()
		if t.was[p.Key] != to && t.dev.IpcSet("public_key="+p.Key+"\nupdate_only=true\nendpoint="+to+"\n") == nil {
			if t.was == nil {
				t.was = map[string]string{}
			}
			t.was[p.Key] = to
			changed = true
		}
		t.mu.Unlock()
	}
	return
}
func port(s string) uint16 { n, _ := strconv.Atoi(s); return uint16(n) }

// greet asks each server for new keys where the old ones have run out.
func (t *tunnel) greet() {
	if time.Since(t.seen()) < fresh {
		return
	}
	for _, p := range t.set.Peers {
		var key device.NoisePublicKey
		if b, e := hex.DecodeString(p.Key); e == nil && copy(key[:], b) == len(key) {
			if peer := t.dev.LookupPeer(key); peer != nil {
				peer.SendHandshakeInitiation(false)
			}
		}
	}
}

// numbers reads the engine's counters: when a server last answered, and the
// bytes received and sent.
func (t *tunnel) numbers() (last time.Time, down, up int64) {
	text, _ := t.dev.IpcGet()
	for _, line := range strings.Split(text, "\n") {
		k, v, _ := strings.Cut(line, "=")
		n, _ := strconv.ParseInt(v, 10, 64)
		switch k {
		case "last_handshake_time_sec":
			if n > 0 && time.Unix(n, 0).After(last) {
				last = time.Unix(n, 0)
			}
		case "rx_bytes":
			down += n
		case "tx_bytes":
			up += n
		}
	}
	return
}
func (t *tunnel) seen() time.Time { last, _, _ := t.numbers(); return last }

// asking says whether the server owes an answer: a tunnel with nothing to send
// is silent, and no worse for it.
func (t *tunnel) asking() bool {
	_, down, up := t.numbers()
	t.mu.Lock()
	defer t.mu.Unlock()
	// Counted from the last time that something came in.
	if down != t.heard {
		t.heard, t.said = down, up
	}
	return up-t.said > 400
}

// again looks for a server that is silent under a new address.
func (t *tunnel) again() {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, changed := t.find(ctx, true); changed {
		t.greet()
	}
}
func (t *tunnel) close() {
	t.done()
	t.dev.Close()
}
