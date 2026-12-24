# -*- coding: utf-8 -*-
"""
soundcapture.py - The sound of what is playing, on webOS 4.

These TVs list no capture device to ALSA, but their audio driver has one of its
own, /dev/lg/acap0, which LG's media player uses. This follows the calls LG's
library makes (KADP_AUDIO_OpenCapture and the rest in libkadaptor): a capture is
opened, told its format, connected to the decoder that is playing, and read.
It is a copy: playback goes on, and is read the same when the TV is muted.

Writes 16-bit stereo to stdout, silence included, and to stderr "rate <Hz>"
once the decoder's rate is known. The decoder gives a sound well before it is
heard, and the start of a stream in one burst, so each piece is held here and
written EARLY_S before it is heard. Ends when stdout closes. Run by
audiolevels.js. Read on an OLED65B8SLC, webOS 4.4.3. For Python 2.7 and 3.
"""
import array
import collections
import errno
import fcntl
import os
import re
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
FIRST_S = 0.3      # the same before its first sound: one connected to before it plays stays empty,
START_S = 0.06     # so it is tried often while a stream is starting, and most of all as
BURST_S = 0.02     # its first second is read at once, within FILLING_S of its decoder being ready
FILLING_S = 0.5
STARTING_S = 4.0
LOOK_S = 0.25      # between looks at the kernel log
TIE_S = 300.0      # between ties of the log's clock to ours
MEASURE_S = 0.5    # of play time, over which the rate and channels are measured
FIRST_MEASURE_S = 0.1
CHANNELS = [2, 6, 8]
PIECE = 1152       # samples, as MP3 and most broadcasts come
TICKS = 90000.0    # a second of the play time each piece carries
LONGEST_WAIT_S = 5.0
# When a sound is heard, measured on a B8 with a microphone against five stations:
STARTED_S = 0.7    # after the TV says it has reached it, for LG's player
TUNER_S = 0.21     # after it is read here, for a tuner
UNTOLD_S = 2.3     # the same for LG's player, where the log no longer says when it started
EARLY_S = 0.2      # EARLY_MS in audiolevels.js
KMSG = '/dev/kmsg'
CLOCK = '/proc/lg/sdec/clock/stc0'
READY = b'_AUDIO_DecodedInfoCb'
MUTE = re.compile(br'SetDecoderInputMute.*bOnOff = (\d)')
LONGEST_MUTE_S = 5.0
STARTED = re.compile(br'RenPresentStartCb.*pts\((\d+) ms\)')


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


class Starts(object):
    """
    When the TV began to play a stream, and where in it. The audio driver writes
    both to the kernel log for what LG's media player plays, and nothing for a
    tuner's or an input's sound. The log's clock is tied to ours by a line of our own.
    """
    def __init__(self, now):
        self.now, self.fd = now, -1
        self.muted = None
        self.began, self.ready, self.offset, self.mark, self.marked = None, None, None, None, 0
        try:
            self.fd = os.open(KMSG, os.O_RDWR | os.O_NONBLOCK)
        except (IOError, OSError):
            pass

    def tie(self):
        """Ties the clocks afresh, for each stream: they drift apart over days."""
        self.marked += 1
        self.mark = ('glasshouse sound clock %d.%d' % (os.getpid(), self.marked)).encode()
        try:
            self.at = self.now()
            os.write(self.fd, self.mark + b'\n')
        except (IOError, OSError):
            self.mark = None

    def look(self):
        """Reads the log on from where it was left. began: the log's time at which a play time of 0 was heard."""
        while self.fd >= 0:
            try:
                line = os.read(self.fd, 8192)
            except (IOError, OSError) as e:
                if e.errno == errno.EPIPE:  # lines were overwritten before they were read
                    continue
                return
            if not line:
                return
            head, _, said = line.partition(b';')
            try:
                logged = int(head.split(b',')[2]) / 1e6
            except (IndexError, ValueError):
                continue
            if self.mark and self.mark in said:
                self.offset, self.mark = self.at - logged, None
            if READY in said:
                self.ready = logged
            mute = MUTE.search(said)
            if mute:
                self.muted = logged if mute.group(1) != b'0' else None
            found = STARTED.search(said)
            if found:
                self.began = logged - int(found.group(1)) / 1000.0

    def starting(self, t):
        """Whether a decoder was made ready just now."""
        return self.ready is not None and self.offset is not None and t - self.ready - self.offset < STARTING_S

    def pause(self, t):
        """How long to wait before the next try, while a stream is starting."""
        return BURST_S if t - self.ready - self.offset < FILLING_S else START_S

    def silent(self, t):
        """Whether the TV holds a tuner's sound back, as it does for the first second of a channel."""
        return self.muted is not None and self.offset is not None and 0 <= t - self.muted - self.offset < LONGEST_MUTE_S

    def due(self, played, t):
        """
        When a sound with this play time, read at t, is heard. None before its
        stream has started, and False where the log says nothing that fits it.
        """
        if self.began is not None and self.offset is not None:
            at = self.began + self.offset + played
            if 0 <= at - t + 0.1 <= LONGEST_WAIT_S:
                return at + STARTED_S
        return None if played < LONGEST_WAIT_S and self.fd >= 0 else False


def on_air(played):
    """Whether this is the broadcast's own time now: a tuner's sound."""
    try:
        with open(CLOCK) as f:
            ticks = int(f.read().strip(), 16)
    except (IOError, OSError, ValueError):
        return True
    return abs((int(played * TICKS) - ticks + (1 << 31)) % (1 << 32) - (1 << 31)) < TICKS


class Capture(object):
    def __init__(self, decoder):
        self.decoder = decoder
        self.linked = False
        self.channels = 2
        self.known = False  # whether that is measured yet
        self.played = 0.0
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
        """How many bytes were read, and those. played is then their play time, in seconds."""
        info = block(0x1c)
        call(self.fd, GET_INFO, info)
        ready = struct.unpack_from('<I', info, 12)[0]
        if not ready:
            return 0, b''
        ask = block(0x40, (0x30, min(ready, BUFFER)))
        struct.pack_into('<Q', ask, 0x28, self.into.buffer_info()[0])
        call(self.fd, GET_DATA, ask)
        got = min(struct.unpack_from('<I', ask, 0)[0], BUFFER)
        self.played = struct.unpack_from('<I', ask, 0x10)[0] / TICKS
        return got, text(self.into[:got])

    def split(self, raw):
        """A piece of the usual size, and what is left."""
        size = PIECE * 4 * self.channels
        return (raw[:size], raw[size:]) if len(raw) > 2 * size else (raw, b'')

    def front(self, raw):
        """The front left and right of a piece, as 16-bit samples."""
        frame = 4 * self.channels
        raw = raw[:len(raw) - len(raw) % frame]
        out = bytearray(len(raw) // frame * 4)
        for to, at in enumerate((2, 3, 6, 7)):
            out[to::4] = raw[at::frame]
        return bytes(out)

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
    starts, tied_at, look_at = Starts(now), None, 0
    held = collections.deque()  # (play time, when read, the piece, its capture)
    misses = empty = 0
    tried_at, stamp = 0, None
    turn, scan_at, heard_at, since, count, told, quiet_at, air = 0, 0, 0, None, 0, 0, now(), None
    try:
        while True:
            cap, t = state['capture'], now()
            if t >= look_at:
                if tied_at is None or t - tied_at > TIE_S and cap is None:
                    starts.tie()
                    tied_at = t
                starts.look()
                look_at = t + (LOOK_S if cap is not None and since is not None and starts.muted is None else BURST_S)
            if cap is None and (t >= scan_at or starts.starting(t) and t >= tried_at + starts.pause(t)):
                tried_at = t
                for _ in DECODERS:
                    turn = (turn + 1) % len(DECODERS)
                    try:
                        cap = state['capture'] = Capture(DECODERS[turn])
                    except (IOError, OSError) as e:
                        if not os.path.exists(DEVICE):
                            raise e
                        continue
                    misses = 0
                    heard_at, since, count, air = t, None, 0, None
                    break
                if cap is None:
                    misses += 1
                scan_at = t + (SCAN_S if misses < 5 else SLOW_SCAN_S)
            if cap is not None:
                got = 0
                try:
                    got, raw = cap.read()
                except (IOError, OSError):
                    heard_at = 0
                if got:
                    heard_at, empty = t, 0
                    if since is None or not 0 <= cap.played - since < 5:
                        since, count = cap.played, 0
                    elif cap.played != stamp and cap.played - since >= (MEASURE_S if cap.known else FIRST_MEASURE_S):
                        # Two pieces can carry one play time: measured as it changes, to what came before.
                        cap.known = True
                        cap.channels, rate = measured(count / (cap.played - since))
                        if rate != told:
                            told = rate
                            sys.stderr.write('rate %d\n' % rate)
                            sys.stderr.flush()
                        since, count = cap.played, 0
                    stamp = cap.played
                    count += got
                    held.append((cap.played, t, raw, cap))
                elif t - heard_at > (IDLE_S if since is not None else starts.pause(t) if starts.starting(t) else
                                     FIRST_S if empty < 10 else IDLE_S):
                    cap.close()
                    state['capture'] = cap = None
                    empty += since is None
                    if since is None:
                        scan_at = t
                    # LG's player reads the start of a stream well before it plays it, and then stops for a while.
                    if held and starts.due(held[-1][0], held[-1][1]) is not None:
                        held.clear()
            wrote = False
            while held:
                played, read_at, raw, by = held[0]
                due = starts.due(played, read_at)
                if due is None and t - read_at < LONGEST_WAIT_S or not by.known and t - read_at < MEASURE_S:
                    break
                if not due:
                    if air is None:
                        air = on_air(played)
                    due = read_at + (TUNER_S if air else UNTOLD_S)
                if t < due - EARLY_S:
                    break
                held.popleft()
                # The start of a stream comes 0.2 s at a time: each part of that is written at its own time,
                # as audiolevels.js takes the last of what it is given to be new.
                raw, rest = by.split(raw)
                if rest:
                    held.appendleft((played + float(PIECE) / (told or 48000), read_at, rest, by))
                raw = by.front(raw)
                out.write(b'\0' * len(raw) if air and starts.silent(t) else raw)
                wrote, quiet_at = True, t + len(raw) / (4.0 * (told or 48000))
            if not wrote and t - quiet_at >= 0.1:
                # Silence keeps time while nothing plays.
                out.write(b'\0' * (4 * int((told or 48000) * (t - quiet_at))))
                quiet_at = t
            time.sleep(0.01)
    except (IOError, OSError, Unknown) as e:
        if state['capture']:
            state['capture'].close()
        sys.stderr.write('%s\n' % e)
        return 1


if __name__ == '__main__':
    sys.exit(main())
