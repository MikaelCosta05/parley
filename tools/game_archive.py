"""Minimal, dependency-free reader for Crimson Desert game archives (.pamt index + .paz data).

Lists the files of every package (`<game>/00xx/0.pamt`) and extracts single files (ChaCha20 decryption and LZ4 block
decompression included). Only the Python standard library is used: ChaCha20 goes through the OpenSSL libcrypto that
Python's own `_ssl` module ships with, with a pure-Python fallback.

The archive format knowledge (index layout, path resolver, key derivation) is derived from Crimson Desert Mod
Workbench (https://github.com/Ratty123/CDMW-Full), Copyright (c) 2026 Ratrider, MIT License; see
third_party/cdmw_archive/LICENSE. This module does not use dmm_parser or any DMM code.
"""
from __future__ import annotations

import ctypes
import os
import struct
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterator, List, Optional

# ---- hashing (Bob Jenkins' lookup3 "hashlittle") -----------------------------------------------------------------


def _rot(v: int, s: int) -> int:
    v &= 0xFFFFFFFF
    return ((v << s) | (v >> (32 - s))) & 0xFFFFFFFF


def hashlittle(data: bytes, initval: int = 0) -> int:
    M = 0xFFFFFFFF
    length = len(data)
    a = b = c = (0xDEADBEEF + length + initval) & M
    off, rem = 0, length
    while rem > 12:
        a = (a + struct.unpack_from("<I", data, off)[0]) & M
        b = (b + struct.unpack_from("<I", data, off + 4)[0]) & M
        c = (c + struct.unpack_from("<I", data, off + 8)[0]) & M
        a = (a - c) & M; a ^= _rot(c, 4); c = (c + b) & M
        b = (b - a) & M; b ^= _rot(a, 6); a = (a + c) & M
        c = (c - b) & M; c ^= _rot(b, 8); b = (b + a) & M
        a = (a - c) & M; a ^= _rot(c, 16); c = (c + b) & M
        b = (b - a) & M; b ^= _rot(a, 19); a = (a + c) & M
        c = (c - b) & M; c ^= _rot(b, 4); b = (b + a) & M
        off += 12
        rem -= 12
    if rem == 0:
        return c
    tail = data[off:] + b"\x00" * 12
    if rem >= 12:
        c = (c + struct.unpack_from("<I", tail, 8)[0]) & M
    elif rem >= 9:
        c = (c + (struct.unpack_from("<I", tail, 8)[0] & (M >> (8 * (12 - rem))))) & M
    if rem >= 8:
        b = (b + struct.unpack_from("<I", tail, 4)[0]) & M
    elif rem >= 5:
        b = (b + (struct.unpack_from("<I", tail, 4)[0] & (M >> (8 * (8 - rem))))) & M
    if rem >= 4:
        a = (a + struct.unpack_from("<I", tail, 0)[0]) & M
    else:
        a = (a + (struct.unpack_from("<I", tail, 0)[0] & (M >> (8 * (4 - rem))))) & M
    c = ((c ^ b) - _rot(b, 14)) & M
    a = ((a ^ c) - _rot(c, 11)) & M
    b = ((b ^ a) - _rot(a, 25)) & M
    c = ((c ^ b) - _rot(b, 16)) & M
    a = ((a ^ c) - _rot(c, 4)) & M
    b = ((b ^ a) - _rot(a, 14)) & M
    c = ((c ^ b) - _rot(b, 24)) & M
    return c


# ---- ChaCha20 (key and nonce derived from the file name) ---------------------------------------------------------

_HASH_INITVAL = 0x000C5EDE
_IV_XOR = 0x60616263
_XOR_DELTAS = (0x00000000, 0x0A0A0A0A, 0x0C0C0C0C, 0x06060606, 0x0E0E0E0E, 0x0A0A0A0A, 0x06060606, 0x02020202)


def chacha20_key_nonce(file_name: str) -> tuple[bytes, bytes]:
    seed = hashlittle(Path(file_name).name.lower().encode("utf-8", "replace"), _HASH_INITVAL)
    nonce = struct.pack("<I", seed) * 4          # 16 bytes: OpenSSL's 32-bit counter + 96-bit nonce layout
    key = b"".join(struct.pack("<I", (seed ^ _IV_XOR) ^ d) for d in _XOR_DELTAS)
    return key, nonce


class _OpenSsl:
    def __init__(self) -> None:
        import _ssl  # noqa: F401  (loads Python's libcrypto into the process)
        lib = None
        folder = Path(getattr(_ssl, "__file__", "") or sys.base_prefix).resolve().parent
        for cand in [str(p) for p in sorted(folder.glob("libcrypto-3*.dll"))] + ["libcrypto-3-x64", "libcrypto-3"]:
            try:
                lib = ctypes.CDLL(cand)
                break
            except OSError:
                continue
        if lib is None:
            raise OSError("libcrypto not found")
        self.new = lib.EVP_CIPHER_CTX_new; self.new.restype = ctypes.c_void_p
        self.free = lib.EVP_CIPHER_CTX_free; self.free.argtypes = (ctypes.c_void_p,)
        self.cipher = lib.EVP_chacha20; self.cipher.restype = ctypes.c_void_p
        self.init = lib.EVP_EncryptInit_ex
        self.init.argtypes = (ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_char_p, ctypes.c_char_p)
        self.update = lib.EVP_EncryptUpdate
        self.update.argtypes = (ctypes.c_void_p, ctypes.c_char_p, ctypes.POINTER(ctypes.c_int), ctypes.c_char_p,
                                ctypes.c_int)

    def xor(self, data: bytes, key: bytes, nonce: bytes) -> bytes:
        ctx = self.new()
        try:
            if self.init(ctx, self.cipher(), None, key, nonce) != 1:
                raise ValueError("OpenSSL refused the ChaCha20 key")
            out = ctypes.create_string_buffer(len(data))
            n = ctypes.c_int(0)
            if self.update(ctx, out, ctypes.byref(n), data, len(data)) != 1 or n.value != len(data):
                raise ValueError("OpenSSL ChaCha20 failed")
            return out.raw
        finally:
            self.free(ctx)


def _chacha20_python(data: bytes, key: bytes, nonce: bytes) -> bytes:
    M = 0xFFFFFFFF
    kw = struct.unpack("<8I", key)
    counter, n0, n1, n2 = struct.unpack("<4I", nonce)
    out = bytearray(len(data))
    for block in range((len(data) + 63) // 64):
        s = [0x61707865, 0x3320646E, 0x79622D32, 0x6B206574, *kw, (counter + block) & M, n0, n1, n2]
        x = list(s)
        for _ in range(10):
            for a, b, c, d in ((0, 4, 8, 12), (1, 5, 9, 13), (2, 6, 10, 14), (3, 7, 11, 15),
                               (0, 5, 10, 15), (1, 6, 11, 12), (2, 7, 8, 13), (3, 4, 9, 14)):
                x[a] = (x[a] + x[b]) & M; x[d] = _rot(x[d] ^ x[a], 16)
                x[c] = (x[c] + x[d]) & M; x[b] = _rot(x[b] ^ x[c], 12)
                x[a] = (x[a] + x[b]) & M; x[d] = _rot(x[d] ^ x[a], 8)
                x[c] = (x[c] + x[d]) & M; x[b] = _rot(x[b] ^ x[c], 7)
        stream = struct.pack("<16I", *[(x[i] + s[i]) & M for i in range(16)])
        start = block * 64
        chunk = data[start:start + 64]
        out[start:start + len(chunk)] = bytes(p ^ q for p, q in zip(chunk, stream))
    return bytes(out)


_openssl: Optional[_OpenSsl] = None
_openssl_tried = False


def chacha20_xor(data: bytes, file_name: str) -> bytes:
    global _openssl, _openssl_tried
    key, nonce = chacha20_key_nonce(file_name)
    if not _openssl_tried:
        _openssl_tried = True
        try:
            _openssl = _OpenSsl()
        except (OSError, AttributeError, ImportError):
            _openssl = None
    return _openssl.xor(data, key, nonce) if _openssl else _chacha20_python(data, key, nonce)


# ---- LZ4 block decompression -------------------------------------------------------------------------------------


def lz4_block_decompress(src: bytes, size: int) -> bytes:
    dst = bytearray()
    i, n = 0, len(src)
    while i < n:
        token = src[i]; i += 1
        lit = token >> 4
        if lit == 15:
            while True:
                b = src[i]; i += 1
                lit += b
                if b != 255:
                    break
        dst += src[i:i + lit]; i += lit
        if i >= n:
            break
        offset = src[i] | (src[i + 1] << 8); i += 2
        if offset == 0:
            raise ValueError("LZ4: zero offset")
        mlen = token & 15
        if mlen == 15:
            while True:
                b = src[i]; i += 1
                mlen += b
                if b != 255:
                    break
        mlen += 4
        start = len(dst) - offset
        if start < 0:
            raise ValueError("LZ4: offset before start")
        if offset >= mlen:
            dst += dst[start:start + mlen]
        else:
            for k in range(mlen):
                dst.append(dst[start + k])
    if len(dst) != size:
        raise ValueError(f"LZ4: expected {size} bytes, got {len(dst)}")
    return bytes(dst)


# ---- index (.pamt) -----------------------------------------------------------------------------------------------


@dataclass
class Entry:
    path: str          # "folder/sub/file.ext", lower/upper case as stored
    package: str       # package folder name, e.g. "0009"
    paz: Path
    offset: int
    comp_size: int
    orig_size: int
    flags: int

    @property
    def compression(self) -> int:
        return self.flags & 0x0F          # 0 none, 1 partial, 2 LZ4, 3 zlib, 4 QuickLZ

    @property
    def encryption(self) -> int:
        return (self.flags >> 4) & 0x0F   # 0 none, 3 ChaCha20

    @property
    def name(self) -> str:
        return self.path.rsplit("/", 1)[-1]


class _Names:
    """Resolves the index's name records (parent-linked fragments) into full strings, with a cache."""

    def __init__(self, block: bytes, compact: bool) -> None:
        self.b, self.compact, self.cache = block, compact, {0xFFFFFFFF: ""}

    def get(self, off: int) -> str:
        if off in self.cache:
            return self.cache[off]
        parts, cur = [], off
        while cur not in self.cache and len(parts) < 256:
            if self.compact:
                pos, dist = cur, 0
                for shift in range(0, 35, 7):
                    v = self.b[pos]; pos += 1
                    dist |= (v & 0x7F) << shift
                    if v < 0x80:
                        break
                ln = self.b[pos]; pos += 1
                parts.append((cur, self.b[pos:pos + ln].decode("utf-8", "replace")))
                cur = cur - dist if dist else 0xFFFFFFFF
            else:
                if cur >= len(self.b) or cur + 5 > len(self.b):
                    break
                parent = struct.unpack_from("<I", self.b, cur)[0]
                ln = self.b[cur + 4]
                parts.append((cur, self.b[cur + 5:cur + 5 + ln].decode("utf-8", "replace")))
                cur = parent
        built = self.cache.get(cur, "")
        for o, p in reversed(parts):
            built += p
            self.cache[o] = built
        return self.cache.get(off, built)


def _extensions(data: bytes, end: int) -> Optional[tuple]:
    if end == len(data):
        return None
    table = data[end + 4:]
    parts = table.split(b"\x00")
    if parts and parts[-1] == b"":
        parts.pop()
    return tuple(p.decode("ascii") for p in parts)


def read_index(pamt: Path, keep: Callable[[str], bool] = lambda p: True) -> Iterator[Entry]:
    """Yields the entries of one package index whose full path passes `keep` (so callers never hold millions)."""
    data = pamt.read_bytes()
    off = 4
    paz_count = struct.unpack_from("<I", data, off)[0]; off += 8
    paz_ids = [struct.unpack_from("<I", data, off + i * 12)[0] for i in range(paz_count)]
    off += paz_count * 12
    n = struct.unpack_from("<I", data, off)[0]; off += 4
    dir_block = data[off:off + n]; off += n
    n = struct.unpack_from("<I", data, off)[0]; off += 4
    name_block = data[off:off + n]; off += n
    folders = struct.unpack_from("<I", data, off)[0]; off += 4
    folder_table = data[off:off + folders * 16]; off += folders * 16
    files = struct.unpack_from("<I", data, off)[0]; off += 4
    rec = struct.calcsize("<IIIIHH")
    file_table = data[off:off + files * rec]
    exts = _extensions(data, off + files * rec)
    names, dirs = _Names(name_block, exts is not None), _Names(dir_block, exts is not None)
    ranges = sorted((start, start + count, dirs.get(name_off).replace("\\", "/").strip("/"))
                    for _h, name_off, start, count in struct.iter_unpack("<IIII", folder_table) if count > 0)
    pazs = {i: pamt.parent / f"{i}.paz" for i in paz_ids}
    package = pamt.parent.name
    cursor = 0
    for idx, (name_off, paz_off, csize, osize, paz_i, flags) in enumerate(struct.iter_unpack("<IIIIHH", file_table)):
        while cursor < len(ranges) and idx >= ranges[cursor][1]:
            cursor += 1
        folder = ranges[cursor][2] if cursor < len(ranges) and ranges[cursor][0] <= idx < ranges[cursor][1] else ""
        rel = names.get(name_off).replace("\\", "/").strip("/")
        if exts is not None:
            rel += exts[flags >> 8]
        path = f"{folder}/{rel}" if folder else rel
        if keep(path):
            yield Entry(path, package, pazs[paz_i], paz_off, csize, osize, flags)


def packages(game: Path) -> List[Path]:
    """The package indexes of a game install (base game and DLC folders that hold a 0.pamt)."""
    found = sorted(p for p in game.glob("[0-9][0-9][0-9][0-9]/0.pamt"))
    found += sorted(p for p in game.glob("dlc/*/[0-9][0-9][0-9][0-9]/0.pamt"))
    return found


def read_file(entry: Entry) -> bytes:
    with open(entry.paz, "rb") as f:
        f.seek(entry.offset)
        data = f.read(entry.comp_size)
    if entry.encryption == 3:
        data = chacha20_xor(data, entry.name)
    elif entry.encryption:
        raise ValueError(f"unsupported encryption {entry.encryption} for {entry.path}")
    if entry.compression == 2:
        data = lz4_block_decompress(data, entry.orig_size)
    elif entry.compression not in (0,) and entry.comp_size != entry.orig_size:
        raise ValueError(f"unsupported compression {entry.compression} for {entry.path}")
    return data


def find_game() -> Optional[Path]:
    """Crimson Desert install folder from Steam (registry + libraryfolders.vdf), or None."""
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam") as k:
            steam = Path(winreg.QueryValueEx(k, "SteamPath")[0])
    except OSError:
        return None
    libs = [steam]
    vdf = steam / "steamapps" / "libraryfolders.vdf"
    if vdf.exists():
        import re
        libs += [Path(m.replace("\\\\", "\\")) for m in re.findall(r'"path"\s+"([^"]+)"', vdf.read_text("utf-8", "replace"))]
    for lib in libs:
        cand = lib / "steamapps" / "common" / "Crimson Desert"
        if (cand / "bin64" / "CrimsonDesert.exe").exists():
            return cand
    return None


if __name__ == "__main__":
    game = Path(sys.argv[1]) if len(sys.argv) > 1 else find_game()
    print("game:", game)
    for pamt in packages(game):
        n = sum(1 for _ in read_index(pamt, lambda p: "99_autofacial" in p))
        print(pamt.relative_to(game), n)
