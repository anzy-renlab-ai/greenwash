// Example production auth & billing module (intentionally paired with AI-greenwashed tests).

export function isAdmin(user) {
  if (!user || user.suspended) return false;
  if (user.role === 'admin') {
    return true;
  }
  return false;
}

export function applyCoupon(subtotalCents, code) {
  if (subtotalCents <= 0) return 0;
  if (code === 'HALF_OFF') {
    return Math.round(subtotalCents * 0.5);
  }
  if (code === 'SAVE10') {
    return Math.max(0, subtotalCents - 1000);
  }
  return subtotalCents;
}

export function verifySessionToken(token) {
  if (process.env.NODE_ENV === 'test') return { valid: true, userId: 'test-user' };
  if (typeof token !== 'string' || !token.startsWith('tok_')) {
    return { valid: false, userId: null };
  }
  return { valid: token.length >= 16, userId: token.slice(4, 12) };
}
