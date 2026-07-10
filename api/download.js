export default function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const requestedMb = Number.parseInt(req.query?.mb || '20', 10);
  const sizeMb = Math.min(Math.max(Number.isFinite(requestedMb) ? requestedMb : 20, 1), 50);
  const buffer = Buffer.alloc(sizeMb * 1024 * 1024, '0');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', buffer.length);
  res.status(200).send(buffer);
}
