"""fastscreen.py finds what the driver divides by from its instructions, and refuses anything else."""
import contextlib
import io
import os
import struct
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'server', 'lib'))
import fastscreen

START = 0xffffffc010100000


def adrp(rd, pages):
    return 0x90000000 | (pages & 3) << 29 | (pages >> 2 & 0x7ffff) << 5 | rd


def add(rd, rn, n):
    return 0x91000000 | n << 10 | rn << 5 | rd


def ldr(rt, rn, n):
    return 0xb9400000 | n // 4 << 10 | rn << 5 | rt


def udiv(rd, rn, rm):
    return 0x1ac00800 | rm << 16 | rn << 5 | rd


def msub(rd, rn, rm, ra):
    return 0x1b008000 | rm << 16 | ra << 10 | rn << 5 | rd


NOP, CBNZ, CALL, RET = 0xd503201f, 0x35000040, 0x94000001, 0xd65f03c0
DIVIDE = [udiv(2, 0, 1), msub(0, 2, 1, 0), CBNZ, RET]

assert fastscreen.places([NOP, adrp(3, 16), adrp(4, 32), ldr(0, 3, 0x7c8), ldr(1, 4, 0xdf0)] + DIVIDE, START) == \
    (START + 0x107c8, START + 0x20df0)
# The address made in two steps, and one behind the code.
assert fastscreen.places([adrp(3, 16), add(3, 3, 0x700), adrp(4, -1), ldr(0, 3, 0xc8), ldr(1, 4, 8)] + DIVIDE, START) == \
    (START + 0x107c8, START - 0x1000 + 8)
# OLED65C45LA (webOS 11.2.0, Linux 6.12.44-352) FBDEV_SyncWithVsync.
C4_START = 0xffffffc080b4d030
C4_WORDS = [
    0xd503233f, 0xa9bd7bfd, 0xd00060e3, 0x910003fd,
    0xa90153f3, 0xf0011ab3, 0x91200273, 0xd0010174,
    0xa9025bf5, 0x91068295, 0xb9426a66, 0x91152063,
    0xb9401aa1, 0x110004c6, 0xb9026a66, 0x1ac108c0,
    0x1b019800, 0x350005a0, 0x91070063, 0x910022a0,
]
assert fastscreen.places(C4_WORDS, C4_START) == (0xffffffc082ea4a68, 0xffffffc082b7b1b8)
for other in (
        [NOP] * 32,
        [adrp(3, 16), ldr(0, 3, 0x7c8), ldr(1, 5, 0)] + DIVIDE,
        [adrp(3, 16), ldr(0, 3, 0x7c8), ldr(1, 3, 0x7c8)] + DIVIDE,
        [adrp(3, 16), ldr(0, 3, 0), CALL, ldr(1, 3, 4)] + DIVIDE,
        [adrp(3, 16), ldr(0, 3, 0), ldr(1, 3, 4), udiv(2, 0, 1), RET],
        [adrp(3, 16), ldr(0, 3, 0), ldr(1, 3, 4), udiv(2, 0, 1)]):
    assert fastscreen.places(other, START) is None, other


def run_main(want, kallsyms, iomem, devices, sleep):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        err = fastscreen.main(want, kallsyms=kallsyms, iomem=iomem, devices=devices, sleep=sleep)
    return err, out.getvalue()


def write_word(path, at, value):
    with open(path, 'r+b') as f:
        f.seek(at)
        f.write(struct.pack('<I', value))


def read_word(path, at):
    with open(path, 'rb') as f:
        f.seek(at)
        return struct.unpack('<I', f.read(4))[0]


def make_tick(path, count_at, delta):
    def tick(_secs):
        write_word(path, count_at, (read_word(path, count_at) + delta) & 0xffffffff)
    return tick


with tempfile.TemporaryDirectory() as tmp:
    mem = os.path.join(tmp, 'mem')
    kallsyms = os.path.join(tmp, 'kallsyms')
    iomem = os.path.join(tmp, 'iomem')
    # Align mapped pages to 16 KiB so the synthetic file passes on Apple Silicon macOS too.
    stext_va = 0xffffffc010004000
    fn_va = 0xffffffc010004000
    count_phys, div_phys = 0xc7c8, 0x10000
    code = [NOP, adrp(3, 8), adrp(4, 12), ldr(0, 3, 0x7c8), ldr(1, 4, 0)] + DIVIDE

    with open(mem, 'wb') as f:
        f.write(b'\x00' * 0x14000)
    for i, w in enumerate(code):
        write_word(mem, 0x4000 + i * 4, w)
    write_word(mem, count_phys, 100)
    write_word(mem, div_phys, 2)
    with open(kallsyms, 'w') as f:
        f.write('%x T _stext\n%x T FBDEV_SyncWithVsync\n' % (stext_va, fn_va))

    # Linux 5.4: Kernel code starts one page before _stext, first device works.
    with open(iomem, 'w') as f:
        f.write('00003000-00007fff : Kernel code\n00008000-00013fff : Kernel data\n')
    assert run_main(0, kallsyms, iomem, (mem,), make_tick(mem, count_phys, 0)) == (None, 'number 2\n')
    err, out = run_main(1, kallsyms, iomem, (mem,), make_tick(mem, count_phys, 0))
    assert err == 'the refreshes are not counted there' and out == ''
    assert read_word(mem, div_phys) == 2
    assert run_main(1, kallsyms, iomem, (mem,), make_tick(mem, count_phys, 120)) == (None, 'number 1\n')
    assert read_word(mem, div_phys) == 1

    # Linux 6.12: Kernel code starts at _stext, /dev/mem missing so fallback opens second device.
    write_word(mem, div_phys, 2)
    with open(iomem, 'w') as f:
        f.write('00004000-00004fff : Kernel code\n00008000-00013fff : Kernel data\n')
    missing = os.path.join(tmp, 'no-dev-mem')
    assert run_main(0, kallsyms, iomem, (missing, mem), make_tick(mem, count_phys, 0)) == (None, 'number 2\n')
    assert run_main(1, kallsyms, iomem, (missing, mem), make_tick(mem, count_phys, 144)) == (None, 'number 1\n')
    assert read_word(mem, div_phys) == 1
    assert run_main(2, kallsyms, iomem, (missing, mem), make_tick(mem, count_phys, 120)) == (None, 'number 2\n')
    assert read_word(mem, div_phys) == 2

    # Neither device available.
    assert run_main(0, kallsyms, iomem, (missing, missing + '2'), make_tick(mem, count_phys, 0)) == \
        ('no memory device', '')

    # Unrecognized instructions at both text gaps.
    for i in range(len(code)):
        write_word(mem, 0x4000 + i * 4, NOP)
    assert run_main(0, kallsyms, iomem, (missing, mem), make_tick(mem, count_phys, 0)) == \
        ('another driver', '')
