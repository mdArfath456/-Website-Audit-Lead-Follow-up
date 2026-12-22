import crypto from 'node:crypto';

const secret = crypto.randomBytes(32);

// Simulator signature only. This is not SkipCash's format.
export const sign = (e) => crypto.createHmac('sha256', secret).update(`${e.reference}|${e.status}|${e.amount}|${e.currency}`).digest('hex');

export function verify(event, signature = '') {
  const a = Buffer.from(sign(event));
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
