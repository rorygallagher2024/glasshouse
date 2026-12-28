package main

import (
	"encoding/binary"
	"errors"
	"net/netip"
	"os"
	"sync/atomic"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/tun"
)

// The TV has one table of routes, so when another app's VPN takes over, the
// packets of connections opened before arrive at the new tunnel. They still
// carry the address of the tunnel they were opened on. A pipe reads that, and
// hands them to the tunnel they belong to. A connection opened before any VPN
// belongs to none: it is reset, so the app opens it again at once, through the
// VPN, instead of waiting for a timeout.

// owners is which pipe has which of the TV's addresses.
var owners atomic.Pointer[map[netip.Addr]*pipe]

// pair is an address of the tunnel on the TV and at the server. They differ
// only where two profiles have the same address, as those of some providers do.
type pair struct{ here, there netip.Addr }

// pipe is a TUN device as the engine sees it.
type pipe struct {
	tun.Device
	pairs  []pair
	handed chan []byte
}

var past = time.Unix(1, 0)

func (p *pipe) Read(bufs [][]byte, sizes []int, offset int) (int, error) {
	for {
		n := 0
		for more := true; more && n < len(bufs); {
			select {
			case packet := <-p.handed:
				sizes[n] = copy(bufs[n][offset:], packet)
				n++
			default:
				more = false
			}
		}
		if n > 0 {
			return n, nil
		}
		n, e := p.Device.Read(bufs, sizes, offset)
		if errors.Is(e, os.ErrDeadlineExceeded) {
			// hand's way to end the wait.
			p.File().SetReadDeadline(time.Time{})
			continue
		}
		for i := 0; i < n; i++ {
			// The engine passes over a packet of no size.
			if sizes[i] > 0 && !p.outgoing(bufs[i][offset:offset+sizes[i]]) {
				sizes[i] = 0
			}
		}
		return n, e
	}
}

// outgoing readies a packet for this tunnel, or says that it is not for it.
func (p *pipe) outgoing(b []byte) bool {
	from, ok := address(b, false)
	if !ok {
		return false
	}
	for _, a := range p.pairs {
		if a.here == from {
			if a.here != a.there {
				translate(b, false, a.there)
			}
			return true
		}
	}
	if all := owners.Load(); all != nil && (*all)[from] != nil {
		(*all)[from].hand(b)
	} else if r := reset(b); r != nil {
		p.Device.Write([][]byte{r}, headroom)
	}
	return false
}

// hand takes a packet that came to another tunnel.
func (p *pipe) hand(b []byte) {
	b = append([]byte(nil), b...)
	if !p.outgoing(b) {
		return
	}
	select {
	case p.handed <- b:
		p.File().SetReadDeadline(past)
	default:
	}
}
func (p *pipe) Write(bufs [][]byte, offset int) (int, error) {
	for _, a := range p.pairs {
		if a.here == a.there {
			continue
		}
		for _, b := range bufs {
			if to, ok := address(b[offset:], true); ok && to == a.there {
				translate(b[offset:], true, a.here)
			}
		}
	}
	return p.Device.Write(bufs, offset)
}

// at is where a packet's source or destination address is.
func at(b []byte, to bool) (int, int) {
	switch {
	case len(b) >= 20 && b[0]>>4 == 4 && !to:
		return 12, 16
	case len(b) >= 20 && b[0]>>4 == 4:
		return 16, 20
	case len(b) >= 40 && b[0]>>4 == 6 && !to:
		return 8, 24
	case len(b) >= 40 && b[0]>>4 == 6:
		return 24, 40
	}
	return 0, 0
}
func address(b []byte, to bool) (netip.Addr, bool) {
	from, end := at(b, to)
	return netip.AddrFromSlice(b[from:end])
}

// upper is a packet's protocol and where its header starts, 0 for a fragment
// after the first, which has none.
func upper(b []byte) (byte, int) {
	if b[0]>>4 == 6 {
		return b[6], 40
	}
	if binary.BigEndian.Uint16(b[6:])&0x1fff != 0 {
		return b[9], 0
	}
	return b[9], int(b[0]&15) * 4
}

// sum adds up words for a checksum, as RFC 1071 has it.
func sum(b []byte, s uint32) uint32 {
	for ; len(b) > 1; b = b[2:] {
		s += uint32(b[0])<<8 | uint32(b[1])
	}
	if len(b) == 1 {
		s += uint32(b[0]) << 8
	}
	for s > 0xffff {
		s = s&0xffff + s>>16
	}
	return s
}

// translate puts another address in a packet and mends the checksums over it.
func translate(b []byte, to bool, with netip.Addr) {
	from, end := at(b, to)
	proto, start := upper(b)
	change := sum(with.AsSlice(), 0xffff^sum(b[from:end], 0))
	mend := func(i int) {
		if start != 0 && i+2 > len(b) {
			return
		}
		binary.BigEndian.PutUint16(b[i:], ^uint16(sum(nil, change+uint32(^binary.BigEndian.Uint16(b[i:])))))
	}
	copy(b[from:end], with.AsSlice())
	if b[0]>>4 == 4 {
		mend(10)
	}
	if start == 0 {
		return
	}
	switch proto {
	case 6:
		mend(start + 16)
	case 17:
		// 0 says there is no checksum.
		if i := start + 6; i+2 <= len(b) && b[i]|b[i+1] != 0 {
			if mend(i); b[i]|b[i+1] == 0 {
				b[i], b[i+1] = 255, 255
			}
		}
	case 58:
		mend(start + 2)
	}
}

// headroom is what a TUN device wants free before a packet given to it.
const headroom = 16

// reset is the answer that ends the connection of a TCP packet, after headroom.
func reset(b []byte) []byte {
	proto, start := upper(b)
	if proto != 6 || start == 0 || len(b) < start+20 || b[start+13]&4 != 0 {
		return nil
	}
	tcp, head := b[start:], 20
	if b[0]>>4 == 6 {
		head = 40
	}
	whole := make([]byte, headroom+head+20)
	r := whole[headroom:]
	s1, e1 := at(b, false)
	s2, e2 := at(b, true)
	copy(r[s1:e1], b[s2:e2])
	copy(r[s2:e2], b[s1:e1])
	r[0] = b[0]&0xf0 | byte(head/20*5)&15
	if head == 20 {
		binary.BigEndian.PutUint16(r[2:], 40)
		r[8], r[9] = 64, 6
		binary.BigEndian.PutUint16(r[10:], ^uint16(sum(r[:20], 0)))
	} else {
		r[0] = 0x60
		binary.BigEndian.PutUint16(r[4:], 20)
		r[6], r[7] = 6, 64
	}
	t := r[head:]
	copy(t[0:2], tcp[2:4])
	copy(t[2:4], tcp[0:2])
	t[12] = 5 << 4
	if tcp[13]&16 != 0 {
		copy(t[4:8], tcp[8:12])
		t[13] = 4
	} else {
		length := uint32(len(tcp) - int(tcp[12]>>4)*4)
		length += uint32(tcp[13]&1) + uint32(tcp[13]>>1&1)
		binary.BigEndian.PutUint32(t[8:], binary.BigEndian.Uint32(tcp[4:])+length)
		t[13] = 4 | 16
	}
	binary.BigEndian.PutUint16(t[16:], ^uint16(sum(t, sum(r[s1:e2], 6+20))))
	return whole
}
