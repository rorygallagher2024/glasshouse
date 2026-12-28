package main

import (
	"encoding/binary"
	"net/netip"
	"testing"
)

// packet is a TCP or UDP packet with right checksums.
func packet(from, to string, proto byte, flags byte, data string) []byte {
	a, b := netip.MustParseAddr(from), netip.MustParseAddr(to)
	size := map[byte]int{6: 20, 17: 8}[proto]
	l4 := append(make([]byte, size), data...)
	binary.BigEndian.PutUint16(l4, 1000)
	binary.BigEndian.PutUint16(l4[2:], 443)
	if proto == 6 {
		binary.BigEndian.PutUint32(l4[4:], 70)
		binary.BigEndian.PutUint32(l4[8:], 90)
		l4[12], l4[13] = 5<<4, flags
	} else {
		binary.BigEndian.PutUint16(l4[4:], uint16(len(l4)))
	}
	var head []byte
	if a.Is4() {
		head = make([]byte, 20)
		head[0], head[8], head[9] = 0x45, 64, proto
		binary.BigEndian.PutUint16(head[2:], uint16(20+len(l4)))
	} else {
		head = make([]byte, 40)
		head[0], head[6], head[7] = 0x60, proto, 64
		binary.BigEndian.PutUint16(head[4:], uint16(len(l4)))
	}
	p := append(head, l4...)
	s, e := at(p, false)
	copy(p[s:e], a.AsSlice())
	s, e = at(p, true)
	copy(p[s:e], b.AsSlice())
	if a.Is4() {
		binary.BigEndian.PutUint16(p[10:], ^uint16(sum(p[:20], 0)))
	}
	i := len(head) + map[byte]int{6: 16, 17: 6}[proto]
	binary.BigEndian.PutUint16(p[i:], ^uint16(l4sum(p)))
	return p
}
func l4sum(p []byte) uint32 {
	proto, start := upper(p)
	s, _ := at(p, false)
	_, e := at(p, true)
	return sum(p[start:], sum(p[s:e], uint32(proto)+uint32(len(p)-start)))
}
func right(t *testing.T, p []byte) {
	t.Helper()
	if p[0]>>4 == 4 && sum(p[:20], 0) != 0xffff {
		t.Fatal("IP checksum")
	}
	if l4sum(p) != 0xffff {
		t.Fatal("checksum")
	}
}
func TestTranslate(t *testing.T) {
	for _, c := range [][3]string{{"10.2.0.2", "1.1.1.1", "198.18.71.3"}, {"fd00::2", "2606::1", "fd67:6c61:7373::3"}} {
		for _, proto := range []byte{6, 17} {
			for _, data := range []string{"", "odd", "even"} {
				p := packet(c[0], c[1], proto, 16, data)
				right(t, p)
				translate(p, false, netip.MustParseAddr(c[2]))
				right(t, p)
				if a, _ := address(p, false); a.String() != c[2] {
					t.Fatal(a)
				}
				translate(p, true, netip.MustParseAddr(c[0]))
				right(t, p)
			}
		}
	}
}
func TestReset(t *testing.T) {
	for _, c := range [][2]string{{"192.168.1.9", "1.1.1.1"}, {"fd00::2", "2606::1"}} {
		r := reset(packet(c[0], c[1], 6, 16, "hello"))[headroom:]
		right(t, r)
		_, i := upper(r)
		to, _ := address(r, true)
		if to.String() != c[0] || r[i+13] != 4 || binary.BigEndian.Uint32(r[i+4:]) != 90 || binary.BigEndian.Uint16(r[i:]) != 443 {
			t.Fatal(r)
		}
		r = reset(packet(c[0], c[1], 6, 2, ""))[headroom:]
		right(t, r)
		if r[i+13] != 20 || binary.BigEndian.Uint32(r[i+8:]) != 71 {
			t.Fatal("SYN ", r)
		}
		if reset(packet(c[0], c[1], 6, 4, "")) != nil || reset(packet(c[0], c[1], 17, 0, "x")) != nil {
			t.Fatal("answered a reset or UDP")
		}
	}
}
