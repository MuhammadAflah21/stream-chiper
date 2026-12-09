/**
 * Optimized GF(2) Right-Shift LFSR & Stream Cipher Core Engine.
 * Pure, DOM-free module using integer bitmask shifting and bit-folding parity.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const engine = factory();
    module.exports = engine;
    if (typeof require !== 'undefined' && require.main === module) {
      const assert = require('assert');
      const res = engine.verifyStandardTestCase();
      const pt = engine.textToBinaryStream('HI');
      const sim = engine.runSimulation(pt.fullBitStream, '1001', [1, 0], { mode: 'encrypt' });
      const expectedRegs = [
        '1100', '0110', '1011', '0101', '1010', '1101', '1110', '1111',
        '0111', '0011', '0001', '1000', '0100', '0010', '1001', '1100'
      ];
      const expectedKs = [1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 0, 0, 0, 1];
      sim.history.forEach((h, i) => {
        assert.strictEqual(h.registerAfter.join(''), expectedRegs[i]);
        assert.strictEqual(h.keystreamBit, expectedKs[i]);
      });
      assert.strictEqual(engine.validateLFSRConfig(4, '0000', [1, 0]).code, 'ALL_ZERO_SEED');
      assert.strictEqual(engine.validateLFSRConfig(4, '1001', []).code, 'NO_TAPS');
      assert.strictEqual(engine.normalizeSeedLength('1001', 8).length, 8);
      assert.strictEqual(engine.hexToBinaryStream('D2B').valid, false);
      assert.strictEqual(engine.binaryStringToStream('01001').valid, false);
      console.log('CORE ENGINE SELF-CHECK PASS:', JSON.stringify(res));
    }
  } else {
    root.LFSRCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PRIMITIVE_PRESETS = Object.freeze({
    3: { name: '3-bit (x³ + x + 1)', polynomial: 'x³ + x + 1', taps: [1, 0], maxPeriod: 7 },
    4: { name: '4-bit (x⁴ + x + 1)', polynomial: 'x⁴ + x + 1', taps: [1, 0], maxPeriod: 15 },
    5: { name: '5-bit (x⁵ + x² + 1)', polynomial: 'x⁵ + x² + 1', taps: [2, 0], maxPeriod: 31 },
    6: { name: '6-bit (x⁶ + x + 1)', polynomial: 'x⁶ + x + 1', taps: [1, 0], maxPeriod: 63 },
    7: { name: '7-bit (x⁷ + x + 1)', polynomial: 'x⁷ + x + 1', taps: [1, 0], maxPeriod: 127 },
    8: { name: '8-bit (x⁸ + x⁴ + x³ + x² + 1)', polynomial: 'x⁸ + x⁴ + x³ + x² + 1', taps: [4, 3, 2, 0], maxPeriod: 255 },
    9: { name: '9-bit (x⁹ + x⁴ + 1)', polynomial: 'x⁹ + x⁴ + 1', taps: [4, 0], maxPeriod: 511 },
    10: { name: '10-bit (x¹⁰ + x³ + 1)', polynomial: 'x¹⁰ + x³ + 1', taps: [3, 0], maxPeriod: 1023 },
    11: { name: '11-bit (x¹¹ + x² + 1)', polynomial: 'x¹¹ + x² + 1', taps: [2, 0], maxPeriod: 2047 },
    12: { name: '12-bit (x¹² + x⁶ + x⁴ + x + 1)', polynomial: 'x¹² + x⁶ + x⁴ + x + 1', taps: [6, 4, 1, 0], maxPeriod: 4095 },
    13: { name: '13-bit (x¹³ + x⁴ + x³ + x + 1)', polynomial: 'x¹³ + x⁴ + x³ + x + 1', taps: [4, 3, 1, 0], maxPeriod: 8191 },
    14: { name: '14-bit (x¹⁴ + x⁵ + x³ + x + 1)', polynomial: 'x¹⁴ + x⁵ + x³ + x + 1', taps: [5, 3, 1, 0], maxPeriod: 16383 },
    15: { name: '15-bit (x¹⁵ + x + 1)', polynomial: 'x¹⁵ + x + 1', taps: [1, 0], maxPeriod: 32767 },
    16: { name: '16-bit (x¹⁶ + x⁵ + x³ + x² + 1)', polynomial: 'x¹⁶ + x⁵ + x³ + x² + 1', taps: [5, 3, 2, 0], maxPeriod: 65535 }
  });

  function computeParity16(x) {
    x ^= x >>> 8;
    x ^= x >>> 4;
    x ^= x >>> 2;
    x ^= x >>> 1;
    return x & 1;
  }

  function intToBitArray(value, n) {
    const bits = new Array(n);
    for (let i = 0; i < n; i++) {
      bits[i] = (value >>> (n - 1 - i)) & 1;
    }
    return bits;
  }

  function bitArrayToInt(bitArray) {
    let val = 0;
    for (let i = 0; i < bitArray.length; i++) {
      val = (val << 1) | (bitArray[i] & 1);
    }
    return val;
  }

  function tapsToMask(tapIndices) {
    let mask = 0;
    for (let i = 0; i < tapIndices.length; i++) {
      mask |= 1 << tapIndices[i];
    }
    return mask;
  }

  function formatDisplayChar(byte) {
    if (byte === 32) return '␣';
    if (byte >= 33 && byte <= 126) return String.fromCharCode(byte);
    const controls = { 0: 'NUL', 9: 'TAB', 10: 'LF', 13: 'CR', 127: 'DEL' };
    return controls[byte] || '0x' + byte.toString(16).toUpperCase().padStart(2, '0');
  }

  function buildMappingsFromBytes(bytes) {
    const charMappings = new Array(bytes.length);
    const fullBitStream = new Uint8Array(bytes.length * 8);

    for (let idx = 0; idx < bytes.length; idx++) {
      const byte = bytes[idx];
      const bits = new Array(8);
      const base = idx * 8;
      for (let b = 0; b < 8; b++) {
        const bit = (byte >>> (7 - b)) & 1;
        bits[b] = bit;
        fullBitStream[base + b] = bit;
      }
      charMappings[idx] = {
        index: idx,
        char: formatDisplayChar(byte),
        rawChar: byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : '·',
        decimal: byte,
        hex: byte.toString(16).toUpperCase().padStart(2, '0'),
        binary: byte.toString(2).padStart(8, '0'),
        bits,
        startBitIndex: base
      };
    }

    return { bytes, charMappings, fullBitStream };
  }

  function textToBinaryStream(plaintext) {
    const str = String(plaintext ?? '');
    const bytes =
      typeof TextEncoder !== 'undefined'
        ? Array.from(new TextEncoder().encode(str))
        : Array.from(str).map((ch) => ch.charCodeAt(0) & 0xff);
    return buildMappingsFromBytes(bytes);
  }

  function hexToBinaryStream(hexInput) {
    const cleaned = String(hexInput ?? '').replace(/\s+/g, '').toUpperCase();
    if (!cleaned) {
      return { valid: false, error: 'Hex kosong', charMappings: [], fullBitStream: new Uint8Array(0) };
    }
    if (!/^[0-9A-F]+$/.test(cleaned)) {
      return { valid: false, error: 'Hanya 0-9 / A-F', charMappings: [], fullBitStream: new Uint8Array(0) };
    }
    if (cleaned.length % 2 !== 0) {
      return { valid: false, error: `Digit Hex harus genap (${cleaned.length})`, charMappings: [], fullBitStream: new Uint8Array(0) };
    }
    const bytes = new Array(cleaned.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
    }
    return { valid: true, error: null, ...buildMappingsFromBytes(bytes) };
  }

  function binaryStringToStream(binInput) {
    const cleaned = String(binInput ?? '').replace(/\s+/g, '');
    if (!cleaned) {
      return { valid: false, error: 'Biner kosong', charMappings: [], fullBitStream: new Uint8Array(0) };
    }
    if (!/^[01]+$/.test(cleaned)) {
      return { valid: false, error: 'Hanya 0 dan 1', charMappings: [], fullBitStream: new Uint8Array(0) };
    }
    if (cleaned.length % 8 !== 0) {
      return { valid: false, error: `Biner harus kelipatan 8-bit (${cleaned.length})`, charMappings: [], fullBitStream: new Uint8Array(0) };
    }
    const bytes = new Array(cleaned.length / 8);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(cleaned.slice(i * 8, i * 8 + 8), 2);
    }
    return { valid: true, error: null, ...buildMappingsFromBytes(bytes) };
  }

  function bitsToHex(bitArray, separator = ' ') {
    if (!bitArray || bitArray.length === 0) return '';
    const hexBytes = [];
    for (let i = 0; i < bitArray.length; i += 8) {
      let byteVal = 0;
      for (let b = 0; b < 8; b++) {
        const bit = i + b < bitArray.length ? bitArray[i + b] & 1 : 0;
        byteVal = (byteVal << 1) | bit;
      }
      hexBytes.push(byteVal.toString(16).toUpperCase().padStart(2, '0'));
    }
    return hexBytes.join(separator);
  }

  function bitsToBinaryGrouped(bitArray, separator = ' ') {
    if (!bitArray || bitArray.length === 0) return '';
    const groups = [];
    for (let i = 0; i < bitArray.length; i += 8) {
      let chunk = '';
      const end = Math.min(bitArray.length, i + 8);
      for (let b = i; b < end; b++) chunk += bitArray[b];
      groups.push(chunk);
    }
    return groups.join(separator);
  }

  function bitsToText(bitArray) {
    if (!bitArray || bitArray.length === 0) {
      return { rawText: '', safeText: '', hasNonPrintable: false, bytes: [] };
    }
    const byteCount = Math.floor(bitArray.length / 8);
    const bytes = new Uint8Array(byteCount);
    let hasNonPrintable = false;
    let safeText = '';

    for (let i = 0; i < byteCount; i++) {
      let val = 0;
      const base = i * 8;
      for (let b = 0; b < 8; b++) {
        val = (val << 1) | (bitArray[base + b] & 1);
      }
      bytes[i] = val;
      if (val >= 32 && val <= 126) {
        safeText += String.fromCharCode(val);
      } else {
        hasNonPrintable = true;
        safeText += '·';
      }
    }

    let rawText = '';
    if (typeof TextDecoder !== 'undefined') {
      try {
        rawText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      } catch (_e) {
        rawText = String.fromCharCode(...bytes);
      }
    } else {
      rawText = String.fromCharCode(...bytes);
    }

    return { rawText, safeText, hasNonPrintable, bytes: Array.from(bytes) };
  }

  function validateLFSRConfig(n, seedStr, tapIndices) {
    const regLen = Number(n);
    if (!Number.isInteger(regLen) || regLen < 3 || regLen > 16) {
      return { valid: false, code: 'INVALID_N', error: 'n harus 3..16' };
    }
    const cleanedSeed = String(seedStr ?? '').trim();
    if (!/^[01]+$/.test(cleanedSeed)) {
      return { valid: false, code: 'INVALID_SEED_CHARS', error: 'Seed hanya 0/1' };
    }
    if (cleanedSeed.length !== regLen) {
      return { valid: false, code: 'INVALID_SEED_LENGTH', error: `Seed wajib ${regLen} bit (${cleanedSeed.length})` };
    }
    if (/^0+$/.test(cleanedSeed)) {
      return { valid: false, code: 'ALL_ZERO_SEED', error: 'Seed all-zero (000..0) dilarang' };
    }
    if (!Array.isArray(tapIndices) || tapIndices.length === 0) {
      return { valid: false, code: 'NO_TAPS', error: 'Pilih minimal 1 tap' };
    }
    if (!tapIndices.every((t) => Number.isInteger(t) && t >= 0 && t < regLen)) {
      return { valid: false, code: 'OUT_OF_RANGE_TAP', error: `Tap harus 0..${regLen - 1}` };
    }
    return { valid: true, code: 'OK', error: null };
  }

  function generateRandomSeed(n) {
    const len = Math.max(3, Math.min(16, Number(n) || 4));
    const maxVal = (1 << len) - 1;
    const randVal = 1 + Math.floor(Math.random() * maxVal);
    return randVal.toString(2).padStart(len, '0');
  }

  function normalizeSeedLength(seedStr, targetN) {
    const n = Math.max(3, Math.min(16, Number(targetN) || 4));
    let cleaned = String(seedStr ?? '').replace(/[^01]/g, '');
    if (cleaned.length > n) {
      cleaned = cleaned.slice(0, n);
    } else if (cleaned.length < n) {
      while (cleaned.length < n) {
        cleaned += cleaned.length % 2 === 0 ? '1' : '0';
      }
    }
    if (/^0+$/.test(cleaned)) {
      cleaned = '1' + '0'.repeat(Math.max(0, n - 2)) + '1';
    }
    return cleaned;
  }

  function formatTapEquation(tapIndices) {
    if (!Array.isArray(tapIndices) || tapIndices.length === 0) return 'b_new = ∅';
    const sorted = [...tapIndices].sort((a, b) => b - a);
    return 'b_new = ' + sorted.map((t) => `b${t}`).join(' ⊕ ');
  }

  function formatPolynomial(n, tapIndices) {
    if (!Array.isArray(tapIndices) || tapIndices.length === 0) return `P(x) = x^${n}`;
    const sorted = [...tapIndices].sort((a, b) => b - a);
    const terms = [`x^${n}`];
    for (let i = 0; i < sorted.length; i++) {
      const t = sorted[i];
      if (t === 0) terms.push('1');
      else if (t === 1) terms.push('x');
      else terms.push(`x^${t}`);
    }
    return 'P(x) = ' + terms.join(' + ');
  }

  function stepLFSR(currentRegister, tapIndices) {
    const n = currentRegister.length;
    const sortedTaps = [...tapIndices].sort((a, b) => b - a);
    const regInt = bitArrayToInt(currentRegister);
    const tapMask = tapsToMask(sortedTaps);

    const outputBit = regInt & 1;
    const feedbackBit = computeParity16(regInt & tapMask);
    const nextRegInt = (regInt >>> 1) | (feedbackBit << (n - 1));

    const tapValues = sortedTaps.map((tapPos) => ({
      tapPos,
      arrayIdx: n - 1 - tapPos,
      bitVal: (regInt >>> tapPos) & 1
    }));

    return {
      previousRegister: intToBitArray(regInt, n),
      outputBit,
      tapValues,
      feedbackBit,
      nextRegister: intToBitArray(nextRegInt, n)
    };
  }

  function runSimulation(inputBits, seedBits, tapIndices, options = {}) {
    const mode = options.mode === 'decrypt' ? 'decrypt' : 'encrypt';
    const seedArray = Array.isArray(seedBits)
      ? seedBits.map((v) => Number(v) & 1)
      : String(seedBits).trim().split('').map((v) => Number(v) & 1);

    const n = seedArray.length;
    const sortedTaps = [...tapIndices].sort((a, b) => b - a);
    const tapMask = tapsToMask(sortedTaps);
    const total = inputBits.length;

    let regInt = bitArrayToInt(seedArray);
    const history = new Array(total);
    const keystreamBits = new Uint8Array(total);
    const outputBits = new Uint8Array(total);

    // O(1) integer state table for cycle detection without string allocation
    const seenAtClock = new Int32Array(1 << n);
    seenAtClock.fill(-1);
    seenAtClock[regInt] = 0;

    let periodCycleDetected = false;
    let firstRepeatClock = null;
    let cycleLength = null;

    for (let clock = 0; clock < total; clock++) {
      const prevRegInt = regInt;
      const kBit = prevRegInt & 1;
      const feedbackBit = computeParity16(prevRegInt & tapMask);
      const nextRegInt = (prevRegInt >>> 1) | (feedbackBit << (n - 1));
      const inBit = inputBits[clock] & 1;
      const outBit = inBit ^ kBit;

      keystreamBits[clock] = kBit;
      outputBits[clock] = outBit;

      let stateRepeatedThisClock = false;
      if (seenAtClock[nextRegInt] !== -1) {
        stateRepeatedThisClock = true;
        if (!periodCycleDetected) {
          periodCycleDetected = true;
          firstRepeatClock = clock + 1;
          cycleLength = clock + 1 - seenAtClock[nextRegInt];
        }
      } else {
        seenAtClock[nextRegInt] = clock + 1;
      }

      const tapDetails = new Array(sortedTaps.length);
      const formulaParts = new Array(sortedTaps.length);
      for (let t = 0; t < sortedTaps.length; t++) {
        const tapPos = sortedTaps[t];
        const bitVal = (prevRegInt >>> tapPos) & 1;
        tapDetails[t] = { tapPos, arrayIdx: n - 1 - tapPos, bitVal };
        formulaParts[t] = `b${tapPos}(${bitVal})`;
      }

      history[clock] = {
        clockNumber: clock + 1,
        bitIndex: clock,
        byteIndex: clock >>> 3,
        bitInByteIndex: clock & 7,
        registerBefore: intToBitArray(prevRegInt, n),
        registerAfter: intToBitArray(nextRegInt, n),
        tapDetails,
        feedbackBit,
        keystreamBit: kBit,
        inputBit: inBit,
        xorResultBit: outBit,
        tapExpansion: `${formulaParts.join(' ⊕ ')} = ${feedbackBit}`,
        stateRepeatedThisClock
      };

      regInt = nextRegInt;
    }

    return {
      mode,
      n,
      seedBits: seedArray,
      tapIndices: sortedTaps,
      totalClocks: total,
      history,
      keystreamBits,
      outputBits,
      keystreamHex: bitsToHex(keystreamBits, ' '),
      outputHex: bitsToHex(outputBits, ' '),
      outputBinaryGrouped: bitsToBinaryGrouped(outputBits, ' '),
      keystreamBinaryGrouped: bitsToBinaryGrouped(keystreamBits, ' '),
      decodedOutput: bitsToText(outputBits),
      periodInfo: {
        theoreticalMaxPeriod: (1 << n) - 1,
        periodCycleDetected,
        firstRepeatClock,
        cycleLength
      }
    };
  }

  function verifyStandardTestCase() {
    const pt = textToBinaryStream('HI');
    const enc = runSimulation(pt.fullBitStream, '1001', [1, 0], { mode: 'encrypt' });
    const decStream = hexToBinaryStream(enc.outputHex);
    const dec = runSimulation(decStream.fullBitStream, '1001', [1, 0], { mode: 'decrypt' });

    const actualPtBits = bitsToBinaryGrouped(pt.fullBitStream, ' ');
    const passed =
      actualPtBits === '01001000 01001001' &&
      enc.keystreamHex === '9A F1' &&
      enc.outputHex === 'D2 B8' &&
      dec.decodedOutput.rawText === 'HI';

    if (!passed) {
      throw new Error(`LFSR Self-Check Failed: KS=${enc.keystreamHex}, CT=${enc.outputHex}, DEC=${dec.decodedOutput.rawText}`);
    }

    return {
      passed,
      plaintext: 'HI',
      plaintextBits: actualPtBits,
      keystreamHex: enc.keystreamHex,
      ciphertextHex: enc.outputHex,
      decryptedText: dec.decodedOutput.rawText
    };
  }

  return {
    PRIMITIVE_PRESETS,
    formatDisplayChar,
    textToBinaryStream,
    hexToBinaryStream,
    binaryStringToStream,
    bitsToHex,
    bitsToBinaryGrouped,
    bitsToText,
    validateLFSRConfig,
    generateRandomSeed,
    normalizeSeedLength,
    formatTapEquation,
    formatPolynomial,
    stepLFSR,
    runSimulation,
    verifyStandardTestCase
  };
});
