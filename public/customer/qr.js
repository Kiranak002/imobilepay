/**
 * iMobile — QR codes and UPI payment links.
 *
 * A self-contained QR encoder: byte mode, error-correction level M, versions 1–10, all
 * eight masks scored with the standard penalty rules. That range covers a UPI payment
 * link carrying a payee name, amount and note; anything longer throws rather than
 * drawing a code that will not scan. There are no dependencies, and the module also
 * parses UPI links so a code made here can be read back by our own Scan & Pay.
 */

/* ============================== GF(256) arithmetic ============================== */
/* Field with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d). */
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

/** Remainder of data(x)·x^ecLen divided by the generator polynomial. */
function ecCodewords(data, ecLen) {
  let gen = [1]; // coefficients, gen[0] is the highest degree
  for (let i = 0; i < ecLen; i++) {
    const next = gen.concat([0]); // × x
    for (let j = 0; j < gen.length; j++) next[j + 1] ^= gfMul(gen[j], EXP[i]); // × (x + α^i)
    gen = next;
  }
  const rem = new Array(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.shift();
    rem.push(0);
    if (factor !== 0) for (let i = 0; i < ecLen; i++) rem[i] ^= gfMul(gen[i + 1], factor);
  }
  return rem;
}

/* ======================= capacity tables (ISO/IEC 18004) ======================= */
/* version → [total codewords, EC codewords per block, number of blocks] for level M.
 * The data capacity and each block's size are derived from these, and the encoder
 * checks the derived totals against the modules it actually lays out. */
const VERSIONS = {
  1: [26, 10, 1], 2: [44, 16, 1], 3: [70, 26, 1], 4: [100, 18, 2], 5: [134, 24, 2],
  6: [172, 16, 4], 7: [196, 18, 4], 8: [242, 22, 4], 9: [292, 22, 5], 10: [346, 26, 5],
};
/* Alignment pattern centres. */
const ALIGN = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
  6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
};
const ECC_M_BITS = 0b00; // level M
const MAX_VERSION = 10;

function layoutFor(version) {
  const [total, ec, blocks] = VERSIONS[version];
  const dataCodewords = total - ec * blocks;
  const short = Math.floor(dataCodewords / blocks);
  const longCount = dataCodewords % blocks;
  const sizes = [];
  for (let i = 0; i < blocks; i++) sizes.push(i < blocks - longCount ? short : short + 1);
  return { total, ec, dataCodewords, sizes };
}

/* ================================ bit stream ================================ */
function dataCodewordsFor(text, version) {
  const capBits = layoutFor(version).dataCodewords * 8;
  const bytes = new TextEncoder().encode(text);
  const countBits = version <= 9 ? 8 : 16;
  const needed = 4 + countBits + bytes.length * 8;
  if (needed > capBits) throw new RangeError(`"${text}" needs ${needed} bits, version ${version} holds ${capBits}`);

  const bits = [];
  const push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  push(0b0100, 4); // byte mode
  push(bytes.length, countBits);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capBits - bits.length)); // terminator
  while (bits.length % 8 !== 0) bits.push(0);

  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    out.push(byte);
  }
  let pad = 0;
  while (out.length < capBits / 8) out.push(pad++ % 2 === 0 ? 0xec : 0x11);
  return out;
}

/** Split into blocks, add error correction, then interleave both kinds of codeword. */
function interleave(dataCodewords, layout) {
  let offset = 0;
  const blocks = layout.sizes.map((size) => {
    const data = dataCodewords.slice(offset, offset + size);
    offset += size;
    return { data, ec: ecCodewords(data, layout.ec) };
  });
  const out = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  for (let i = 0; i < layout.ec; i++) for (const b of blocks) out.push(b.ec[i]);
  return out;
}

/* =============================== module layout =============================== */
/** Blank canvas with every function pattern drawn and format/version areas reserved. */
function functionPatternMatrix(version) {
  const size = 17 + 4 * version;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    modules[r][c] = dark;
    isFunction[r][c] = true;
  };

  const finder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const dark = inside && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        set(r0 + r, c0 + c, dark); // the ring outside the 7×7 is the light separator
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) set(6, i, i % 2 === 0); // horizontal timing
  for (let i = 8; i < size - 8; i++) set(i, 6, i % 2 === 0); // vertical timing

  for (const r of ALIGN[version]) {
    for (const c of ALIGN[version]) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
      }
    }
  }

  set(size - 8, 8, true); // the always-dark module

  // Reserve both copies of the format information: bits 0-5 run up column 8, bits 6-8 sit
  // beside it, bits 9-14 run left along row 8; the second copy mirrors that on the far
  // edges — bits 0-7 leftwards along row 8, bits 8-14 up column 8.
  for (let i = 0; i <= 5; i++) set(i, 8, false);
  set(7, 8, false);
  set(8, 8, false);
  set(8, 7, false);
  for (let i = 9; i < 15; i++) set(8, 14 - i, false);
  for (let i = 0; i < 8; i++) set(8, size - 1 - i, false);
  for (let i = 8; i < 15; i++) set(size - 15 + i, 8, false);

  // Versions 7 and up carry an 18-bit version block too.
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      set(Math.floor(i / 3), size - 11 + (i % 3), false);
      set(size - 11 + (i % 3), Math.floor(i / 3), false);
    }
  }
  return { size, modules, isFunction };
}

function placeData(m, codewords) {
  const { size, modules, isFunction } = m;
  let bit = 0;
  const total = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // the vertical timing column is not a data column
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!isFunction[row][col] && bit < total) {
          modules[row][col] = ((codewords[bit >> 3] >> (7 - (bit & 7))) & 1) === 1;
          bit++;
        }
      }
    }
  }
  return bit;
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function applyMask(m, index) {
  const { size, modules, isFunction } = m;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunction[r][c] && MASKS[index](r, c)) modules[r][c] = !modules[r][c];
    }
  }
}

/** 15-bit format information: 5 data bits, BCH(15,5), then the fixed XOR mask. */
function formatBits(mask) {
  const data = (ECC_M_BITS << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function drawFormatBits(m, mask) {
  const { size, modules } = m;
  const bits = formatBits(mask);
  const bit = (i) => ((bits >> i) & 1) === 1;

  for (let i = 0; i <= 5; i++) modules[i][8] = bit(i);
  modules[7][8] = bit(6);
  modules[8][8] = bit(7);
  modules[8][7] = bit(8);
  for (let i = 9; i < 15; i++) modules[8][14 - i] = bit(i);

  for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = bit(i);
  for (let i = 8; i < 15; i++) modules[size - 15 + i][8] = bit(i);
  modules[size - 8][8] = true; // always dark
}

function drawVersionBits(m, version) {
  if (version < 7) return;
  const { size, modules } = m;
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
  const bits = (version << 12) | rem;
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >> i) & 1) === 1;
    modules[Math.floor(i / 3)][size - 11 + (i % 3)] = dark;
    modules[size - 11 + (i % 3)][Math.floor(i / 3)] = dark;
  }
}

/* ------------------------------- mask scoring ------------------------------- */
function penalty(modules) {
  const size = modules.length;
  let score = 0;
  const runScore = (len) => (len >= 5 ? 3 + (len - 5) : 0);

  for (let i = 0; i < size; i++) {
    for (const line of [modules[i], modules.map((row) => row[i])]) {
      let run = 1;
      for (let j = 1; j < size; j++) {
        if (line[j] === line[j - 1]) run++;
        else { score += runScore(run); run = 1; }
      }
      score += runScore(run);

      // 1:1:3:1:1 with four light modules on either side reads as a finder pattern.
      let s = '';
      for (let j = 0; j < size; j++) s += line[j] ? '1' : '0';
      for (const bad of ['10111010000', '00001011101']) {
        let at = s.indexOf(bad);
        while (at !== -1) { score += 40; at = s.indexOf(bad, at + 1); }
      }
    }
  }

  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) score += 3;
    }
  }

  let dark = 0;
  for (const row of modules) for (const cell of row) if (cell) dark++;
  const percent = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

/* ================================ public API ================================ */
const cache = new Map();

/** Encode `text` (UTF-8) and return `{ version, size, modules }`. */
export function encodeQr(text) {
  const key = String(text);
  if (cache.has(key)) return cache.get(key);
  const bytes = new TextEncoder().encode(key);

  let chosen = null;
  for (let version = 1; version <= MAX_VERSION; version++) {
    const layout = layoutFor(version);
    const countBits = version <= 9 ? 8 : 16;
    if (4 + countBits + bytes.length * 8 <= layout.dataCodewords * 8) { chosen = version; break; }
  }
  if (chosen === null) {
    throw new RangeError(`QR payload of ${bytes.length} bytes is too long (max ${layoutFor(MAX_VERSION).dataCodewords - 3} bytes)`);
  }

  const layout = layoutFor(chosen);
  const m = functionPatternMatrix(chosen);
  const placed = placeData(m, interleave(dataCodewordsFor(key, chosen), layout));

  // The table and the modules laid out must agree, or the code is not a valid QR.
  const expected = layout.total * 8;
  if (placed !== expected) throw new Error(`version ${chosen} lays out ${placed} data modules, expected ${expected}`);

  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = {
      size: m.size,
      modules: m.modules.map((row) => row.slice()),
      isFunction: m.isFunction,
    };
    applyMask(candidate, mask);
    drawFormatBits(candidate, mask);
    drawVersionBits(candidate, chosen);
    const score = penalty(candidate.modules);
    if (!best || score < best.score) best = { score, mask, modules: candidate.modules };
  }

  const result = { version: chosen, size: m.size, modules: best.modules, mask: best.mask };
  cache.set(key, result);
  return result;
}

/** SVG markup for the code, quiet zone included. */
export function qrSvg(text, { scale = 6, quiet = 4, dark = '#10142b', light = '#ffffff', label = 'UPI payment QR code' } = {}) {
  const { size, modules } = encodeQr(text);
  const span = size + quiet * 2;
  let path = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) path += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${span} ${span}" width="${span * scale}" height="${span * scale}" shape-rendering="crispEdges" role="img" aria-label="${label}"><rect width="${span}" height="${span}" fill="${light}"/><path d="${path}" fill="${dark}"/></svg>`;
}

/** PNG data URL, drawn module by module so every module lands on whole pixels. */
export function qrPngDataUrl(text, { size = 1024, quiet = 4, dark = '#10142b', light = '#ffffff' } = {}) {
  const qr = encodeQr(text);
  const span = qr.size + quiet * 2;
  const module = Math.max(2, Math.floor(size / span));
  const pixels = module * span;
  const canvas = document.createElement('canvas');
  canvas.width = pixels;
  canvas.height = pixels;
  const g = canvas.getContext('2d');
  g.fillStyle = light;
  g.fillRect(0, 0, pixels, pixels);
  g.fillStyle = dark;
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) g.fillRect((c + quiet) * module, (r + quiet) * module, module, module);
    }
  }
  return canvas.toDataURL('image/png');
}

/** Build the standard UPI payment link (omit empty fields rather than sending blanks). */
export function upiLink({ pa, pn, am, tn, cu = 'INR' }) {
  const parts = [`pa=${encodeURIComponent(pa)}`];
  if (pn) parts.push(`pn=${encodeURIComponent(pn)}`);
  if (am && Number(am) > 0) parts.push(`am=${Number(am).toFixed(2)}`);
  if (cu) parts.push(`cu=${cu}`);
  if (tn) parts.push(`tn=${encodeURIComponent(tn)}`);
  return `upi://pay?${parts.join('&')}`;
}

const VPA = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z0-9.]{1,63}$/;

/**
 * Read a scanned code: a UPI link, a UPI link in an https wrapper, or a bare VPA.
 * Returns null for anything that is not a payment address.
 */
export function parseUpi(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;

  let params = null;
  if (/^upi:/i.test(raw)) {
    const q = raw.slice(raw.indexOf('?') + 1);
    if (raw.includes('?')) params = new URLSearchParams(q);
  } else if (/^https?:/i.test(raw)) {
    try {
      const url = new URL(raw);
      if (url.searchParams.has('pa')) params = url.searchParams;
    } catch { /* not a URL — fall through to the bare-VPA test */ }
  }

  if (params) {
    const pa = (params.get('pa') || '').trim();
    if (!VPA.test(pa)) return null;
    const amount = Number(String(params.get('am') || '').replace(/[^0-9.]/g, ''));
    return {
      pa,
      pn: (params.get('pn') || '').trim() || null,
      am: amount > 0 ? amount : null,
      tn: (params.get('tn') || '').trim() || null,
      cu: params.get('cu') || 'INR',
      raw,
    };
  }
  return VPA.test(raw) ? { pa: raw, pn: null, am: null, tn: null, cu: 'INR', raw } : null;
}
