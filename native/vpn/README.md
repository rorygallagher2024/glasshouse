# vpn: the tunnels of VPN for apps

`vpn run` is one process that holds a WireGuard or AmneziaWG tunnel for every
profile in use. `server/lib/appvpn.js` starts it with `vpn start`, which returns
once it answers, and tells it over `/var/run/tvweb-vpn/control`, one JSON object
a line, which profiles to keep ready and which to use. It ends a minute after it
has nothing to do, and when `tvwebctl stop` asks it to.

The profiles are in `/var/lib/tvweb/vpn`, readable by root only: `ID.conf` as it
was added, `ID.name`, and `ID.networks` where the owner limited it to some.

| Request | What it does |
| :-- | :-- |
| `{"do":"status"}` | Each profile with its state, as every request answers |
| `{"do":"apps","ready":[],"use":[],"front":"","rest":""}` | The profiles to keep ready, those still in use, the front app's and that of all other apps |
| `{"do":"wait","id":"","wait":2000}` | Answers once the profile's server has, or after so many ms |
| `{"do":"add","name":"","conf":"","value":""}` | Adds a profile, limited to the networks in `value` |
| `{"do":"networks"\|"rename","id":"","value":""}` | Changes one |
| `{"do":"delete","id":""}` | Removes one |

What it changes on the TV, all of it undone when it ends, and by the next one
where it was killed:

- `tvwebvpn0` and on: a TUN device per profile. One that is only ready sends nothing.
- Routes, marked as its own. For all traffic, two halves beside the TV's default route.
- The iptables chain `TVWEB_VPN`.
- A `resolv.conf` bind-mounted over the TV's, naming a forwarder at `127.0.54.1`
  and then the TV's own servers, while a profile for all traffic has DNS servers.

webOS has no kernel WireGuard and no policy routing, and runs web apps in one
network process, so the engine runs in user space and only one profile for all
traffic can be in use.

## Building

Needs Go 1.21 or later, which fetches the version it names:

```
python3 native/vpn/build.py
```

It writes `dist/vpn` (32-bit ARM) and `dist/vpn64`, which the first goes on as
on a 64-bit kernel, where encryption is much faster. `server/deploy.sh` and
`scripts/build-ipk.py` put them in `bin/`. The same source gives the same bytes.

The engine is [amneziawg-go](https://github.com/amnezia-vpn/amneziawg-go), at
the version and checksum in `go.mod` and `go.sum`. The build changes one constant
in a copy of it, `LIMIT` in `build.py`, so that it holds a limited number of
packets in memory. To update it, change the version in `go.mod`, run
`go mod tidy` and then the tests.

## Testing

`python3 native/vpn/build.py --test` checks reading profiles, anywhere.
`native/vpn/test.sh` runs the program against real servers in a container with
networks of its own (needs Docker): each profile's traffic taking its own way,
connections kept and reset, DNS, a killed controller and its speed.
