import { once } from 'events';

const chunkSize = 128 * 1024;
const testChunk = Buffer.allocUnsafe(chunkSize);

for (let i = 0; i < testChunk.length; i++) {
  testChunk[i] = (i * 31 + 17) & 255;
}

import { checkPin } from '../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  if (!checkPin(req, res)) return;

  const requestUrl = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);
  const requestedMb = Number.parseInt(requestUrl.searchParams.get('mb') || '32', 10);
  const sizeMb = Math.min(Math.max(Number.isFinite(requestedMb) ? requestedMb : 32, 1), 100);
  const totalBytes = sizeMb * 1024 * 1024;

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Length', totalBytes);
  res.setHeader('Content-Encoding', 'identity');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, no-transform');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'HEAD') {
    return res.status(200).end();
  }

  let sent = 0;
  while (sent < totalBytes) {
    const bytesToWrite = Math.min(chunkSize, totalBytes - sent);
    const chunk = bytesToWrite === chunkSize ? testChunk : testChunk.subarray(0, bytesToWrite);
    if (!res.write(chunk)) {
      await once(res, 'drain');
    }
    sent += bytesToWrite;
  }

  res.end();
}
