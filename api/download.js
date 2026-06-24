export default function handler(req, res) {
  const buffer = Buffer.alloc(5 * 1024 * 1024, '0');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(buffer);
}
