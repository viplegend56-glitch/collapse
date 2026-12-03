'use strict';
// Tells people's wallets from program accounts. A Solana wallet address is a point on the
// ed25519 curve; an address a program owns (pump.fun's bonding curve, an AMM pool, a locker) is
// made to be off it. So the coin's pool and the like never win a draw, with no list to keep.

const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const P = (1n << 255n) - 19n;
const mod = (a) => { const r = a % P; return r >= 0n ? r : r + P; };
function pow(b, e) { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; } return r; }
const inv = (a) => pow(a, P - 2n);
const D = mod(-121665n * inv(121666n));
const SQRT_M1 = pow(2n, (P - 1n) / 4n);

function b58decode(s) {
  let n = 0n;
  for (const c of String(s)) { const i = ALPHA.indexOf(c); if (i < 0) return null; n = n * 58n + BigInt(i); }
  const out = [];
  while (n > 0n) { out.push(Number(n & 255n)); n >>= 8n; }
  for (const c of String(s)) { if (c === '1') out.push(0); else break; }
  return Uint8Array.from(out.reverse());
}

// RFC 8032 point decoding: true when the 32 bytes are a valid ed25519 public key.
function onCurveBytes(bytes) {
  if (!bytes || bytes.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(bytes[i]);
  const sign = (y >> 255n) & 1n;
  y &= (1n << 255n) - 1n;
  if (y >= P) return false;
  const y2 = (y * y) % P, u = mod(y2 - 1n), v = mod(D * y2 + 1n);
  const v3 = (v * v % P) * v % P, v7 = (v3 * v3 % P) * v % P;
  let x = (u * v3 % P) * pow(u * v7 % P, (P - 5n) / 8n) % P;
  const vx2 = (v * x % P) * x % P;
  if (vx2 !== u) {
    if (vx2 !== mod(-u)) return false;
    x = x * SQRT_M1 % P;
  }
  if (x === 0n && sign === 1n) return false;
  return true;
}

const isWallet = (address) => { const b = b58decode(address); return !!b && b.length === 32 && onCurveBytes(b); };

module.exports = { b58decode, onCurveBytes, isWallet, P, D, pow, mod };
