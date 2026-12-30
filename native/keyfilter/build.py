#!/usr/bin/env python3
"""Compile keyfilter.c and emit a freestanding ARM32 ELF32 ET_DYN (.so).

Uses Zig (via native/tvbuild.py) when ziglang is installed, or clang with the
ARM backend otherwise, plus Python 3 to emit the minimal shared object with zero
libc / external library dependencies and zero runtime relocations.

    python3 native/keyfilter/build.py [output]   (default: server/bin/libglasshouse-keys.so)
    python3 native/keyfilter/build.py --check    verify the committed library
    python3 native/keyfilter/build.py --test     host C unit tests + ELF check
"""
import filecmp
import os
import shutil
import struct
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SONAME = 'libglasshouse-keys.so'
COMMITTED = os.path.join(ROOT, 'server', 'bin', SONAME)
DEFAULT_OUT = COMMITTED

ET_DYN = 3
EM_ARM = 40
EF_ARM_EXPECTED = 0x05000200  # EF_ARM_EABI_VER5 | EF_ARM_ABI_FLOAT_SOFT

PT_LOAD = 1
PT_DYNAMIC = 2
PT_GNU_STACK = 0x6474e551

PF_X = 1
PF_W = 2
PF_R = 4

SHT_NULL = 0
SHT_PROGBITS = 1
SHT_STRTAB = 3
SHT_HASH = 5
SHT_DYNAMIC = 6
SHT_NOBITS = 8
SHT_REL = 9
SHT_DYNSYM = 11

SHF_WRITE = 1
SHF_ALLOC = 2
SHF_EXECINSTR = 4

DT_NULL = 0
DT_NEEDED = 1
DT_HASH = 4
DT_STRTAB = 5
DT_SYMTAB = 6
DT_STRSZ = 10
DT_SYMENT = 11
DT_SONAME = 14

R_ARM_REL32 = 3
R_ARM_THM_CALL = 10
R_ARM_THM_JUMP24 = 30

COMMON_CFLAGS = [
    '-mthumb', '-mfloat-abi=soft',
    '-Os', '-fPIC', '-fomit-frame-pointer',
    '-ffreestanding', '-fno-builtin', '-fno-stack-protector',
    '-fno-asynchronous-unwind-tables', '-fno-unwind-tables',
    '-fvisibility=hidden', '-std=c99', '-Wall', '-Wextra', '-Werror',
]


def align_up(v, a):
    return (v + a - 1) & ~(a - 1)


def elf_hash(name):
    h = 0
    for b in name:
        h = (h << 4) + b
        g = h & 0xf0000000
        if g:
            h ^= g >> 24
        h &= ~g & 0xffffffff
    return h


def parse_obj(obj):
    shoff = struct.unpack_from('<I', obj, 0x20)[0]
    shent, shnum, shstrndx = struct.unpack_from('<HHH', obj, 0x2e)
    secs = []
    for i in range(shnum):
        fields = struct.unpack_from('<10I', obj, shoff + i * shent)
        secs.append({
            'idx': i,
            'name_off': fields[0], 'type': fields[1], 'flags': fields[2],
            'addr': fields[3], 'offset': fields[4], 'size': fields[5],
            'link': fields[6], 'info': fields[7], 'align': fields[8], 'entsize': fields[9],
        })
    shstr_off = secs[shstrndx]['offset']
    for s in secs:
        end = obj.index(b'\0', shstr_off + s['name_off'])
        s['name'] = obj[shstr_off + s['name_off']:end].decode('ascii')
        s['data'] = obj[s['offset']:s['offset'] + s['size']] if s['type'] != 8 else b'\0' * s['size']

    symtab = next(s for s in secs if s['name'] == '.symtab')
    strtab = secs[symtab['link']]['data']
    syms = []
    for off in range(0, symtab['size'], 16):
        st_name, st_value, st_size, st_info, st_other, st_shndx = struct.unpack_from('<IIIBBH', symtab['data'], off)
        end = strtab.index(b'\0', st_name)
        syms.append({
            'name': strtab[st_name:end].decode('ascii'),
            'value': st_value, 'size': st_size,
            'bind': st_info >> 4, 'type': st_info & 0xf,
            'other': st_other, 'shndx': st_shndx,
        })
    return secs, syms


def patch_thumb_branch(buf, off, target, is_call):
    disp = target - (off + 4)
    if disp < -(1 << 24) or disp >= (1 << 24):
        raise SystemExit('Thumb branch out of range: %d' % disp)
    s = (disp >> 24) & 1
    i1 = (disp >> 23) & 1
    i2 = (disp >> 22) & 1
    j1 = (~(i1 ^ s)) & 1
    j2 = (~(i2 ^ s)) & 1
    imm10 = (disp >> 12) & 0x3ff
    imm11 = (disp >> 1) & 0x7ff
    new_hw1 = 0xF000 | (s << 10) | imm10
    new_hw2 = (0xD000 if is_call else 0x9000) | (j1 << 13) | (j2 << 11) | imm11
    struct.pack_into('<HH', buf, off, new_hw1, new_hw2)


def compile_object(c_path, obj_path, cache_dir):
    env = os.environ
    try:
        import ziglang
    except ImportError:
        clang = shutil.which('clang')
        if not clang:
            sys.exit('keyfilter needs Zig (pip install ziglang==0.14.1) or clang with ARM backend')
        cmd = [clang, '-target', 'armv7-none-linux-gnueabi', '-mfpu=none'] + COMMON_CFLAGS + ['-c', c_path, '-o', obj_path]
    else:
        zig = os.path.join(os.path.dirname(ziglang.__file__), 'zig')
        env = dict(os.environ, ZIG_GLOBAL_CACHE_DIR=os.path.join(cache_dir, 'global'),
                   ZIG_LOCAL_CACHE_DIR=os.path.join(cache_dir, 'local'))
        # Zig ignores -mthumb on arm-linux-musleabi and emits ARM32 code, which
        # mismatches the Thumb bit set on exported symbols in .dynsym.
        cmd = [zig, 'cc', '-target', 'thumb-linux-musleabi', '-mcpu=cortex_a7'] + COMMON_CFLAGS + ['-c', c_path, '-o', obj_path]
    subprocess.run(cmd, check=True, env=env)


def link_so(obj, so_path, soname):
    secs, syms = parse_obj(obj)

    for sym in syms[1:]:
        if sym['shndx'] == 0 and sym['bind'] != 0:
            raise SystemExit('Undefined external symbol: %s' % sym['name'])

    rx_secs = [s for s in secs if s['name'] == '.text' or s['name'].startswith('.rodata')]
    bss_secs = [s for s in secs if s['name'].startswith('.bss') and s['type'] == SHT_NOBITS]
    for s in secs:
        if (s['flags'] & SHF_ALLOC) and s not in rx_secs and s not in bss_secs and not s['name'].startswith('.ARM.'):
            raise SystemExit('Unexpected ALLOC section: %s' % s['name'])

    exports = [s for s in syms if s['bind'] == 1 and s['type'] == 2 and (s['other'] & 3) == 0 and s['shndx'] != 0]
    if not exports:
        raise SystemExit('No exported functions found')
    for sym in exports:
        if (sym['value'] & 1) == 0:
            raise SystemExit('Exported function %s is not Thumb (missing low bit)' % sym['name'])

    dynstr = bytearray(b'\0')
    soname_off = len(dynstr)
    dynstr += soname.encode('ascii') + b'\0'
    exp_name_offs = []
    for sym in exports:
        exp_name_offs.append(len(dynstr))
        dynstr += sym['name'].encode('ascii') + b'\0'

    nbucket = max(len(exports), 1)
    nchain = len(exports) + 1
    buckets = [0] * nbucket
    chains = [0] * nchain
    for idx, sym in enumerate(exports, start=1):
        b = elf_hash(sym['name'].encode('ascii')) % nbucket
        chains[idx] = buckets[b]
        buckets[b] = idx
    hash_data = struct.pack('<II', nbucket, nchain)
    hash_data += struct.pack('<%dI' % nbucket, *buckets)
    hash_data += struct.pack('<%dI' % nchain, *chains)

    ehdr_size = 52
    phnum = 4
    phoff = ehdr_size
    cur = phoff + phnum * 32

    cur = align_up(cur, 4)
    hash_off = cur
    cur += len(hash_data)

    cur = align_up(cur, 4)
    dynsym_off = cur
    cur += (len(exports) + 1) * 16

    dynstr_off = cur
    cur += len(dynstr)

    sec_vma = {}
    for s in rx_secs:
        cur = align_up(cur, max(s['align'], 4))
        sec_vma[s['idx']] = cur
        cur += s['size']
    rx_end = cur

    rx_buf = bytearray(rx_end)
    rx_buf[hash_off:hash_off + len(hash_data)] = hash_data
    rx_buf[dynstr_off:dynstr_off + len(dynstr)] = dynstr
    for s in rx_secs:
        v = sec_vma[s['idx']]
        rx_buf[v:v + s['size']] = s['data']

    rw_off = align_up(rx_end, 0x1000)
    dyn_entries = [
        (DT_SONAME, soname_off),
        (DT_HASH, hash_off),
        (DT_STRTAB, dynstr_off),
        (DT_SYMTAB, dynsym_off),
        (DT_STRSZ, len(dynstr)),
        (DT_SYMENT, 16),
        (DT_NULL, 0),
    ]
    dyn_data = b''.join(struct.pack('<II', k, v) for k, v in dyn_entries)
    rw_filesz = len(dyn_data)
    rw_end = rw_off + rw_filesz

    bss_cur = rw_end
    bss_start = None
    for s in bss_secs:
        bss_cur = align_up(bss_cur, max(s['align'], 4))
        if bss_start is None:
            bss_start = bss_cur
        sec_vma[s['idx']] = bss_cur
        bss_cur += s['size']
    bss_size = (bss_cur - bss_start) if bss_start is not None else 0
    rw_memsz = bss_cur - rw_off

    for s in secs:
        if s['type'] == SHT_REL and s['info'] in sec_vma:
            if s['info'] not in [r['idx'] for r in rx_secs]:
                continue
            target_sec_vma = sec_vma[s['info']]
            for off in range(0, s['size'], 8):
                r_offset, r_info = struct.unpack_from('<II', s['data'], off)
                r_type = r_info & 0xff
                r_sym = r_info >> 8
                sym = syms[r_sym]
                if sym['shndx'] not in sec_vma:
                    raise SystemExit('Reloc against unmapped section %d (%s)' % (sym['shndx'], sym['name']))
                p_addr = target_sec_vma + r_offset
                s_addr = sec_vma[sym['shndx']] + sym['value']
                if r_type == R_ARM_REL32:
                    addend = struct.unpack_from('<i', rx_buf, p_addr)[0]
                    struct.pack_into('<I', rx_buf, p_addr, (s_addr + addend - p_addr) & 0xffffffff)
                elif r_type in (R_ARM_THM_CALL, R_ARM_THM_JUMP24):
                    patch_thumb_branch(rx_buf, p_addr, s_addr & ~1, r_type == R_ARM_THM_CALL)
                else:
                    raise SystemExit('Unsupported relocation type %d at 0x%x' % (r_type, r_offset))

    text_sec = next(s for s in rx_secs if s['name'] == '.text')
    text_vma = sec_vma[text_sec['idx']]
    dynsym = bytearray(16)
    for sym, name_off in zip(exports, exp_name_offs):
        st_value = (sec_vma[sym['shndx']] + sym['value']) | 1
        st_info = (1 << 4) | 2  # STB_GLOBAL | STT_FUNC
        dynsym += struct.pack('<IIIBBH', name_off, st_value, sym['size'], st_info, 0, 4)
    rx_buf[dynsym_off:dynsym_off + len(dynsym)] = dynsym

    shstr = bytearray(b'\0')

    def add_shstr(name):
        o = len(shstr)
        shstr.extend(name.encode('ascii') + b'\0')
        return o

    ro_secs = [s for s in rx_secs if s['name'].startswith('.rodata')]
    ro_start = min(sec_vma[s['idx']] for s in ro_secs) if ro_secs else rx_end
    ro_end = max(sec_vma[s['idx']] + s['size'] for s in ro_secs) if ro_secs else rx_end

    shstr_off = align_up(rw_end, 4)
    sec_defs = [
        ('', SHT_NULL, 0, 0, 0, 0, 0, 0, 0, 0),
        ('.hash', SHT_HASH, SHF_ALLOC, hash_off, hash_off, len(hash_data), 2, 0, 4, 4),
        ('.dynsym', SHT_DYNSYM, SHF_ALLOC, dynsym_off, dynsym_off, len(dynsym), 3, 1, 4, 16),
        ('.dynstr', SHT_STRTAB, SHF_ALLOC, dynstr_off, dynstr_off, len(dynstr), 0, 0, 1, 0),
        ('.text', SHT_PROGBITS, SHF_ALLOC | SHF_EXECINSTR, text_vma, text_vma, text_sec['size'], 0, 0, 4, 0),
        ('.rodata', SHT_PROGBITS, SHF_ALLOC, ro_start, ro_start, ro_end - ro_start, 0, 0, 1, 0),
        ('.dynamic', SHT_DYNAMIC, SHF_ALLOC | SHF_WRITE, rw_off, rw_off, len(dyn_data), 3, 0, 4, 8),
    ]
    if bss_start is not None and bss_size > 0:
        sec_defs.append(('.bss', SHT_NOBITS, SHF_ALLOC | SHF_WRITE, bss_start, rw_end, bss_size, 0, 0, 4, 0))
    sh_name_offs = [add_shstr(d[0]) for d in sec_defs]
    sh_name_offs.append(add_shstr('.shstrtab'))
    sec_defs.append(('.shstrtab', SHT_STRTAB, 0, 0, shstr_off, len(shstr), 0, 0, 1, 0))

    shoff = align_up(shstr_off + len(shstr), 4)
    shdrs = b''.join(
        struct.pack('<10I', noff, d[1], d[2], d[3], d[4], d[5], d[6], d[7], d[8], d[9])
        for noff, d in zip(sh_name_offs, sec_defs)
    )

    e_ident = b'\x7fELF' + bytes([1, 1, 1, 3, 0]) + b'\0' * 7
    ehdr = struct.pack(
        '<16sHHIIIIIHHHHHH',
        e_ident, ET_DYN, EM_ARM, 1, 0, phoff, shoff, EF_ARM_EXPECTED,
        ehdr_size, 32, phnum, 40, len(sec_defs), len(sec_defs) - 1,
    )
    phdrs = b''.join([
        struct.pack('<8I', PT_LOAD, 0, 0, 0, rx_end, rx_end, PF_R | PF_X, 0x1000),
        struct.pack('<8I', PT_LOAD, rw_off, rw_off, rw_off, rw_filesz, rw_memsz, PF_R | PF_W, 0x1000),
        struct.pack('<8I', PT_DYNAMIC, rw_off, rw_off, rw_off, len(dyn_data), len(dyn_data), PF_R | PF_W, 4),
        struct.pack('<8I', PT_GNU_STACK, 0, 0, 0, 0, 0, PF_R | PF_W, 16),
    ])
    rx_buf[0:len(ehdr)] = ehdr
    rx_buf[phoff:phoff + len(phdrs)] = phdrs

    out = bytearray(shoff + len(shdrs))
    out[0:len(rx_buf)] = rx_buf
    out[rw_off:rw_off + len(dyn_data)] = dyn_data
    out[shstr_off:shstr_off + len(shstr)] = shstr
    out[shoff:shoff + len(shdrs)] = shdrs

    os.makedirs(os.path.dirname(os.path.abspath(so_path)), exist_ok=True)
    with open(so_path, 'wb') as f:
        f.write(out)
    os.chmod(so_path, 0o755)


def verify_so(so_path):
    data = open(so_path, 'rb').read()
    assert data[:4] == b'\x7fELF', 'bad ELF magic'
    assert data[4] == 1 and data[5] == 1, 'not ELF32 little-endian'
    e_type, e_machine, _, _, e_phoff, _, e_flags = struct.unpack_from('<HHIIIII', data, 16)
    e_phent, e_phnum = struct.unpack_from('<HH', data, 42)
    assert e_type == ET_DYN, 'expected ET_DYN, got %d' % e_type
    assert e_machine == EM_ARM, 'expected EM_ARM, got %d' % e_machine
    assert e_flags == EF_ARM_EXPECTED, 'expected e_flags 0x%x, got 0x%x' % (EF_ARM_EXPECTED, e_flags)

    dyn_off = None
    stack_seen = False
    for i in range(e_phnum):
        p_type, p_off, _, _, p_filesz, _, p_flags, _ = struct.unpack_from('<8I', data, e_phoff + i * e_phent)
        if p_type == PT_DYNAMIC:
            dyn_off = (p_off, p_filesz)
        elif p_type == PT_GNU_STACK:
            stack_seen = True
            assert (p_flags & PF_X) == 0, 'PT_GNU_STACK must not be executable'
    assert dyn_off and stack_seen, 'missing PT_DYNAMIC or PT_GNU_STACK'

    tags = {}
    for off in range(dyn_off[0], dyn_off[0] + dyn_off[1], 8):
        k, v = struct.unpack_from('<II', data, off)
        if k == DT_NULL:
            break
        assert k != DT_NEEDED, 'freestanding keyfilter must have zero DT_NEEDED entries'
        tags[k] = v

    hash_off = tags[DT_HASH]
    sym_off = tags[DT_SYMTAB]
    str_off = tags[DT_STRTAB]
    nbucket, _ = struct.unpack_from('<II', data, hash_off)
    buckets = struct.unpack_from('<%dI' % nbucket, data, hash_off + 8)
    chains_off = hash_off + 8 + 4 * nbucket

    for name in (b'init', b'handleGlasshouseKeys'):
        idx = buckets[elf_hash(name) % nbucket]
        found = None
        while idx != 0:
            st_name, st_value, st_size, st_info, _, _ = struct.unpack_from('<IIIBBH', data, sym_off + idx * 16)
            end = data.index(b'\0', str_off + st_name)
            if data[str_off + st_name:end] == name:
                found = (st_value, st_size, st_info)
                break
            idx = struct.unpack_from('<I', data, chains_off + idx * 4)[0]
        assert found is not None, 'symbol %s not exported via .hash' % name.decode()
        assert (found[0] & 1) == 1, 'symbol %s missing Thumb bit' % name.decode()
        assert found[2] == 0x12, 'symbol %s must be STB_GLOBAL STT_FUNC' % name.decode()


def build(out=None):
    if out is None:
        out = DEFAULT_OUT
    with tempfile.TemporaryDirectory() as tmp:
        obj_path = os.path.join(tmp, 'keyfilter.o')
        compile_object(os.path.join(HERE, 'keyfilter.c'), obj_path, tmp)
        link_so(open(obj_path, 'rb').read(), out, SONAME)
    verify_so(out)
    return out


def test():
    cc = os.environ.get('CC') or shutil.which('cc')
    if not cc:
        sys.exit('no cc for the keyfilter config test')
    with tempfile.TemporaryDirectory() as tmp:
        exe = os.path.join(tmp, 'test_config')
        subprocess.run([cc, '-std=c99', '-Wall', '-Wextra', '-Werror',
                        '-o', exe, os.path.join(HERE, 'test_config.c')], check=True)
        subprocess.run([exe], check=True)
        so = build(os.path.join(tmp, SONAME))
        print('verified %s (%d bytes)' % (SONAME, os.path.getsize(so)))


def check():
    with tempfile.TemporaryDirectory() as tmp:
        built = build(os.path.join(tmp, SONAME))
        if not filecmp.cmp(built, COMMITTED, shallow=False):
            sys.exit('server/bin/%s is not what its source builds: run native/keyfilter/build.py and commit it' % SONAME)
    print('server/bin/%s is what its source builds' % SONAME)


if __name__ == '__main__':
    if sys.argv[1:] == ['--test']:
        test()
    elif sys.argv[1:] == ['--check']:
        check()
    else:
        print(build(sys.argv[1] if len(sys.argv) > 1 else None))
