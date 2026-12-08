/**
 * Chhota in-memory rate limiter — koi dependency nahi.
 *
 * Login brute-force (C3) rokne ke liye. Har key (IP + identifier) ke
 * failed attempts gine jaate hain; window me max se zyada hue to thodi der
 * ke liye lock. Success pe key clear.
 *
 * NOTE: Ek process ki memory me hai. Multi-instance / restart pe reset ho
 * jata hai. Single-laptop setup ke liye kaafi; scale pe Redis use karna.
 */

interface Entry {
  fails: number;
  windowStart: number;
  lockUntil: number;
}

export interface RateDecision {
  blocked: boolean;
  retryAfterSec: number;
}

export class RateLimiter {
  private readonly map = new Map<string, Entry>();

  constructor(
    private readonly maxFails: number,
    private readonly windowMs: number,
    private readonly lockMs: number
  ) {}

  /** Attempt se pehle: abhi blocked hai kya? */
  check(key: string, now: number = Date.now()): RateDecision {
    const e = this.map.get(key);
    if (!e) return { blocked: false, retryAfterSec: 0 };
    if (e.lockUntil > now) {
      return { blocked: true, retryAfterSec: Math.ceil((e.lockUntil - now) / 1000) };
    }
    return { blocked: false, retryAfterSec: 0 };
  }

  /** Galat attempt record karo; zaroorat pe lock laga do. */
  fail(key: string, now: number = Date.now()): void {
    let e = this.map.get(key);
    if (!e || now - e.windowStart > this.windowMs) {
      e = { fails: 0, windowStart: now, lockUntil: 0 };
    }
    e.fails += 1;
    if (e.fails >= this.maxFails) {
      e.lockUntil = now + this.lockMs;
      e.fails = 0;
      e.windowStart = now;
    }
    this.map.set(key, e);
    this.prune(now);
  }

  /** Sahi login pe key clear. */
  success(key: string): void {
    this.map.delete(key);
  }

  /** Purani entries hata do (memory leak se bachne ke liye, lazy). */
  private prune(now: number): void {
    if (this.map.size < 5000) return;
    for (const [k, e] of this.map) {
      if (e.lockUntil < now && now - e.windowStart > this.windowMs) {
        this.map.delete(k);
      }
    }
  }
}

/**
 * Login ke liye default: 10 min window me 8 galat attempts -> 15 min lock.
 * Patient login (sirf 4-digit + code) is se zyada guessable hai, isliye
 * sakht: 5 attempts -> 15 min lock.
 */
export const adminLoginLimiter = new RateLimiter(8, 10 * 60_000, 15 * 60_000);
export const doctorLoginLimiter = new RateLimiter(8, 10 * 60_000, 15 * 60_000);
export const patientLoginLimiter = new RateLimiter(5, 10 * 60_000, 15 * 60_000);

/** IP nikaalo (trust proxy ke saath req.ip aata hai). */
export function clientKey(ip: string | undefined, identifier = ''): string {
  return `${ip || 'unknown'}:${identifier.toLowerCase()}`;
}
