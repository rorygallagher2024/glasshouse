"""soundcapture.py against a stand-in for webOS 4's audio driver."""
import errno
import importlib.util
import pathlib
import struct
import unittest
from unittest.mock import mock_open, patch

SPEC = importlib.util.spec_from_file_location(
    "soundcapture", pathlib.Path(__file__).parents[1] / "server/lib/soundcapture.py")
reader = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(reader)


class Driver:
    """Answers the calls as the B8's does, with `playing` the decoder in use."""

    def __init__(self, playing=0x10001, refuse=None, ready=0):
        self.playing, self.refuse, self.ready = playing, refuse, ready
        self.calls = []

    def ioctl(self, _fd, number, data=None, _change=True):
        number &= 0xffffffff
        self.calls.append(number)
        if number == self.refuse:
            raise OSError(errno.ENOTTY, "not a call it knows")
        if number == reader.CONNECT and struct.unpack_from("<I", data)[0] != self.playing:
            raise OSError(errno.EIO, "nothing there")
        if number == reader.GET_INFO:
            struct.pack_into("<I", data, 12, self.ready)
        if number == reader.GET_DATA:
            struct.pack_into("<Q", data, 0, struct.unpack_from("<I", data, 0x30)[0])


class SoundCaptureTests(unittest.TestCase):
    def capture(self, driver, decoder=0x10001):
        with patch.object(reader.os, "open", return_value=9), patch.object(reader.fcntl, "ioctl", driver.ioctl):
            return reader.Capture(decoder)

    def closing(self, driver, decoder, error):
        with patch.object(reader.os, "open", return_value=9), patch.object(reader.os, "close") as close, \
             patch.object(reader.fcntl, "ioctl", driver.ioctl):
            with self.assertRaises(error):
                reader.Capture(decoder)
            close.assert_called_once_with(9)

    def test_rate_and_channels_from_the_bytes_a_second(self):
        for channels, rate in ((2, 44100), (2, 48000), (2, 32000), (6, 48000), (8, 48000), (8, 44100)):
            for off in (0.99, 1.0, 1.01):
                self.assertEqual(reader.measured(4 * channels * rate * off), (channels, rate))

    def test_a_capture_is_connected_then_started(self):
        driver = Driver()
        self.capture(driver)
        self.assertEqual(driver.calls, [reader.GET_ID, reader.SET_PARAM, reader.CONNECT, reader.START])

    def test_a_decoder_not_in_use_is_closed_and_never_disconnected(self):
        driver = Driver(playing=0x10000)
        self.closing(driver, 0x10001, OSError)
        self.assertEqual(driver.calls[-1], reader.CLOSE)
        self.assertNotIn(reader.DISCONNECT, driver.calls)

    def test_a_driver_with_other_calls_is_told_apart(self):
        self.closing(Driver(refuse=reader.SET_PARAM), 0x10001, reader.Unknown)

    def test_front_left_and_right_as_16_bit_from_stereo_and_surround(self):
        for channels in (2, 8):
            frames = [[(n * 100 + c) << 16 | 0x1234 for c in range(channels)] for n in range(4)]
            raw = b"".join(struct.pack("<%dI" % channels, *f) for f in frames)
            driver = Driver(ready=len(raw))
            cap = self.capture(driver)
            cap.channels = channels
            cap.into[:len(raw)] = reader.array.array("B", raw)
            with patch.object(reader.fcntl, "ioctl", driver.ioctl):
                got, piece = cap.read()
            self.assertEqual(got, len(raw))
            self.assertEqual(struct.unpack("<8h", cap.front(piece)), (0, 1, 100, 101, 200, 201, 300, 301))

    def starts(self, lines, clock=1000.0):
        """The kernel log as given, then the reader's own line, each read once; `clock` is our time as that is written."""
        wrote = []

        def read(_fd, _size):
            if lines:
                return lines.pop(0)
            if wrote:
                return b"4,9,%d,-;" % 500000000 + wrote.pop(0)
            raise OSError(errno.EAGAIN, "no more")
        with patch.object(reader.os, "open", return_value=9), patch.object(reader.os, "read", read), \
             patch.object(reader.os, "write", lambda _fd, line: wrote.append(line)):
            starts = reader.Starts(lambda: clock)
            starts.tie()
            starts.look()
        return starts

    STARTED = b"6,7,%d,-;audio INF _AUDIO_RenPresentStartCb: 348 ] Ren Info(40000) : pts(26 ms)\n"

    def test_a_piece_is_heard_by_its_own_play_time(self):
        # Play time 0 at 498 s of the log, which is 998 s of ours.
        starts = self.starts([self.STARTED % 498026000])
        # Read in the burst at the start, and later on well ahead: each when the TV reaches it.
        self.assertAlmostEqual(starts.due(0.1, 998.05), 998.1 + reader.STARTED_S)
        self.assertAlmostEqual(starts.due(1.3, 998.4), 999.3 + reader.STARTED_S)
        self.assertAlmostEqual(starts.due(7.0, 1003.4), 1005.0 + reader.STARTED_S)

    def test_a_stream_not_started_yet_waits_and_an_earlier_start_is_not_its_own(self):
        starts = self.starts([self.STARTED % 400026000])
        self.assertIsNone(starts.due(0.5, 1003.0))
        # A tuner's sound carries the broadcaster's play times, and the log says nothing of it.
        self.assertIs(starts.due(11258.6, 1003.0), False)

    def test_a_decoder_made_ready_just_now_is_a_stream_starting(self):
        # At 498 s of the log, 998 s of ours.
        starts = self.starts([b"6,7,498000000,-;audio INF _AUDIO_DecodedInfoCb : 474 ] Dec Info(10001) : Type(5)\n"])
        self.assertTrue(starts.starting(1000.0))
        self.assertFalse(starts.starting(1003.0))
        self.assertFalse(self.starts([]).starting(1000.0))

    def test_a_tuners_sound_is_silent_until_the_tv_lets_it_out(self):
        muted = b"6,7,%d,-;hal-audio DEB HAL_AUDIO_SetDecoderInputMute :: Started!!!(adec = 1, bOnOff = %d)\n"
        # Held back at 498 s of the log, 998 s of ours.
        starts = self.starts([muted % (498000000, 1)])
        self.assertTrue(starts.silent(999.0))
        self.assertFalse(starts.silent(998.0 + reader.LONGEST_MUTE_S))
        self.assertFalse(self.starts([muted % (498000000, 1), muted % (499000000, 0)]).silent(999.5))
        self.assertFalse(self.starts([]).silent(999.0))

    def test_without_the_log_nothing_waits_for_it(self):
        with patch.object(reader.os, "open", side_effect=OSError(errno.ENOENT, "none")):
            starts = reader.Starts(lambda: 1000.0)
        starts.tie()
        starts.look()
        self.assertIs(starts.due(0.5, 1003.0), False)

    def test_a_tuners_sound_is_told_by_the_broadcast_clock(self):
        for clock, played, air in (("0x03c6563b0", 11258.65, True), ("0x03c6563b0", 300.0, False),
                                   ("0x100000000", (2 ** 32 - 900) / 90000.0, True)):
            with patch.object(reader, "open", mock_open(read_data=clock + "\n"), create=True):
                self.assertIs(reader.on_air(played), air)

    def test_a_long_piece_is_given_on_in_usual_ones(self):
        cap = reader.Capture.__new__(reader.Capture)
        for channels in (2, 8):
            cap.channels = channels
            frame = 4 * channels
            raw, sizes = b"x" * (9216 * frame), []
            while raw:
                piece, raw = cap.split(raw)
                sizes.append(len(piece) // frame)
            self.assertEqual(sum(sizes), 9216)
            self.assertLessEqual(max(sizes), 2 * reader.PIECE)

    def test_closing_undoes_every_step_once(self):
        driver = Driver()
        cap = self.capture(driver)
        del driver.calls[:]
        with patch.object(reader.os, "close"), patch.object(reader.fcntl, "ioctl", driver.ioctl):
            cap.close()
            cap.close()
        self.assertEqual(driver.calls, [reader.STOP, reader.DISCONNECT, reader.FLUSH, reader.CLOSE])


if __name__ == "__main__":
    unittest.main()
