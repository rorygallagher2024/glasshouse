// Package profile reads WireGuard and AmneziaWG configuration files and limits
// them to the networks the owner chose. It touches nothing on the TV, so its
// tests run anywhere.
package profile

import (
	"encoding/base64"
	"encoding/hex"
	"math"
	"net"
	"strconv"
	"strings"
)

// Fail is an error shown to the owner. Key says which, for the dashboard to put
// in the owner's language (SAYS in server/lib/appvpn.js), and Arg what it is about.
type Fail struct{ Key, Arg string }

func (f Fail) Error() string { return strings.TrimSpace(f.Key + " " + f.Arg) }

const (
	Invalid     = "invalid"
	Incomplete  = "incomplete"
	Unsupported = "unsupported"
	NotNetwork  = "notNetwork"
	OutOfReach  = "outOfReach"
	SameNetwork = "sameNetwork"
)

// Settings is a profile split into what the engine is given (Device and Peers)
// and what the controller sets on the TV itself.
type Settings struct {
	Device                 string
	Peers                  []Peer
	Addresses, Routes, DNS []string
	MTU                    int
	AWG                    bool
}

// Peer is a VPN server. Host is left to be looked up when the tunnel starts.
type Peer struct {
	Key, Lines, Host, Port string
}

// What the engines call a setting that is passed on, by its name in the file.
var device = map[string]string{
	"listenport": "listen_port",
	"jc":         "jc", "jmin": "jmin", "jmax": "jmax", "s1": "s1", "s2": "s2", "s3": "s3", "s4": "s4",
	"h1": "h1", "h2": "h2", "h3": "h3", "h4": "h4", "i1": "i1", "i2": "i2", "i3": "i3", "i4": "i4", "i5": "i5",
	"headerprotectionkey": "header_protection_key", "contentpaddingaddition": "content_padding_addition",
	"rekeyaftertime": "rekey_after_time", "rekeytimeout": "rekey_timeout", "rejectaftertime": "reject_after_time",
	"keepalivetimeout": "keepalive_timeout", "maxhandshakeattempts": "max_handshake_attempts",
	"randomtrailers": "random_trailers", "disablecookies": "disable_cookies",
}

// hexKey turns a key as files have it into what the engines take.
func hexKey(v string) (string, bool) {
	b, e := base64.StdEncoding.DecodeString(v)
	return hex.EncodeToString(b), e == nil && len(b) == 32
}

// Wide says whether the VPN takes most of the internet, as a profile that
// follows its AllowedIPs usually does, also one that leaves out some networks.
// Only one such VPN can carry the TV's traffic at a time.
func (p Settings) Wide() bool {
	share := map[int]float64{}
	for _, r := range p.Routes {
		if _, n, e := net.ParseCIDR(r); e == nil {
			ones, bits := n.Mask.Size()
			share[bits] += math.Pow(2, -float64(ones))
		}
	}
	return share[32] >= 0.5 || share[128] >= 0.1
}

// cidr reads a network, or one address as a network of its own.
func cidr(s string) (net.IP, *net.IPNet, error) {
	s = strings.TrimSpace(s)
	if ip := net.ParseIP(s); ip != nil {
		if ip.To4() != nil {
			s += "/32"
		} else {
			s += "/128"
		}
	}
	return net.ParseCIDR(s)
}

func Parse(raw string) (Settings, error) {
	p := Settings{MTU: 1420}
	section := ""
	private := false
	var peer *Peer
	for _, ln := range strings.Split(strings.TrimPrefix(raw, "\ufeff"), "\n") {
		line := strings.TrimSpace(strings.SplitN(ln, "#", 2)[0])
		if line == "" {
			continue
		}
		if line[0] == '[' {
			section = strings.ToLower(line)
			switch section {
			case "[interface]":
			case "[peer]":
				p.Peers = append(p.Peers, Peer{})
				peer = &p.Peers[len(p.Peers)-1]
			default:
				return p, Fail{Invalid, line}
			}
			continue
		}
		kv := strings.SplitN(line, "=", 2)
		if len(kv) != 2 || section == "" {
			// Not the line itself: it may be a key on a line of its own.
			return p, Fail{Invalid, "="}
		}
		name, v := strings.TrimSpace(kv[0]), strings.TrimSpace(kv[1])
		var e error
		if section == "[interface]" {
			if strings.EqualFold(name, "PrivateKey") {
				private = true
			}
			e = p.own(name, v)
		} else {
			e = p.peer(peer, name, v)
		}
		if e != nil {
			return p, e
		}
	}
	keys := len(p.Peers) > 0
	for _, x := range p.Peers {
		keys = keys && x.Key != ""
	}
	if !private || !keys || len(p.Addresses) == 0 || len(p.Routes) == 0 {
		return p, Fail{Key: Incomplete}
	}
	return p, nil
}

// own reads a line of [Interface].
func (p *Settings) own(name, v string) error {
	k := strings.ToLower(name)
	switch k {
	case "address":
		for _, item := range strings.Split(v, ",") {
			ip, _, e := cidr(item)
			if e != nil {
				return Fail{Invalid, name}
			}
			p.Addresses = append(p.Addresses, ip.String())
		}
		return nil
	case "dns":
		// wg-quick also takes search domains here; the TV has no use for them.
		for _, item := range strings.Split(v, ",") {
			if ip := net.ParseIP(strings.TrimSpace(item)); ip != nil {
				p.DNS = append(p.DNS, ip.String())
			}
		}
		return nil
	case "mtu":
		n, e := strconv.Atoi(v)
		if e != nil || n < 576 || n > 65535 {
			return Fail{Invalid, name}
		}
		p.MTU = n
		return nil
	case "privatekey":
		key, ok := hexKey(v)
		if !ok {
			return Fail{Invalid, name}
		}
		p.Device += "private_key=" + key + "\n"
		return nil
	}
	to, known := device[k]
	if !known {
		return Fail{Unsupported, name}
	}
	switch k {
	case "headerprotectionkey":
		key, ok := hexKey(v)
		if !ok {
			return Fail{Invalid, name}
		}
		v = key
	case "randomtrailers", "disablecookies":
		v = map[string]string{"on": "1", "off": "0"}[strings.ToLower(v)]
	}
	if v == "" {
		return Fail{Invalid, name}
	}
	p.AWG = p.AWG || k != "listenport"
	p.Device += to + "=" + v + "\n"
	return nil
}

// peer reads a line of [Peer].
func (p *Settings) peer(to *Peer, name, v string) error {
	switch strings.ToLower(name) {
	case "publickey":
		key, ok := hexKey(v)
		if !ok {
			return Fail{Invalid, name}
		}
		to.Key = key
	case "presharedkey":
		key, ok := hexKey(v)
		if !ok {
			return Fail{Invalid, name}
		}
		to.Lines += "preshared_key=" + key + "\n"
	case "persistentkeepalive":
		if strings.EqualFold(v, "off") {
			v = "0"
		}
		if n, e := strconv.Atoi(v); e != nil || n < 0 || n > 65535 {
			return Fail{Invalid, name}
		}
		to.Lines += "persistent_keepalive_interval=" + v + "\n"
	case "endpoint":
		host, port, e := net.SplitHostPort(v)
		n, pe := strconv.Atoi(port)
		if e != nil || pe != nil || host == "" || n < 1 || n > 65535 {
			return Fail{Invalid, name}
		}
		to.Host, to.Port = host, port
	case "allowedips":
		for _, item := range strings.Split(v, ",") {
			_, n, e := cidr(item)
			if e != nil {
				return Fail{Invalid, name}
			}
			p.Routes = append(p.Routes, n.String())
			to.Lines += "allowed_ip=" + n.String() + "\n"
		}
	case "advancedsecurity":
	default:
		return Fail{Unsupported, name}
	}
	return nil
}

// Networks reads a list as typed, separated by commas, spaces or lines.
func Networks(text string) ([]string, error) {
	out, seen := []string{}, map[string]bool{}
	for _, item := range strings.FieldsFunc(text, func(r rune) bool { return strings.ContainsRune(", ;\t\r\n", r) }) {
		_, n, e := cidr(item)
		if e != nil {
			return nil, Fail{NotNetwork, item}
		}
		if !seen[n.String()] {
			seen[n.String()] = true
			out = append(out, n.String())
		}
	}
	return out, nil
}

// holds says whether network a covers all of network b.
func holds(a, b *net.IPNet) bool {
	an, ab := a.Mask.Size()
	bn, bb := b.Mask.Size()
	return ab == bb && an <= bn && a.Contains(b.IP)
}

// Limit sends only the given networks through the VPN. The profile's DNS
// servers are left out with them, so other apps look names up as before. local
// is each of the TV's own addresses with its network: covering one would cut
// the TV off from its router, while a single address inside it is fine.
func (p *Settings) Limit(networks []string, local []*net.IPNet) error {
	if len(networks) == 0 {
		return nil
	}
	for _, text := range networks {
		_, n, e := net.ParseCIDR(text)
		if e != nil {
			return Fail{NotNetwork, text}
		}
		reached := false
		for _, r := range p.Routes {
			if _, rn, e := net.ParseCIDR(r); e == nil && holds(rn, n) {
				reached = true
			}
		}
		if !reached {
			return Fail{OutOfReach, text}
		}
		for _, l := range local {
			if n.Contains(l.IP) || holds(n, &net.IPNet{IP: l.IP.Mask(l.Mask), Mask: l.Mask}) {
				return Fail{SameNetwork, text}
			}
		}
	}
	p.Routes, p.DNS = networks, nil
	return nil
}
