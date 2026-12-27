// Minimal offline ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, Versions 1-10).

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGalois() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Level M specifications for Versions 1..10:
// [version, dataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCenters, remainderBits]
const VERSION_SPECS_M = [
  null,
  [1, 16, 10, 1, 16, 0, 0, [], 0],
  [2, 28, 16, 1, 28, 0, 0, [6, 18], 7],
  [3, 44, 26, 1, 44, 0, 0, [6, 22], 7],
  [4, 64, 18, 2, 32, 0, 0, [6, 26], 7],
  [5, 86, 24, 2, 43, 0, 0, [6, 30], 7],
  [6, 108, 16, 4, 27, 0, 0, [6, 34], 7],
  [7, 124, 18, 4, 31, 0, 0, [6, 22, 38], 0],
  [8, 154, 22, 2, 38, 2, 39, [6, 24, 42], 0],
  [9, 182, 22, 3, 36, 2, 37, [6, 26, 46], 0],
  [10, 216, 26, 4, 43, 1, 44, [6, 28, 50], 0],
];

class BitBuffer {
  constructor() {
    this.bits = [];
  }

  put(value, length) {
    for (let i = length - 1; i >= 0; i--) {
      this.bits.push((value >>> i) & 1);
    }
  }
}

function utf8Bytes(str) {
  return new TextEncoder().encode(str);
}

function chooseVersion(byteLen) {
  for (let v = 1; v < VERSION_SPECS_M.length; v++) {
    const dataCodewords = VERSION_SPECS_M[v][1];
    const countBits = v <= 9 ? 8 : 16;
    const capacityBits = dataCodewords * 8;
    const neededBits = 4 + countBits + byteLen * 8;
    if (neededBits <= capacityBits) return v;
  }
  throw new Error('QR 資料長度超過支援上限 (213 bytes)');
}

function buildCodewords(bytes, spec) {
  const [version, dataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, , remainderBits] = spec;
  const buf = new BitBuffer();
  buf.put(0b0100, 4); // Byte mode
  buf.put(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) {
    buf.put(bytes[i], 8);
  }

  const maxBits = dataCodewords * 8;
  const terminatorLen = Math.min(4, maxBits - buf.bits.length);
  buf.put(0, terminatorLen);

  while (buf.bits.length % 8 !== 0) {
    buf.bits.push(0);
  }

  const data = new Uint8Array(dataCodewords);
  const byteCount = buf.bits.length / 8;
  for (let i = 0; i < byteCount; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | buf.bits[i * 8 + b];
    }
    data[i] = val;
  }

  const pads = [0xec, 0x11];
  for (let i = byteCount, p = 0; i < dataCodewords; i++, p++) {
    data[i] = pads[p & 1];
  }

  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1Blocks; i++) {
    const block = data.slice(offset, offset + g1Data);
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEc(block, ecPerBlock));
    offset += g1Data;
  }
  for (let i = 0; i < g2Blocks; i++) {
    const block = data.slice(offset, offset + g2Data);
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEc(block, ecPerBlock));
    offset += g2Data;
  }

  const outBits = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let col = 0; col < maxDataLen; col++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (col < dataBlocks[b].length) {
        const val = dataBlocks[b][col];
        for (let k = 7; k >= 0; k--) outBits.push((val >>> k) & 1);
      }
    }
  }
  for (let col = 0; col < ecPerBlock; col++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      const val = ecBlocks[b][col];
      for (let k = 7; k >= 0; k--) outBits.push((val >>> k) & 1);
    }
  }
  for (let i = 0; i < remainderBits; i++) {
    outBits.push(0);
  }
  return outBits;
}

function createMatrix(size) {
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));
  return { size, modules, reserved };
}

function setModule(mat, r, c, dark, isReserved = true) {
  if (r < 0 || c < 0 || r >= mat.size || c >= mat.size) return;
  mat.modules[r][c] = dark ? 1 : 0;
  if (isReserved) mat.reserved[r][c] = 1;
}

function placeFinder(mat, topR, leftC) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = topR + dr;
      const c = leftC + dc;
      if (r < 0 || c < 0 || r >= mat.size || c >= mat.size) continue;
      const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const dark =
        inOuter &&
        (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      setModule(mat, r, c, dark, true);
    }
  }
}

function placeAlignment(mat, centerR, centerC) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
      setModule(mat, centerR + dr, centerC + dc, dark, true);
    }
  }
}

function setupFunctionPatterns(mat, version, alignCenters) {
  const n = mat.size;
  placeFinder(mat, 0, 0);
  placeFinder(mat, 0, n - 7);
  placeFinder(mat, n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setModule(mat, 6, i, i % 2 === 0, true);
    setModule(mat, i, 6, i % 2 === 0, true);
  }

  // Alignment patterns
  for (let i = 0; i < alignCenters.length; i++) {
    for (let j = 0; j < alignCenters.length; j++) {
      const r = alignCenters[i];
      const c = alignCenters[j];
      const nearFinder =
        (r <= 8 && c <= 8) || (r <= 8 && c >= n - 9) || (r >= n - 9 && c <= 8);
      if (!nearFinder) placeAlignment(mat, r, c);
    }
  }

  // Reserve format information areas
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setModule(mat, 8, i, false, true);
      setModule(mat, i, 8, false, true);
    }
  }
  for (let i = 0; i < 8; i++) {
    setModule(mat, 8, n - 1 - i, false, true);
    if (i < 7) setModule(mat, n - 1 - i, 8, false, true);
  }
  // Dark module
  setModule(mat, n - 8, 8, true, true);

  // Version information (V7+)
  if (version >= 7) {
    const bits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const r = Math.floor(i / 3);
      const c = n - 11 + (i % 3);
      setModule(mat, r, c, dark, true);
      setModule(mat, c, r, dark, true);
    }
  }
}

function computeBch(value, poly, dataBits, totalShift) {
  let d = value << totalShift;
  const polyHigh = 1 << totalShift;
  while (d >= polyHigh) {
    let shift = 0;
    while ((poly << shift) <= d) shift++;
    d ^= poly << (shift - 1);
  }
  return ((value << totalShift) | d) & ((1 << (dataBits + totalShift)) - 1);
}

function computeFormatBits(maskIndex) {
  // ECC Level M = 0b00
  const data = (0b00 << 3) | (maskIndex & 0x7);
  const raw = computeBch(data, 0x537, 5, 10);
  return raw ^ 0x5412;
}

function computeVersionBits(version) {
  return computeBch(version, 0x1f25, 6, 12);
}

function applyFormatBits(mat, maskIndex) {
  const n = mat.size;
  const bits = computeFormatBits(maskIndex);

  const getBit = (i) => ((bits >>> i) & 1) === 1;

  // Around top-left finder
  const tlCoords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const dark = getBit(14 - i);
    mat.modules[tlCoords[i][0]][tlCoords[i][1]] = dark ? 1 : 0;
  }

  // Bottom-left (b14..b8) and Top-right (b7..b0)
  for (let i = 0; i < 7; i++) {
    mat.modules[n - 1 - i][8] = getBit(14 - i) ? 1 : 0;
  }
  for (let i = 0; i < 8; i++) {
    mat.modules[8][n - 8 + i] = getBit(7 - i) ? 1 : 0;
  }
}

function maskCondition(maskIndex, r, c) {
  switch (maskIndex) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function placeDataBits(mat, dataBits, maskIndex) {
  const n = mat.size;
  let bitIdx = 0;
  let goingUp = true;

  for (let right = n - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let step = 0; step < n; step++) {
      const r = goingUp ? n - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (mat.reserved[r][c]) continue;
        const bit = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
        const masked = maskCondition(maskIndex, r, c) ? bit ^ 1 : bit;
        mat.modules[r][c] = masked;
      }
    }
    goingUp = !goingUp;
  }
}

function cloneMatrix(base) {
  return {
    size: base.size,
    modules: base.modules.map((row) => new Uint8Array(row)),
    reserved: base.reserved,
  };
}

function computePenalty(mat) {
  const n = mat.size;
  const m = mat.modules;
  let penalty = 0;

  // Rule 1: Runs of same color >= 5 in rows and cols
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (m[r][c] === m[r][c - 1]) {
        run++;
      } else {
        if (run >= 5) penalty += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) penalty += 3 + (run - 5);
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (m[r][c] === m[r - 1][c]) {
        run++;
      } else {
        if (run >= 5) penalty += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) penalty += 3 + (run - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = m[r][c];
      if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 3: Finder-like patterns in rows and cols
  const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const matchAtRow = (r, c, pat) => {
    for (let i = 0; i < 11; i++) if (m[r][c + i] !== pat[i]) return false;
    return true;
  };
  const matchAtCol = (r, c, pat) => {
    for (let i = 0; i < 11; i++) if (m[r + i][c] !== pat[i]) return false;
    return true;
  };
  for (let r = 0; r < n; r++) {
    for (let c = 0; c <= n - 11; c++) {
      if (matchAtRow(r, c, p1) || matchAtRow(r, c, p2)) penalty += 40;
    }
  }
  for (let c = 0; c < n; c++) {
    for (let r = 0; r <= n - 11; r++) {
      if (matchAtCol(r, c, p1) || matchAtCol(r, c, p2)) penalty += 40;
    }
  }

  // Rule 4: Dark module balance
  let darkCount = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c]) darkCount++;
    }
  }
  const percent = (darkCount * 100) / (n * n);
  const k = Math.floor(Math.abs(percent - 50) / 5);
  penalty += k * 10;

  return penalty;
}

export function encodeQr(text) {
  const bytes = utf8Bytes(text);
  const version = chooseVersion(bytes.length);
  const spec = VERSION_SPECS_M[version];
  const size = 17 + version * 4;
  const codewords = buildCodewords(bytes, spec);

  const base = createMatrix(size);
  setupFunctionPatterns(base, version, spec[7]);

  let bestMat = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = cloneMatrix(base);
    placeDataBits(candidate, codewords, mask);
    applyFormatBits(candidate, mask);
    const penalty = computePenalty(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMat = candidate;
    }
  }

  return {
    version,
    size,
    modules: bestMat.modules,
  };
}

export function renderQrToCanvas(canvas, text, options = {}) {
  const {
    pixelSize = 220,
    margin = 4,
    darkColor = '#070b18',
    lightColor = '#ffffff',
  } = options;

  const qr = encodeQr(text);
  const totalModules = qr.size + margin * 2;
  const cell = Math.max(1, Math.floor(pixelSize / totalModules));
  const drawSize = cell * totalModules;

  canvas.width = drawSize;
  canvas.height = drawSize;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = lightColor;
  ctx.fillRect(0, 0, drawSize, drawSize);

  ctx.fillStyle = darkColor;
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) {
        ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
      }
    }
  }
  return qr;
}
