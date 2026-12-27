"""fastscreen.py finds what the driver divides by from its instructions, and refuses anything else."""
import os
import sys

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
for other in (
        [NOP] * 32,
        [adrp(3, 16), ldr(0, 3, 0x7c8), ldr(1, 5, 0)] + DIVIDE,
        [adrp(3, 16), ldr(0, 3, 0x7c8), ldr(1, 3, 0x7c8)] + DIVIDE,
        [adrp(3, 16), ldr(0, 3, 0), CALL, ldr(1, 3, 4)] + DIVIDE,
        [adrp(3, 16), ldr(0, 3, 0), ldr(1, 3, 4), udiv(2, 0, 1), RET],
        [adrp(3, 16), ldr(0, 3, 0), ldr(1, 3, 4), udiv(2, 0, 1)]):
    assert fastscreen.places(other, START) is None, other
