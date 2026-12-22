import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import ipaddr from 'ipaddr.js';

export class FetchError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

export function isPublicIp(ip) {
  if (!ipaddr.isValid(ip)) return false;
  const addr = ipaddr.process(ip);
  if (addr.range() !== 'unicast') return false;
  return addr.kind() === 'ipv4' || addr.match(ipaddr.parseCIDR('2000::/3'));
}

export function parseUrl(input) {
  let url;
  try { url = new URL(input); } catch { throw new FetchError('Invalid URL', 400); }
  const host = url.hostname.replace(/\.$/, '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new FetchError('Only plain HTTP and HTTPS URLs are allowed', 400);
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local'))
    throw new FetchError('Blocked destination', 400);
  return url;
}

async function resolvePublic(url, resolve) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let list;
  if (ipaddr.isValid(host)) list = [{ address: host, family: host.includes(':') ? 6 : 4 }];
  else {
    try { list = await resolve(host, { all: true }); } catch { throw new FetchError('DNS lookup failed'); }
  }
  if (!list.length || !list.every((a) => isPublicIp(a.address))) throw new FetchError('Blocked destination', 400);
  return list[0];
}

function requestPinned(url, pinned) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get(url, {
      agent: false,
      signal: AbortSignal.timeout(9000),
      headers: { accept: 'text/html', 'accept-encoding': 'identity', 'user-agent': 'WebsiteAudit/1.0' },
      lookup: (_h, opts, cb) => (opts.all ? cb(null, [pinned]) : cb(null, pinned.address, pinned.family)),
    }, (res) => {
      const status = res.statusCode;
      const headers = res.headers;
      const isRedirect = [301, 302, 303, 307, 308].includes(status);
      const fail = (message) => { res.destroy(); reject(new FetchError(message)); };
      if (isRedirect) { res.destroy(); return resolve({ status, headers, body: '' }); }
      if (!/text\/html|application\/xhtml\+xml/i.test(headers['content-type'] || '')) return fail('Response is not HTML');
      if (headers['content-encoding'] && headers['content-encoding'] !== 'identity') return fail('Compressed response not supported');
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) return fail('Response is larger than 2 MB');
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ status, headers, body: Buffer.concat(chunks).toString() }));
      res.on('error', () => reject(new FetchError('Connection failed or timed out')));
    });
    req.on('error', () => reject(new FetchError('Connection failed or timed out')));
  });
}

export async function safeFetch(input, { resolve = dns.lookup, request = requestPinned } = {}) {
  let url = parseUrl(input);
  for (let hop = 0; hop <= 5; hop += 1) {
    const pinned = await resolvePublic(url, resolve);
    const res = await request(url, pinned);
    if (![301, 302, 303, 307, 308].includes(res.status)) return { ...res, finalUrl: url.href };
    if (!res.headers.location) throw new FetchError('Redirect without a destination');
    url = parseUrl(new URL(res.headers.location, url).href);
  }
  throw new FetchError('Too many redirects');
}
