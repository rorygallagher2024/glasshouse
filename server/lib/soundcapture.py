# -*- coding: utf-8 -*-
"""
soundcapture.py - The sound of what is playing, on webOS 4.

These TVs list no capture device to ALSA, but their audio driver has one of its
own, /dev/lg/acap0, which LG's media player uses. This follows the calls LG's
library makes (KADP_AUDIO_OpenCapture and the rest in libkadaptor): a capture is
opened, told its format, connected to the decoder that is playing, and read.
It is a copy: playback goes on, and is read the same when the TV is muted.

Writes 16-bit stereo to stdout, silence included, and "rate <Hz>" to stderr
once the decoder's rate is known. Ends when stdout closes. Run by
audiolevels.js. Read on an OLED65B8SLC, webOS 4.4.3. For Python 2.7 and 3.
"""
import array
import fcntl
import os
import signal
import struct
import sys
import time

DEVICE = '/dev/lg/acap0'
GET_ID, CONNECT, DISCONNECT = 0x80044302, 0x40044303, 0x40044304
START, STOP, FLUSH, SET_PARAM = 0x4305, 0x4306, 0x4307, 0x40344308
GET_INFO, GET_DATA, CLOSE = 0x801c4309, 0xc040430a, 0x430b
# The media decoders, as the driver numbers them; only those in use can be connected to.
DECODERS = [0x10000, 0x10001]
RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]
BUFFER = 0x12000
IDLE_S = 1.0       # without sound, before another decoder is looked for
SCAN_S = 1.0       # between looks, and once nothing has been found for a while:
SLOW_SCAN_S = 4.0  # each refusal is a line in the TV's kernel log
MEASURE_S = 1.5    # over which the rate and channels are measured
CHANNELS = [2, 6, 8]


def call(fd, number, data=None):
    # Python 2 takes the number as a signed int.
    if number > 0x7fffffff:
        number -= 0x100000000
    if data is None:
        return fcntl.ioctl(fd, number)
    return fcntl.ioctl(fd, number, data, True)


# An array's bytes at once: bytearray() takes them one by one on Python 2, ten times slower.
text = getattr(array.array, 'tobytes', None) or array.array.tostring


def measured(bytes_per_s):
    """(channels, rate) that this many bytes a second are: the driver does not say."""
    found = [(abs(bytes_per_s / (4.0 * c * r) - 1), c, r) for c in CHANNELS for r in RATES if c == 2 or r >= 32000]
    return min(found)[1:]


def block(size, *fields):
    b = bytearray(size)
    for at, value in fields:
        struct.pack_into('<I', b, at, value)
    return array.array('B', bytes(b))


class Unknown(Exception):
    """The driver does not take the calls this file knows."""


class Capture(object):
    def __init__(self, decoder):
        self.decoder = decoder
        self.linked = False
        self.channels = 2
        self.fd = os.open(DEVICE, os.O_RDWR | 0x80000)
        try:
            self.prepare()
            call(self.fd, CONNECT, block(4, (0, decoder)))
            self.linked = True
            call(self.fd, START)
        except (IOError, OSError, Unknown):
            self.close()
            raise
        self.into = array.array('B', b'\0' * BUFFER)

    def prepare(self):
        try:
            call(self.fd, GET_ID, block(4))
            # Two channels in 32-bit samples, as PCM: what LG's player asks for. Surround comes in 8 all the same.
            call(self.fd, SET_PARAM, block(0x34, (0x1c, 2), (0x20, 32), (0x2c, 4), (0x30, 1)))
        except (IOError, OSError) as e:
            raise Unknown('the audio driver refused: %s' % e)

    def read(self):
        """How many bytes were read, and their front left and right as 16-bit samples."""
        info = block(0x1c)
        call(self.fd, GET_INFO, info)
        ready = struct.unpack_from('<I', info, 12)[0]
        if not ready:
            return 0, b''
        ask = block(0x40, (0x30, min(ready, BUFFER)))
        struct.pack_into('<Q', ask, 0x28, self.into.buffer_info()[0])
        call(self.fd, GET_DATA, ask)
        got = min(struct.unpack_from('<I', ask, 0)[0], BUFFER)
        frame = 4 * self.channels
        raw = text(self.into[:got - got % frame])
        out = bytearray(len(raw) // frame * 4)
        for to, at in enumerate((2, 3, 6, 7)):
            out[to::4] = raw[at::frame]
        return got, bytes(out)

    def close(self):
        if self.fd < 0:
            return
        steps = [(STOP, None), (DISCONNECT, block(4, (0, self.decoder)))] if self.linked else []
        for number, data in steps + [(FLUSH, None)] * self.linked + [(CLOSE, None)]:
            try:
                call(self.fd, number, data)
            except (IOError, OSError):
                pass
        os.close(self.fd)
        self.fd = -1


def main():
    out = os.fdopen(1, 'wb', 0)
    now = getattr(time, 'monotonic', time.time)
    state = {'capture': None}

    def end(*_):
        if state['capture']:
            state['capture'].close()
        os._exit(0)
    signal.signal(signal.SIGTERM, end)
    signal.signal(signal.SIGINT, end)
    misses = 0
    turn, scan_at, heard_at, since, count, told, quiet_at = 0, 0, 0, None, 0, 0, now()
    try:
        while True:
            cap, t, data = state['capture'], now(), b''
            if cap is None and t >= scan_at:
                for _ in DECODERS:
                    turn = (turn + 1) % len(DECODERS)
                    try:
                        cap = state['capture'] = Capture(DECODERS[turn])
                    except (IOError, OSError) as e:
                        if not os.path.exists(DEVICE):
                            raise e
                        continue
                    misses = 0
                    heard_at, since, count = t, None, 0
                    break
                if cap is None:
                    misses += 1
                scan_at = t + (SCAN_S if misses < 5 else SLOW_SCAN_S)
            if cap is not None:
                try:
                    got, data = cap.read()
                except (IOError, OSError):
                    heard_at = 0
                if data:
                    heard_at = quiet_at = t
                    # What waited in the buffer comes first, and is not counted.
                    if since is None:
                        since = t
                    else:
                        count += got
                    if count and t - since >= MEASURE_S:
                        cap.channels, rate = measured(count / (t - since))
                        if rate != told:
                            told = rate
                            sys.stderr.write('rate %d\n' % rate)
                            sys.stderr.flush()
                        since, count = t, 0
                elif t - heard_at > IDLE_S:
                    cap.close()
                    state['capture'] = None
            if not data and t - quiet_at >= 0.1:
                # Silence keeps time while nothing plays.
                data, quiet_at = b'\0' * (4 * int((told or 48000) * (t - quiet_at))), t
            if data:
                out.write(data)
            else:
                time.sleep(0.03)
    except (IOError, OSError, Unknown) as e:
        if state['capture']:
            state['capture'].close()
        sys.stderr.write('%s\n' % e)
        return 1


if __name__ == '__main__':
    sys.exit(main())
