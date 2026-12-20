import crypto from "crypto";
import type express from "express";

export function requestQueryToSearchParams(
  query: express.Request["query"],
): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(query || {})) {
    if (typeof val === "string") {
      params.set(key, val);
    } else if (Array.isArray(val) && typeof val[0] === "string") {
      params.set(key, val[0]);
    }
  }
  return params;
}

export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxKeys = 5000;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  allow(ip: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const key = ip || "unknown";

    const existing = this.hits.get(key);
    const recent = existing ? existing.filter((t) => t > cutoff) : [];

    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - now) / 1000),
      );
      return { allowed: false, retryAfterSec };
    }

    recent.push(now);
    if (this.hits.has(key)) {
      this.hits.delete(key);
    } else if (this.hits.size >= this.maxKeys) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey !== undefined) this.hits.delete(oldestKey);
    }
    this.hits.set(key, recent);
    return { allowed: true, retryAfterSec: 0 };
  }
}

export function constantTimeTokenMatch(
  provided: string,
  expected: string,
): boolean {
  if (!provided || !expected) return false;
  const h1 = crypto.createHash("sha256").update(provided).digest();
  const h2 = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(h1, h2);
}

export function getClientIp(req: express.Request): string {
  // Rely on Express's trust-proxy-resolved req.ip instead of raw spoofable X-Forwarded-For
  return req.ip || req.socket?.remoteAddress || "unknown";
}
