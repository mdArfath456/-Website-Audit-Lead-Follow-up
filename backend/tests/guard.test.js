import { test, expect } from 'vitest';
import { safeFetch, isPublicIp } from '../src/safeFetch.js';
import { extractMetadata } from '../src/audit.js';

test('blocks internal addresses', () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '::ffff:192.168.1.1', 'fd00::1'])
    expect(isPublicIp(ip)).toBe(false);
  expect(isPublicIp('8.8.8.8')).toBe(true);
});

test('rejects bad URLs', async () => {
  for (const url of ['ftp://a.com', 'http://localhost', 'http://[::1]/', 'http://printer.local', 'nope'])
    await expect(safeFetch(url)).rejects.toMatchObject({ status: 400 });
});

test('rejects a redirect to an internal address', async () => {
  const resolve = async () => [{ address: '8.8.8.8', family: 4 }];
  const request = async () => ({ status: 302, headers: { location: 'http://127.0.0.1/' } });
  await expect(safeFetch('http://site.test', { resolve, request })).rejects.toThrow('Blocked destination');
});

test('extracts metadata and returns null when missing', () => {
  const data = extractMetadata('<head><title> Hi </title></head>');
  expect(data.pageTitle).toBe('Hi');
  expect(data.metaDescription).toBeNull();
});
