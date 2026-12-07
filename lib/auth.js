import { timingSafeEqual } from 'crypto';

// Perbandingan string yang tidak bocor lewat waktu respons.
export const safeEqual = (a, b) => {
    const left = Buffer.from(String(a ?? ''));
    const right = Buffer.from(String(b ?? ''));
    return left.length === right.length && timingSafeEqual(left, right);
};

// Semua endpoint dashboard wajib PIN. Jika DASHBOARD_PIN belum diatur, akses ditolak (fail closed).
export const checkPin = (req, res) => {
    const dashboardPin = process.env.DASHBOARD_PIN;
    if (!dashboardPin) {
        res.status(500).json({ error: 'DASHBOARD_PIN belum diatur di Vercel Env.' });
        return false;
    }
    if (!safeEqual(req.headers['x-dashboard-pin'], dashboardPin)) {
        res.status(401).json({ error: 'Unauthorized', message: 'PIN salah atau kosong.' });
        return false;
    }
    return true;
};
