import { resolve4 } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

/**
 * The only way this app opens an address that a customer or a website chose. Public IPv4 only,
 * ports 80 and 443, DNS checked and pinned to the connection on every hop, size and time limits.
 * Adapted from MTK Codex safe-fetch.ts; adds plain http, status codes, POST and typed failures.
 */
/** dns_missing: the name does not exist. no_address: it exists, without an IPv4 address. dns: the name service gave no answer. */
export type FetchProblem = 'address' | 'private' | 'dns_missing' | 'no_address' | 'dns' | 'certificate' | 'timeout' | 'too_big' | 'redirects' | 'network';
export class SafeFetchError extends Error {
  constructor(readonly problem: FetchProblem, message: string, /** The host it happened at, which after a redirect is not the one asked for. */ readonly host: string | null = null) {
    super(message);
  }
}

export function publicIPv4(ip: string): boolean {
  if (isIP(ip) !== 4) return false;
  const [a, b, c] = ip.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 88 && c === 99) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113));
}

export function publicUrl(raw: string, allowHttp = false): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError('address', 'That is not a web address.');
  }
  const secure = url.protocol === 'https:';
  if ((!secure && !(allowHttp && url.protocol === 'http:')) || url.username || url.password || url.port || isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.') || url.hostname.endsWith('.') || /\.(localhost|local|internal|lan|home|test|invalid|example)$/i.test(url.hostname)) {
    throw new SafeFetchError('address', allowHttp ? 'Only public websites can be opened.' : 'Only public https:// addresses can be used.');
  }
  url.hash = '';
  return url;
}

export type SafePage = { url: string; status: number; body: string; headers: Record<string, string>; redirects: number };
export type SafeFetchOptions = { allowHttp?: boolean; maxBytes?: number; timeoutMs?: number; userAgent?: string; method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string };
export type SafeFetch = (raw: string, options?: SafeFetchOptions) => Promise<SafePage>;

const CERT = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|ALTNAME/;

export const safeFetch: SafeFetch = async (raw, options = {}) => {
  const deadline = Date.now() + (options.timeoutMs ?? 10_000);
  const maxBytes = options.maxBytes ?? 1_500_000;
  let current = raw;
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    const url = publicUrl(current, options.allowHttp);
    const left = () => deadline - Date.now();
    if (left() <= 0) throw new SafeFetchError('timeout', 'The website took too long.');
    let timer: NodeJS.Timeout | undefined;
    const addresses = await Promise.race([
      resolve4(url.hostname),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new SafeFetchError('timeout', 'The website took too long.')), left());
      }),
    ])
      .catch((error: NodeJS.ErrnoException) => {
        if (error instanceof SafeFetchError) throw error;
        throw new SafeFetchError(error.code === 'ENOTFOUND' ? 'dns_missing' : error.code === 'ENODATA' ? 'no_address' : 'dns', 'The web address could not be looked up.', url.hostname);
      })
      .finally(() => clearTimeout(timer));
    if (!addresses.length || addresses.some((ip) => !publicIPv4(ip))) throw new SafeFetchError('private', 'The web address is not public.');
    if (left() <= 0) throw new SafeFetchError('timeout', 'The website took too long.');

    const page = await new Promise<SafePage>((resolve, reject) => {
      const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
      const req = send(
        url,
        {
          method: options.method ?? 'GET',
          agent: false,
          family: 4,
          lookup: (_host, opts, callback) => (opts.all ? (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: addresses[0], family: 4 }]) : callback(null, addresses[0], 4)),
          headers: { Accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.5', 'Accept-Encoding': 'identity', 'User-Agent': options.userAgent ?? 'MTKProspect/1.0', ...(options.body ? { 'Content-Length': String(Buffer.byteLength(options.body)) } : {}), ...options.headers },
        },
        (res) => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : v;
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) req.destroy(new SafeFetchError('too_big', 'The page is too large.'));
            else chunks.push(chunk);
          });
          res.on('error', reject);
          res.on('end', () => resolve({ url: url.href, status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), headers, redirects }));
        },
      );
      const stop = setTimeout(() => req.destroy(new SafeFetchError('timeout', 'The website took too long.')), left());
      req.on('close', () => clearTimeout(stop));
      req.on('error', (error: NodeJS.ErrnoException) => reject(error instanceof SafeFetchError ? error : new SafeFetchError(CERT.test(error.code ?? '') ? 'certificate' : 'network', 'The website could not be reached.')));
      req.end(options.body);
    });
    // A POST is never repeated at another address.
    if (![301, 302, 303, 307, 308].includes(page.status) || !page.headers.location || options.method === 'POST') return page;
    try {
      current = new URL(page.headers.location, url).href;
    } catch {
      throw new SafeFetchError('redirects', 'The website redirects to a broken address.');
    }
  }
  throw new SafeFetchError('redirects', 'The website redirects too many times.');
};
