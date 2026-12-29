/* ==========================================================================
   KAYSTA.com — Pure Zero-Dependency A4 Booking Confirmation PDF Generator
   Recreates the uploaded reference design faithfully:
   - Golden KAYSTA logo embedded cleanly from assets/kaysta-logo.png
   - Blue (#0055B8), Golden Yellow (#FFC400), Light Blue (#DCEBFB),
     Light Green (#CCF3B8) / Status-aware palette, White background
   - Rounded pill section headers with crisp vector icons
   - Vector Rupee symbol (so amounts render sharply in every PDF viewer)
   - Sweeping blue + yellow wave footer & exact ANU WEB DEVELOPER attribution
   ========================================================================== */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const PAGE_W = 595.28; // A4 width (pt)
const PAGE_H = 841.89; // A4 height (pt)

/* --------------------------------------------------------------------------
   PNG Loader & Downsampler (RGBA colorType 6, bitDepth 8, non-interlaced)
   Caches a crisp 192px-wide RGB + Alpha SMask pair in memory once.
   -------------------------------------------------------------------------- */
let cachedLogo = null;
function loadKaystaLogoForPdf() {
  if (cachedLogo !== null) return cachedLogo;
  try {
    const pngPath = path.join(__dirname, '..', 'assets', 'kaysta-logo.png');
    const buf = fs.readFileSync(pngPath);
    if (buf.readUInt32BE(0) !== 0x89504e47) { cachedLogo = false; return false; }

    let off = 8;
    let width = 0, height = 0, bitDepth = 0, colorType = 0;
    const idat = [];
    while (off < buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.toString('ascii', off + 4, off + 8);
      const data = buf.subarray(off + 8, off + 8 + len);
      off += 12 + len;
      if (type === 'IHDR') {
        width = data.readUInt32BE(0);
        height = data.readUInt32BE(4);
        bitDepth = data[8];
        colorType = data[9];
      } else if (type === 'IDAT') {
        idat.push(data);
      } else if (type === 'IEND') {
        break;
      }
    }
    if (bitDepth !== 8 || colorType !== 6 || !width || !height) {
      cachedLogo = false;
      return false;
    }

    const raw = zlib.inflateSync(Buffer.concat(idat));
    const bpp = 4;
    const stride = width * bpp;
    const rgba = Buffer.alloc(height * stride);
    const paeth = (a, b, c) => {
      const p = a + b - c;
      const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      if (pa <= pb && pa <= pc) return a;
      if (pb <= pc) return b;
      return c;
    };

    for (let y = 0; y < height; y++) {
      const f = raw[y * (stride + 1)];
      const srcRow = y * (stride + 1) + 1;
      const dstRow = y * stride;
      for (let x = 0; x < stride; x++) {
        const cur = raw[srcRow + x];
        const left = x >= bpp ? rgba[dstRow + x - bpp] : 0;
        const up = y > 0 ? rgba[dstRow - stride + x] : 0;
        const ul = (y > 0 && x >= bpp) ? rgba[dstRow - stride + x - bpp] : 0;
        if (f === 0) rgba[dstRow + x] = cur;
        else if (f === 1) rgba[dstRow + x] = (cur + left) & 255;
        else if (f === 2) rgba[dstRow + x] = (cur + up) & 255;
        else if (f === 3) rgba[dstRow + x] = (cur + ((left + up) >> 1)) & 255;
        else if (f === 4) rgba[dstRow + x] = (cur + paeth(left, up, ul)) & 255;
      }
    }

    // Bilinear/area downsample to 192px wide for razor-sharp PDF logo (~3x print DPI)
    const tw = 192;
    const th = Math.round(height * (tw / width));
    const rgbOut = Buffer.alloc(tw * th * 3);
    const alphaOut = Buffer.alloc(tw * th);
    for (let y = 0; y < th; y++) {
      const sy0 = Math.floor(y * height / th);
      const sy1 = Math.min(height, Math.max(sy0 + 1, Math.floor((y + 1) * height / th)));
      for (let x = 0; x < tw; x++) {
        const sx0 = Math.floor(x * width / tw);
        const sx1 = Math.min(width, Math.max(sx0 + 1, Math.floor((x + 1) * width / tw)));
        let r = 0, g = 0, b = 0, a = 0, wsum = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          for (let sx = sx0; sx < sx1; sx++) {
            const p = (sy * width + sx) * 4;
            const pa = rgba[p + 3];
            a += pa;
            if (pa > 0) {
              r += rgba[p] * pa;
              g += rgba[p + 1] * pa;
              b += rgba[p + 2] * pa;
              wsum += pa;
            }
          }
        }
        const count = (sy1 - sy0) * (sx1 - sx0);
        const di = y * tw + x;
        alphaOut[di] = Math.round(a / count);
        if (wsum > 0) {
          rgbOut[di * 3] = Math.round(r / wsum);
          rgbOut[di * 3 + 1] = Math.round(g / wsum);
          rgbOut[di * 3 + 2] = Math.round(b / wsum);
        }
      }
    }

    cachedLogo = {
      width: tw,
      height: th,
      rgbZlib: zlib.deflateSync(rgbOut, { level: 6 }),
      alphaZlib: zlib.deflateSync(alphaOut, { level: 6 }),
    };
    return cachedLogo;
  } catch {
    cachedLogo = false;
    return false;
  }
}

/* --------------------------------------------------------------------------
   PDF Drawing Helpers
   -------------------------------------------------------------------------- */
function safePdfText(input) {
  return String(input ?? '')
    .replace(/₹/g, 'INR ')
    .replace(/[—–]/g, '-')
    .replace(/•/g, '\x95')
    .replace(/·/g, '|')
    .replace(/[^\x20-\x7E\x95\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pdfEscape(str) {
  return safePdfText(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(str, maxChars) {
  const clean = safePdfText(str);
  if (!clean) return ['Not provided'];
  const words = clean.split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    if (!line) line = w;
    else if (line.length + 1 + w.length <= maxChars) line += ' ' + w;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines;
}

const rgb = (hex) => {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;
};

function roundRectPath(x, y, w, h, r) {
  const k = 0.5522847498 * r;
  return [
    `${(x + r).toFixed(2)} ${y.toFixed(2)} m`,
    `${(x + w - r).toFixed(2)} ${y.toFixed(2)} l`,
    `${(x + w - r + k).toFixed(2)} ${y.toFixed(2)} ${(x + w).toFixed(2)} ${(y + r - k).toFixed(2)} ${(x + w).toFixed(2)} ${(y + r).toFixed(2)} c`,
    `${(x + w).toFixed(2)} ${(y + h - r).toFixed(2)} l`,
    `${(x + w).toFixed(2)} ${(y + h - r + k).toFixed(2)} ${(x + w - r + k).toFixed(2)} ${(y + h).toFixed(2)} ${(x + w - r).toFixed(2)} ${(y + h).toFixed(2)} c`,
    `${(x + r).toFixed(2)} ${(y + h).toFixed(2)} l`,
    `${(x + r - k).toFixed(2)} ${(y + h).toFixed(2)} ${x.toFixed(2)} ${(y + h - r + k).toFixed(2)} ${x.toFixed(2)} ${(y + h - r).toFixed(2)} c`,
    `${x.toFixed(2)} ${(y + r).toFixed(2)} l`,
    `${x.toFixed(2)} ${(y + r - k).toFixed(2)} ${(x + r - k).toFixed(2)} ${y.toFixed(2)} ${(x + r).toFixed(2)} ${y.toFixed(2)} c`,
  ].join('\n');
}

function drawRupeeText(cmds, amount, x, y, size, fontKey, colorHex) {
  const numStr = Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const col = rgb(colorHex);
  const s = size;
  // Crisp vector Indian Rupee glyph (₹)
  cmds.push(`q ${col} RG ${(s * 0.095).toFixed(2)} w 1 J 1 j`);
  const top = y + s * 0.72;
  const mid = y + s * 0.49;
  const bot = y;
  const rx = x;
  const rw = s * 0.5;
  cmds.push(`${rx.toFixed(2)} ${top.toFixed(2)} m ${(rx + rw).toFixed(2)} ${top.toFixed(2)} l S`);
  cmds.push(`${rx.toFixed(2)} ${mid.toFixed(2)} m ${(rx + rw).toFixed(2)} ${mid.toFixed(2)} l S`);
  cmds.push(`${(rx + rw * 0.25).toFixed(2)} ${top.toFixed(2)} m ${(rx + rw * 0.85).toFixed(2)} ${top.toFixed(2)} ${(rx + rw * 0.85).toFixed(2)} ${(y + s * 0.24).toFixed(2)} ${(rx + rw * 0.1).toFixed(2)} ${(y + s * 0.25).toFixed(2)} c ${(rx + rw * 0.78).toFixed(2)} ${bot.toFixed(2)} l S`);
  cmds.push('Q');
  cmds.push(`BT /${fontKey} ${size} Tf ${col} rg ${(x + s * 0.72).toFixed(2)} ${y.toFixed(2)} Td (${pdfEscape(numStr)}) Tj ET`);
}

function drawSectionPill(cmds, x, y, label, iconType) {
  const w = 186;
  const h = 23;
  cmds.push(`q ${rgb('#0052B4')} rg ${roundRectPath(x, y, w, h, 8)} f Q`);
  // Small crisp white icon on left
  const ix = x + 15;
  const iy = y + h / 2;
  cmds.push(`q ${rgb('#FFFFFF')} rg ${rgb('#FFFFFF')} RG 1.3 w`);
  if (iconType === 'person') {
    // Head + shoulders
    cmds.push(`${(ix).toFixed(2)} ${(iy + 4.3).toFixed(2)} m`);
    const cr = 3.1, ck = cr * 0.5523;
    const cy = iy + 3.2;
    cmds.push(`${ix.toFixed(2)} ${(cy + cr).toFixed(2)} m ${(ix + ck).toFixed(2)} ${(cy + cr).toFixed(2)} ${(ix + cr).toFixed(2)} ${(cy + ck).toFixed(2)} ${(ix + cr).toFixed(2)} ${cy.toFixed(2)} c ${(ix + cr).toFixed(2)} ${(cy - ck).toFixed(2)} ${(ix + ck).toFixed(2)} ${(cy - cr).toFixed(2)} ${ix.toFixed(2)} ${(cy - cr).toFixed(2)} c ${(ix - ck).toFixed(2)} ${(cy - cr).toFixed(2)} ${(ix - cr).toFixed(2)} ${(cy - ck).toFixed(2)} ${(ix - cr).toFixed(2)} ${cy.toFixed(2)} c ${(ix - cr).toFixed(2)} ${(cy + ck).toFixed(2)} ${(ix - ck).toFixed(2)} ${(cy + cr).toFixed(2)} ${ix.toFixed(2)} ${(cy + cr).toFixed(2)} c f`);
    cmds.push(`${(ix - 5.5).toFixed(2)} ${(iy - 6.0).toFixed(2)} m ${(ix - 5.5).toFixed(2)} ${(iy - 1.5).toFixed(2)} ${(ix + 5.5).toFixed(2)} ${(iy - 1.5).toFixed(2)} ${(ix + 5.5).toFixed(2)} ${(iy - 6.0).toFixed(2)} c f`);
  } else if (iconType === 'calendar') {
    cmds.push(`${roundRectPath(ix - 5.5, iy - 5.5, 11, 10.5, 1.5)} S`);
    cmds.push(`${(ix - 5.5).toFixed(2)} ${(iy + 1.5).toFixed(2)} m ${(ix + 5.5).toFixed(2)} ${(iy + 1.5).toFixed(2)} l S`);
    cmds.push(`${(ix - 2.6).toFixed(2)} ${(iy + 4.5).toFixed(2)} m ${(ix - 2.6).toFixed(2)} ${(iy + 6.8).toFixed(2)} l ${(ix + 2.6).toFixed(2)} ${(iy + 4.5).toFixed(2)} m ${(ix + 2.6).toFixed(2)} ${(iy + 6.8).toFixed(2)} l S`);
  } else if (iconType === 'card') {
    cmds.push(`${roundRectPath(ix - 6, iy - 4.5, 12, 9, 1.5)} S`);
    cmds.push(`${(ix - 6).toFixed(2)} ${(iy + 1.4).toFixed(2)} m ${(ix + 6).toFixed(2)} ${(iy + 1.4).toFixed(2)} l S`);
  } else {
    // Info circle + !
    const cr = 5.8, ck = cr * 0.5523;
    cmds.push(`${ix.toFixed(2)} ${(iy + cr).toFixed(2)} m ${(ix + ck).toFixed(2)} ${(iy + cr).toFixed(2)} ${(ix + cr).toFixed(2)} ${(iy + ck).toFixed(2)} ${(ix + cr).toFixed(2)} ${iy.toFixed(2)} c ${(ix + cr).toFixed(2)} ${(iy - ck).toFixed(2)} ${(ix + ck).toFixed(2)} ${(iy - cr).toFixed(2)} ${ix.toFixed(2)} ${(iy - cr).toFixed(2)} c ${(ix - ck).toFixed(2)} ${(iy - cr).toFixed(2)} ${(ix - cr).toFixed(2)} ${(iy - ck).toFixed(2)} ${(ix - cr).toFixed(2)} ${iy.toFixed(2)} c ${(ix - cr).toFixed(2)} ${(iy + ck).toFixed(2)} ${(ix - ck).toFixed(2)} ${(iy + cr).toFixed(2)} ${ix.toFixed(2)} ${(iy + cr).toFixed(2)} c f`);
    cmds.push(`${rgb('#0052B4')} RG 1.8 w ${(ix).toFixed(2)} ${(iy + 2.9).toFixed(2)} m ${(ix).toFixed(2)} ${(iy - 0.8).toFixed(2)} l S`);
    cmds.push(`${rgb('#0052B4')} rg ${(ix - 0.9).toFixed(2)} ${(iy - 3.6).toFixed(2)} 1.8 1.8 re f`);
  }
  cmds.push('Q');
  cmds.push(`BT /F2 11.5 Tf ${rgb('#FFFFFF')} rg ${(x + 30).toFixed(2)} ${(y + 7.2).toFixed(2)} Td (${pdfEscape(label)}) Tj ET`);
}

function drawTableRows(cmds, x, topY, w, rows, labelColW = 195) {
  const rowPadY = 4.8;
  const lineH = 11.4;
  let y = topY;

  const prepared = rows.map(r => {
    const valLines = r.isAmount ? [''] : wrapText(r.value, 56);
    const rh = Math.max(19, valLines.length * lineH + rowPadY * 2 - 1);
    return { ...r, valLines, rh };
  });
  const totalH = prepared.reduce((s, r) => s + r.rh, 0);

  // Outer card background (very light blue tint + blue border)
  cmds.push(`q ${rgb('#EEF6FF')} rg ${rgb('#8AB4E8')} RG 0.8 w ${roundRectPath(x, topY - totalH, w, totalH, 5)} B Q`);

  prepared.forEach((r, idx) => {
    const rowTop = y;
    const rowBot = y - r.rh;
    // Zebra alternate
    if (idx % 2 === 0) {
      cmds.push(`q ${rgb('#DCEBFB')} rg ${(x + 0.8).toFixed(2)} ${(rowBot + 0.5).toFixed(2)} ${(w - 1.6).toFixed(2)} ${(r.rh - 1).toFixed(2)} re f Q`);
    }
    if (idx > 0) {
      cmds.push(`q ${rgb('#A7C8EE')} RG 0.6 w ${x.toFixed(2)} ${rowTop.toFixed(2)} m ${(x + w).toFixed(2)} ${rowTop.toFixed(2)} l S Q`);
    }
    // Label
    cmds.push(`BT /F2 9.4 Tf ${rgb('#101828')} rg ${(x + 12).toFixed(2)} ${(rowTop - 12.2).toFixed(2)} Td (${pdfEscape(r.label)}) Tj ET`);

    // Value
    if (r.isAmount) {
      drawRupeeText(cmds, r.amount, x + labelColW, rowTop - 12.8, 9.8, 'F2', '#101828');
    } else {
      r.valLines.forEach((ln, li) => {
        cmds.push(`BT /F1 9.4 Tf ${rgb('#1D2939')} rg ${(x + labelColW).toFixed(2)} ${(rowTop - 12.2 - li * lineH).toFixed(2)} Td (${pdfEscape(ln)}) Tj ET`);
      });
    }
    y = rowBot;
  });

  return topY - totalH;
}

function approxWidth(text, fontSize, isBold = false) {
  const s = safePdfText(text);
  let units = 0;
  for (const ch of s) {
    if ('ilIj.,:;|! '.includes(ch)) units += 0.28;
    else if ('MW@%'.includes(ch)) units += 0.86;
    else if (ch >= 'A' && ch <= 'Z') units += isBold ? 0.68 : 0.63;
    else units += isBold ? 0.54 : 0.49;
  }
  return units * fontSize;
}

/* --------------------------------------------------------------------------
   Main Generator — Returns Buffer containing complete A4 PDF
   -------------------------------------------------------------------------- */
function generateBookingConfirmationPdf(data) {
  const logo = loadKaystaLogoForPdf();
  const cmds = [];

  // Crisp white page background
  cmds.push(`q 1 1 1 rg 0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)} re f Q`);

  const marginX = 32;
  const contentW = PAGE_W - marginX * 2;
  let curY = PAGE_H - 22;

  // 1. Centered Golden KAYSTA Logo
  if (logo) {
    const lw = 54;
    const lh = lw * (logo.height / logo.width);
    const lx = (PAGE_W - lw) / 2;
    const ly = curY - lh;
    cmds.push(`q ${lw.toFixed(2)} 0 0 ${lh.toFixed(2)} ${lx.toFixed(2)} ${ly.toFixed(2)} cm /ImLogo Do Q`);
    curY = ly - 8;
  } else {
    cmds.push(`q ${rgb('#FFC400')} RG 2.2 w 297.6 ${(curY - 24).toFixed(2)} 22 0 c S Q`);
    curY -= 40;
  }

  // 2. Hotel Name (blue bold), Title, Subtitle
  const hotelName = String(data.hotelName || 'KAYSTA Property').toUpperCase();
  const hotelFs = hotelName.length > 34 ? 13.5 : 17.5;
  const hw = approxWidth(hotelName, hotelFs, true);
  cmds.push(`BT /F2 ${hotelFs} Tf ${rgb('#0052B4')} rg ${Math.max(marginX, (PAGE_W - hw) / 2).toFixed(2)} ${(curY - 11).toFixed(2)} Td (${pdfEscape(hotelName)}) Tj ET`);
  curY -= 26;

  const isCancelled = String(data.status || '').toUpperCase() === 'CANCELLED';
  const mainTitle = isCancelled ? 'BOOKING CANCELLATION SUMMARY' : 'BOOKING CONFIRMATION';
  const mtFs = isCancelled ? 16 : 19.5;
  const mtw = approxWidth(mainTitle, mtFs, true);
  cmds.push(`BT /F2 ${mtFs} Tf ${rgb('#0A0A0A')} rg ${Math.max(marginX, (PAGE_W - mtw) / 2).toFixed(2)} ${(curY - 6).toFixed(2)} Td (${pdfEscape(mainTitle)}) Tj ET`);
  curY -= 18;

  const subTitle = isCancelled
    ? 'This booking has been cancelled and is no longer active.'
    : 'Thank you! Your booking has been received.';
  const stw = approxWidth(subTitle, 10.2, false);
  cmds.push(`BT /F3 10.2 Tf ${rgb('#222222')} rg ${Math.max(marginX, (PAGE_W - stw) / 2).toFixed(2)} ${(curY - 3).toFixed(2)} Td (${pdfEscape(subTitle)}) Tj ET`);
  curY -= 15;

  // 3. Split Status Bar: BOOKING ID | BOOKING STATUS (never shows CONFIRMED if cancelled!)
  const barH = 38;
  const barY = curY - barH;
  const halfW = contentW / 2;
  const statusUpper = String(data.status || 'PENDING').toUpperCase();
  let stBg = '#FEF3C7', stFg = '#92400E', badgeCol = '#D97706';
  if (statusUpper === 'CONFIRMED' || statusUpper === 'COMPLETED' || statusUpper === 'CHECKED_IN' || statusUpper === 'CHECKED_OUT') {
    stBg = '#CCF3B8'; stFg = '#0F6B1D'; badgeCol = '#0F7A21';
  } else if (statusUpper === 'CANCELLED' || statusUpper === 'NO_SHOW') {
    stBg = '#FEE2E2'; stFg = '#991B1B'; badgeCol = '#DC2626';
  }

  cmds.push(`q ${rgb('#DCEBFB')} rg ${roundRectPath(marginX, barY, halfW - 1, barH, 4)} f Q`);
  cmds.push(`q ${rgb(stBg)} rg ${roundRectPath(marginX + halfW + 1, barY, halfW - 1, barH, 4)} f Q`);

  cmds.push(`BT /F2 8.5 Tf ${rgb('#00469B')} rg ${(marginX + 12).toFixed(2)} ${(barY + 23).toFixed(2)} Td (BOOKING ID) Tj ET`);
  cmds.push(`BT /F2 11.5 Tf ${rgb('#00469B')} rg ${(marginX + 12).toFixed(2)} ${(barY + 8.5).toFixed(2)} Td (${pdfEscape(data.bookingId || 'Not provided')}) Tj ET`);

  cmds.push(`BT /F2 8.5 Tf ${rgb(stFg)} rg ${(marginX + halfW + 12).toFixed(2)} ${(barY + 23).toFixed(2)} Td (BOOKING STATUS) Tj ET`);
  cmds.push(`BT /F2 11.5 Tf ${rgb(stFg)} rg ${(marginX + halfW + 12).toFixed(2)} ${(barY + 8.5).toFixed(2)} Td (${pdfEscape(statusUpper.replace(/_/g, ' '))}) Tj ET`);

  // Circle badge icon on right of status box
  const bcx = marginX + contentW - 24;
  const bcy = barY + barH / 2;
  const br = 11.5, bk = br * 0.5523;
  cmds.push(`q ${rgb(badgeCol)} rg ${bcx.toFixed(2)} ${(bcy + br).toFixed(2)} m ${(bcx + bk).toFixed(2)} ${(bcy + br).toFixed(2)} ${(bcx + br).toFixed(2)} ${(bcy + bk).toFixed(2)} ${(bcx + br).toFixed(2)} ${bcy.toFixed(2)} c ${(bcx + br).toFixed(2)} ${(bcy - bk).toFixed(2)} ${(bcx + bk).toFixed(2)} ${(bcy - br).toFixed(2)} ${bcx.toFixed(2)} ${(bcy - br).toFixed(2)} c ${(bcx - bk).toFixed(2)} ${(bcy - br).toFixed(2)} ${(bcx - br).toFixed(2)} ${(bcy - bk).toFixed(2)} ${(bcx - br).toFixed(2)} ${bcy.toFixed(2)} c ${(bcx - br).toFixed(2)} ${(bcy + bk).toFixed(2)} ${(bcx - bk).toFixed(2)} ${(bcy + br).toFixed(2)} ${bcx.toFixed(2)} ${(bcy + br).toFixed(2)} c f`);
  cmds.push(`1 1 1 RG 2.2 w 1 J 1 j`);
  if (statusUpper === 'CANCELLED' || statusUpper === 'NO_SHOW') {
    cmds.push(`${(bcx - 4.2).toFixed(2)} ${(bcy - 4.2).toFixed(2)} m ${(bcx + 4.2).toFixed(2)} ${(bcy + 4.2).toFixed(2)} l ${(bcx - 4.2).toFixed(2)} ${(bcy + 4.2).toFixed(2)} m ${(bcx + 4.2).toFixed(2)} ${(bcy - 4.2).toFixed(2)} l S`);
  } else {
    cmds.push(`${(bcx - 5.2).toFixed(2)} ${(bcy - 0.5).toFixed(2)} m ${(bcx - 1.4).toFixed(2)} ${(bcy - 4.4).toFixed(2)} l ${(bcx + 5.5).toFixed(2)} ${(bcy + 4.1).toFixed(2)} l S`);
  }
  cmds.push('Q');
  curY = barY - 10;

  // 4. Customer Information Section
  drawSectionPill(cmds, marginX, curY - 22, 'Customer Information', 'person');
  curY -= 24;
  curY = drawTableRows(cmds, marginX, curY, contentW, [
    { label: 'Customer Name', value: data.guestName || 'Not provided' },
    { label: 'Mobile Number', value: data.phone || 'Not provided' },
    { label: 'Email Address', value: data.email || 'Not provided' },
  ]);
  curY -= 10;

  // 5. Booking Details Section
  drawSectionPill(cmds, marginX, curY - 22, 'Booking Details', 'calendar');
  curY -= 24;
  const stayLabel = `${data.checkIn || 'Not provided'} to ${data.checkOut || 'Not provided'} (${data.totalDays || ((data.nights || 1) + 1)} Days / ${data.nights || 1} Nights)`;
  const occLabel = `${data.adults || 1} Adult(s), ${data.children || 0} Child(ren) | ${data.roomsCount || 1} Room(s)`;
  const bookingDetailRows = [
    { label: 'Hotel / Room Type', value: `${data.hotelName || ''} - ${data.roomName || 'Standard Room'}` },
    { label: 'Booking Date', value: data.bookingDateIst || 'Not provided' },
    { label: 'Booking Time (IST)', value: data.bookingTimeIst || 'Not provided' },
    { label: 'Check-in / Check-out', value: stayLabel },
    { label: 'Hotel Address', value: data.hotelAddress || 'Not provided' },
    { label: 'Guests / Rooms', value: occLabel },
    { label: 'Special Requests', value: data.specialRequests || 'Not provided' },
  ];
  if (isCancelled) {
    bookingDetailRows.push({ label: 'Cancelled On (IST)', value: data.cancelledAtIst || 'Not provided' });
    bookingDetailRows.push({ label: 'Cancellation Reason', value: data.cancellationReason || 'Not provided' });
  }
  curY = drawTableRows(cmds, marginX, curY, contentW, bookingDetailRows);
  curY -= 10;

  // 6. Payment Summary Section (real verified values only!)
  const totalAmt = Number(data.totalAmount || 0);
  const payStatusRaw = String(data.paymentStatus || 'PAY_AT_PROPERTY').toUpperCase();
  const isVerifiedPaid = payStatusRaw === 'PAID';
  const amountPaid = isVerifiedPaid ? totalAmt : 0;
  const balanceDue = isCancelled ? 0 : Math.max(0, totalAmt - amountPaid);
  const payMethodText = payStatusRaw === 'PAID'
    ? 'Online / Verified Paid'
    : payStatusRaw === 'REFUNDED'
      ? 'Refunded'
      : 'Pay at Property / Pending';

  drawSectionPill(cmds, marginX, curY - 22, 'Payment Summary', 'card');
  curY -= 24;
  const payRows = [
    { label: 'Total Amount', isAmount: true, amount: totalAmt },
    { label: 'Amount Paid', isAmount: true, amount: amountPaid },
    { label: 'Balance Due', isAmount: true, amount: balanceDue },
    { label: 'Payment Method / Status', value: payMethodText },
  ];
  if (isCancelled && Number(data.cancellationCharge || 0) >= 0) {
    payRows.push({ label: 'Cancellation Charge', isAmount: true, amount: Number(data.cancellationCharge || 0) });
    payRows.push({ label: 'Refund Amount', isAmount: true, amount: Number(data.refundAmount || 0) });
  }
  curY = drawTableRows(cmds, marginX, curY, contentW, payRows);
  curY -= 10;

  // 7. Important Information Section
  drawSectionPill(cmds, marginX, curY - 22, 'Important Information', 'info');
  curY -= 24;
  const infoLines = [
    '• Please keep this confirmation for your records and present your Booking ID when you arrive.',
    '• Changes or cancellations are subject to the property\'s booking policy.',
    '• For questions or assistance, contact the property using the details below.',
  ];
  const infoBoxH = 48;
  cmds.push(`q ${rgb('#DCEBFB')} rg ${rgb('#8AB4E8')} RG 0.8 w ${roundRectPath(marginX, curY - infoBoxH, contentW, infoBoxH, 5)} B Q`);
  infoLines.forEach((ln, i) => {
    cmds.push(`BT /F1 8.8 Tf ${rgb('#101828')} rg ${(marginX + 14).toFixed(2)} ${(curY - 13.5 - i * 13.5).toFixed(2)} Td (${pdfEscape(ln)}) Tj ET`);
  });
  const infoBottomY = curY - infoBoxH;

  // 8. Footer Callout & Hotel Public Contact Line (strictly below Important Info!)
  const contactY = Math.min(92, infoBottomY - 40);
  const serveText = 'We look forward to serving you!';
  const serveW = approxWidth(serveText, 13, true);
  cmds.push(`BT /F4 13 Tf ${rgb('#004CA3')} rg ${((PAGE_W - serveW) / 2).toFixed(2)} ${(contactY + 20).toFixed(2)} Td (${pdfEscape(serveText)}) Tj ET`);
  cmds.push(`q ${rgb('#0052B4')} RG 1.2 w ${marginX.toFixed(2)} ${(contactY + 24).toFixed(2)} m ${(((PAGE_W - serveW) / 2) - 10).toFixed(2)} ${(contactY + 24).toFixed(2)} l S`);
  cmds.push(`${(((PAGE_W + serveW) / 2) + 10).toFixed(2)} ${(contactY + 24).toFixed(2)} m ${(PAGE_W - marginX).toFixed(2)} ${(contactY + 24).toFixed(2)} l S Q`);

  const contactParts = [
    data.hotelName || 'KAYSTA Property',
    data.hotelAddress || 'Address not provided',
    data.customerCarePhone || 'Phone not provided',
    data.publicBusinessEmail || 'Email not provided',
    data.listingUrl || 'https://kaysta.com',
  ].join('  |  ');
  const cLines = wrapText(contactParts, 102).slice(0, 2);
  cLines.forEach((cl, i) => {
    const cw = approxWidth(cl, 7.9, true);
    cmds.push(`BT /F2 7.9 Tf ${rgb('#1D2939')} rg ${Math.max(20, (PAGE_W - cw) / 2).toFixed(2)} ${(contactY + 5 - i * 10.5).toFixed(2)} Td (${pdfEscape(cl)}) Tj ET`);
  });

  // 9. Signature Sweeping Yellow & Blue Wave Footer
  cmds.push(`q ${rgb('#FFC400')} rg 0 0 m 0 54 l 120 22 370 14 ${PAGE_W.toFixed(2)} 60 c ${PAGE_W.toFixed(2)} 0 l f Q`);
  cmds.push(`q ${rgb('#004CA3')} rg 0 0 m 0 42 l 140 14 390 10 ${PAGE_W.toFixed(2)} 48 c ${PAGE_W.toFixed(2)} 0 l f Q`);
  cmds.push(`q ${rgb('#003A80')} rg 0 0 ${PAGE_W.toFixed(2)} 25 re f Q`);

  const footText1 = '© 2026 KAYSTAGROUPS. All Rights Reserved. Designed & Developed by';
  const footText2 = 'ANU WEB DEVELOPER.';
  const fStart = 122;
  cmds.push(`BT /F1 8.2 Tf ${rgb('#FFFFFF')} rg ${fStart.toFixed(2)} 9.5 Td (${pdfEscape(footText1)}) Tj /F2 8.2 Tf ${rgb('#FFC400')} rg ( ) Tj (${pdfEscape(footText2)}) Tj ET`);

  /* Build PDF Objects */
  const objects = [];
  const addObj = (body) => { objects.push(body); return objects.length; };

  const contentBytes = Buffer.from(cmds.join('\n'), 'latin1');
  const contentCompressed = zlib.deflateSync(contentBytes);

  const font1 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const font2 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const font3 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>');
  const font4 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-BoldOblique /Encoding /WinAnsiEncoding >>');

  let logoRef = null;
  if (logo) {
    const smaskRef = addObj(
      `<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${logo.alphaZlib.length} >>\nstream\n`,
    );
    objects[smaskRef - 1] = Buffer.concat([
      Buffer.from(objects[smaskRef - 1], 'latin1'),
      logo.alphaZlib,
      Buffer.from('\nendstream', 'latin1'),
    ]);
    const imgRef = addObj(
      `<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask ${smaskRef} 0 R /Filter /FlateDecode /Length ${logo.rgbZlib.length} >>\nstream\n`,
    );
    objects[imgRef - 1] = Buffer.concat([
      Buffer.from(objects[imgRef - 1], 'latin1'),
      logo.rgbZlib,
      Buffer.from('\nendstream', 'latin1'),
    ]);
    logoRef = imgRef;
  }

  const contentRef = addObj(
    Buffer.concat([
      Buffer.from(`<< /Filter /FlateDecode /Length ${contentCompressed.length} >>\nstream\n`, 'latin1'),
      contentCompressed,
      Buffer.from('\nendstream', 'latin1'),
    ]),
  );

  const xobjDict = logoRef ? `/XObject << /ImLogo ${logoRef} 0 R >>` : '';
  const pageRef = addObj(
    `<< /Type /Page /Parent ${objects.length + 2} 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R /F3 ${font3} 0 R /F4 ${font4} 0 R >> ${xobjDict} >> /Contents ${contentRef} 0 R >>`,
  );
  const pagesRef = addObj(`<< /Type /Pages /Kids [${pageRef} 0 R] /Count 1 >>`);
  const catalogRef = addObj(`<< /Type /Catalog /Pages ${pagesRef} 0 R >>`);

  const parts = [Buffer.from('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n', 'binary')];
  const offsets = [0];
  let bytePos = parts[0].length;

  objects.forEach((obj, idx) => {
    offsets.push(bytePos);
    const head = Buffer.from(`${idx + 1} 0 obj\n`, 'latin1');
    const bodyBuf = Buffer.isBuffer(obj) ? obj : Buffer.from(obj, 'latin1');
    const tail = Buffer.from('\nendobj\n', 'latin1');
    parts.push(head, bodyBuf, tail);
    bytePos += head.length + bodyBuf.length + tail.length;
  });

  const xrefPos = bytePos;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogRef} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  parts.push(Buffer.from(xref + trailer, 'latin1'));

  return Buffer.concat(parts);
}

module.exports = { generateBookingConfirmationPdf };
