import zlib from "zlib";
import { promisify } from "util";
import type express from "express";

const gzipPromise = promisify(zlib.gzip);
const brotliPromise = promisify(zlib.brotliCompress);

export function gzipAsync(buf: Buffer, level = 6): Promise<Buffer> {
  return gzipPromise(buf, { level });
}

export function brotliAsync(buf: Buffer, quality = 4): Promise<Buffer> {
  return brotliPromise(buf, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality },
  });
}

export function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch || !etag) return false;
  const stripWeak = (v: string) => v.trim().replace(/^W\//i, "");
  const target = stripWeak(etag);
  return ifNoneMatch
    .split(",")
    .map(stripWeak)
    .some((candidate) => candidate === "*" || candidate === target);
}

export interface PrecompressedBuffers {
  raw?: Buffer;
  gzip?: Buffer;
  brotli?: Buffer;
}

/**
 * Bounded LRU cache for pre-compressed JSON entity detail payloads
 * (`/api/players/:slug`, `/api/challenges/:slug`), automatically invalidated
 * whenever the upstream snapshot ETag changes.
 */
export class CompressedEntityCache {
  private readonly maxEntries: number;
  private snapshotTag = "";
  private readonly cache = new Map<
    string,
    { etag: string; raw: Buffer; gzip?: Buffer; brotli?: Buffer }
  >();

  constructor(maxEntries = 200) {
    this.maxEntries = maxEntries;
  }

  private syncSnapshotTag(tag: string): void {
    if (tag && tag !== this.snapshotTag) {
      this.cache.clear();
      this.snapshotTag = tag;
    }
  }

  get(
    snapshotTag: string,
    key: string,
  ): { etag: string; raw: Buffer; gzip?: Buffer; brotli?: Buffer } | undefined {
    this.syncSnapshotTag(snapshotTag);
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    this.cache.delete(key);
    this.cache.set(key, hit);
    return hit;
  }

  async set(
    snapshotTag: string,
    key: string,
    etag: string,
    json: string,
  ): Promise<{ etag: string; raw: Buffer; gzip?: Buffer; brotli?: Buffer }> {
    this.syncSnapshotTag(snapshotTag);
    const raw = Buffer.from(json, "utf-8");
    let gzip: Buffer | undefined;
    let brotli: Buffer | undefined;
    if (raw.byteLength >= 1024) {
      [gzip, brotli] = await Promise.all([gzipAsync(raw, 6), brotliAsync(raw, 4)]);
    }
    const entry = { etag, raw, gzip, brotli };
    if (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, entry);
    return entry;
  }
}

export async function sendCompressedPayload(
  req: express.Request,
  res: express.Response,
  payload: string | Buffer,
  contentType: string,
  etag: string,
  cacheControl: string,
  precompressed?: PrecompressedBuffers,
): Promise<void> {
  res.setHeader("Vary", "Accept-Encoding");
  res.setHeader("Cache-Control", cacheControl);
  if (etag) {
    res.setHeader("ETag", etag);
    if (etagMatches(req.headers["if-none-match"], etag)) {
      res.status(304).end();
      return;
    }
  }

  const acceptEncoding = String(req.headers["accept-encoding"] || "").toLowerCase();
  res.setHeader("Content-Type", contentType);

  if (acceptEncoding.includes("br") && precompressed?.brotli) {
    res.setHeader("Content-Encoding", "br");
    res.status(200).send(precompressed.brotli);
    return;
  }
  if (acceptEncoding.includes("gzip") && precompressed?.gzip) {
    res.setHeader("Content-Encoding", "gzip");
    res.status(200).send(precompressed.gzip);
    return;
  }

  const rawBuf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf-8");
  if (rawBuf.byteLength >= 1024) {
    if (acceptEncoding.includes("br")) {
      const compressed = await brotliAsync(rawBuf, 4);
      res.setHeader("Content-Encoding", "br");
      res.status(200).send(compressed);
      return;
    }
    if (acceptEncoding.includes("gzip")) {
      const compressed = await gzipAsync(rawBuf, 6);
      res.setHeader("Content-Encoding", "gzip");
      res.status(200).send(compressed);
      return;
    }
  }

  res.status(200).send(rawBuf);
}
