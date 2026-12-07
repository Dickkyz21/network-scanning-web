import { checkPin } from '../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ message: 'Method Not Allowed' });
  }
  if (!checkPin(req, res)) return;

  const contentLength = Number.parseInt(req.headers['content-length'] || '0', 10);
  let bytes = 0;

  if (Buffer.isBuffer(req.body)) {
    bytes = req.body.length;
  } else if (typeof req.body === 'string') {
    bytes = Buffer.byteLength(req.body);
  } else if (req.body && typeof req.body === 'object') {
    bytes = Buffer.byteLength(JSON.stringify(req.body));
  } else if (req.readable) {
    for await (const chunk of req) {
      bytes += chunk.length;
    }
  }

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    message: 'Upload received successfully',
    bytes: bytes || contentLength || 0
  });
}
