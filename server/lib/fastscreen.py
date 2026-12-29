"""The refresh divider of LG's graphics driver, in the running kernel (lib/fastscreen.js).

  fastscreen.py        prints the number, where all of it is as expected
  fastscreen.py 1|2    changes it, in memory only, and prints it

FBDEV_SyncWithVsync counts the refreshes and lets a frame through where the
count divides by the number. Where the two are kept differs with each kernel, so
they are read out of that function's own instructions. Anything else than what is
known there, and nothing is written.

Python 3 on a 64-bit kernel.
"""
import mmap
import os
import struct
import sys
import time

NAME = 'FBDEV_SyncWithVsync'
WORDS = 32
# Linux 6.12 drops /dev/mem; LG's /dev/lg/sys0 maps physical memory instead.
DEVICES = ('/dev/mem', '/dev/lg/sys0')
# Linux 5.4 starts Kernel code one page before _stext; Linux 6.12 starts it at _stext.
TEXT_GAPS = (4096, 0)


def signed(value, bits):
    return value - (1 << bits) if value >> (bits - 1) else value


def places(words, start):
    """(count, number): what the function divides, and by what, or None."""
    page, loaded = {}, {}
    for i, w in enumerate(words):
        rd, rn, rm = w & 31, w >> 5 & 31, w >> 16 & 31
        if w & 0x9f000000 == 0x90000000:  # adrp
            page[rd] = ((start + 4 * i) & ~0xfff) + (signed((w >> 5 & 0x7ffff) << 2 | w >> 29 & 3, 21) << 12)
        elif w & 0xffc00000 == 0x91000000:  # add xd, xn, #n
            page.pop(rd, None) if rn not in page else page.__setitem__(rd, page[rn] + (w >> 10 & 0xfff))
        elif w & 0xffc00000 == 0xb9400000:  # ldr wt, [xn, #n]
            loaded.pop(rd, None)
            if rn in page:
                loaded[rd] = page[rn] + ((w >> 10 & 0xfff) << 2)
        elif w & 0xffe0fc00 == 0x1ac00800:  # udiv wd, wn, wm
            after = words[i + 1:i + 3]
            # The remainder, and away where it is not 0.
            if len(after) == 2 and after[0] & 0xffe08000 == 0x1b008000 and after[1] & 0xff000000 == 0x35000000 \
                    and rn in loaded and rm in loaded and loaded[rn] != loaded[rm]:
                return loaded[rn], loaded[rm]
            return None
        elif w & 0xfc000000 in (0x94000000, 0x14000000):  # bl, b
            return None
    return None


def open_memory(want, devices=DEVICES):
    flags = os.O_RDWR if want else os.O_RDONLY
    for path in devices:
        try:
            return os.open(path, flags)
        except OSError:
            pass
    return None


def main(want, kallsyms='/proc/kallsyms', iomem='/proc/iomem', devices=DEVICES, sleep=time.sleep):
    names = {}
    with open(kallsyms) as f:
        for line in f:
            part = line.split()
            if len(part) == 3 and part[2] in (NAME, '_stext'):
                names.setdefault(part[2], []).append(int(part[0], 16))
    if sorted(names) != sorted([NAME, '_stext']) or len(names[NAME]) != 1 or not names[NAME][0]:
        return 'not this driver'
    ram = {}
    with open(iomem) as f:
        for line in f:
            span, what = line.strip().split(' : ', 1)
            ram.setdefault(what, [int(a, 16) for a in span.split('-')])
    if 'Kernel code' not in ram or 'Kernel data' not in ram:
        return 'no kernel in the memory map'
    fd = open_memory(want, devices)
    if fd is None:
        return 'no memory device'

    def page(place, prot):
        return mmap.mmap(fd, 4096, mmap.MAP_SHARED, prot, offset=place & ~4095), place & 4095

    def read(m, at):
        return struct.unpack('<I', m[at:at + 4])[0]

    cm = nm = None
    try:
        count = number = None
        in_code = out_of_data = False
        for gap in TEXT_GAPS:
            offset = names['_stext'][0] - gap - ram['Kernel code'][0]
            begin, end = names[NAME][0] - offset, names[NAME][0] - offset + 4 * WORDS
            if not ram['Kernel code'][0] <= begin < end <= ram['Kernel code'][1]:
                continue
            in_code = True
            words = []
            for place in range(begin, end, 4):
                m, at = page(place, mmap.PROT_READ)
                try:
                    words.append(read(m, at))
                finally:
                    m.close()
            found = places(words, names[NAME][0])
            if not found:
                continue
            cand_count, cand_number = [a - offset for a in found]
            if all(not (p & 3) and ram['Kernel data'][0] <= p <= ram['Kernel data'][1] - 4
                   for p in (cand_count, cand_number)):
                count, number = cand_count, cand_number
                break
            out_of_data = True
        if count is None:
            if out_of_data:
                return 'not in the kernel\'s data'
            if in_code:
                return 'another driver'
            return 'the driver is not where it should be'
        cm, cat = page(count, mmap.PROT_READ)
        nm, nat = page(number, mmap.PROT_READ | (mmap.PROT_WRITE if want else 0))
        if read(nm, nat) not in (1, 2):
            return 'the number is neither 1 nor 2'
        if want and read(nm, nat) != want:
            first = read(cm, cat)
            sleep(1)
            # Covers 48-165 Hz panels (including 144 Hz C4 / 165 Hz G5).
            if not 45 <= (read(cm, cat) - first) & 0xffffffff <= 175:
                return 'the refreshes are not counted there'
            # One write of all four bytes.
            memoryview(nm).cast('I')[nat // 4] = want
        print('number %d' % read(nm, nat))
        return None
    finally:
        if cm is not None:
            cm.close()
        if nm is not None:
            nm.close()
        os.close(fd)


if __name__ == '__main__':
    sys.exit(main(int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1] in ('1', '2') else 0))
