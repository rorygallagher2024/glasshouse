package profile

import (
	"net"
	"reflect"
	"strings"
	"testing"
)

const full = `[Interface]
PrivateKey = YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWE= # a comment
Address = 10.8.0.2/24, fd00::2
DNS = 10.8.0.1, lan.example
[Peer]
PublicKey = YmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmI=
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = vpn.example:51820
`

func must(t *testing.T, raw string) Settings {
	t.Helper()
	p, e := Parse(raw)
	if e != nil {
		t.Fatal(e)
	}
	return p
}
func same(t *testing.T, got, want interface{}) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}
func key(e error) string {
	if f, ok := e.(Fail); ok {
		return f.Key
	}
	return ""
}

func TestParse(t *testing.T) {
	p := must(t, "\ufeff"+strings.ReplaceAll(full, "\n", "\r\n"))
	same(t, p.Addresses, []string{"10.8.0.2", "fd00::2"})
	same(t, p.DNS, []string{"10.8.0.1"})
	same(t, p.Routes, []string{"0.0.0.0/0", "::/0"})
	same(t, p.AWG, false)
	same(t, p.Device, "private_key="+strings.Repeat("61", 32)+"\n")
	same(t, p.Peers, []Peer{{Key: strings.Repeat("62", 32), Lines: "allowed_ip=0.0.0.0/0\nallowed_ip=::/0\n", Host: "vpn.example", Port: "51820"}})
	p = must(t, strings.Replace(full, "[Peer]", "Jc = 3\nH1 = 5-9\nRandomTrailers = on\n[Peer]", 1))
	same(t, p.AWG, true)
	same(t, strings.HasSuffix(p.Device, "\njc=3\nh1=5-9\nrandom_trailers=1\n"), true)
}
func TestWide(t *testing.T) {
	for ips, want := range map[string]bool{
		"0.0.0.0/0": true, "::/0": true, "0.0.0.0/1, 128.0.0.0/1": true, "10.0.0.0/8, fd00::/8": false,
		"192.168.50.0/24": false, "0.0.0.0/2, 64.0.0.0/3, 128.0.0.0/2": true,
	} {
		if got := must(t, strings.Replace(full, "0.0.0.0/0, ::/0", ips, 1)).Wide(); got != want {
			t.Fatal(ips, got)
		}
	}
}
func TestRefusals(t *testing.T) {
	for change, want := range map[string]string{
		"PostUp = reboot\n[Peer]": Unsupported, "FwMark = 1\n[Peer]": Unsupported,
		"MTU = 9\n[Peer]": Invalid, "PrivateKey = short\n[Peer]": Invalid, "RandomTrailers = maybe\n[Peer]": Invalid,
		"[Peer]\nEndpoint = nowhere": Invalid, "[Other]": Invalid, "secretkey\n[Peer]": Invalid,
	} {
		_, e := Parse(strings.Replace(full, "[Peer]", change, 1))
		same(t, key(e), want)
		if strings.Contains(e.Error(), "secretkey") {
			t.Fatal("a line of the file is shown")
		}
	}
	_, e := Parse("")
	same(t, key(e), Incomplete)
}
func TestNetworks(t *testing.T) {
	n, e := Networks(" 192.168.50.7/24,192.168.50.0/24\n10.0.0.5 fd00::1 ")
	same(t, e, nil)
	same(t, n, []string{"192.168.50.0/24", "10.0.0.5/32", "fd00::1/128"})
	_, e = Networks("home")
	same(t, e, Fail{NotNetwork, "home"})
}
func TestLimit(t *testing.T) {
	ip, lan, _ := net.ParseCIDR("192.168.1.20/24")
	local := []*net.IPNet{{IP: ip, Mask: lan.Mask}}
	for network, want := range map[string]string{
		"192.168.50.0/24": "", "192.168.1.50/32": "", "192.168.1.20/32": SameNetwork,
		"192.168.1.0/24": SameNetwork, "192.168.0.0/16": SameNetwork, "0.0.0.0/0": SameNetwork,
	} {
		p := must(t, full)
		e := p.Limit([]string{network}, local)
		if key(e) != want {
			t.Fatalf("%s: %v", network, e)
		}
		if e == nil {
			same(t, p.Routes, []string{network})
			same(t, len(p.DNS), 0)
		}
	}
	p := must(t, full)
	same(t, p.Limit(nil, local), nil)
	same(t, len(p.Routes), 2)
	p = must(t, strings.Replace(full, "0.0.0.0/0, ::/0", "10.8.0.0/24", 1))
	same(t, key(p.Limit([]string{"192.168.50.0/24"}, local)), OutOfReach)
}
