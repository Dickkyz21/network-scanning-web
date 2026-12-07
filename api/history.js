import { cleanName, zabbixCall } from '../lib/zabbix.js';

// Riwayat 24 jam untuk grafik dashboard.
// Data diambil dari history.get Zabbix lalu dirata-ratakan per bucket 5 menit,
// sehingga setiap series berisi tepat 288 titik (tanpa mengirim ribuan sample mentah).

const WINDOW_SECONDS = 24 * 60 * 60;
const BUCKET_SECONDS = 5 * 60;
const BUCKET_COUNT = WINDOW_SECONDS / BUCKET_SECONDS;

// Filter nama item yang diambil (substring, tidak peka huruf besar/kecil).
const ITEM_SEARCH = ['Bits received', 'Bits sent', 'ICMP response time', 'CPU', 'Memory', 'Temperature'];

// Tipe nilai Zabbix yang didukung: 0 = float, 3 = unsigned integer.
const SUPPORTED_VALUE_TYPES = new Set([0, 3]);

const GROUP_ORDER = ['ETHERNET', 'VLAN', 'CCTV', 'ROUTER', 'LATENSI', 'LAINNYA'];

// Menentukan kelompok, label, dan satuan tampilan untuk satu item Zabbix.
export function describeItem(name, host) {
    const itemName = String(name || '');
    const hostName = String(host || '');

    if (/ICMP/i.test(itemName)) {
        const isCctv = /cctv/i.test(hostName);
        const shortName = isCctv ? hostName.replace(/cctv\s*[-_]?\s*/i, '').toUpperCase() : hostName;
        return {
            group: isCctv ? 'CCTV' : 'LATENSI',
            base: hostName,
            label: isCctv ? `CCTV ${shortName}` : hostName,
            dir: null,
            unit: 'ms',
            scale: 1000 // Zabbix menyimpan response time dalam detik
        };
    }

    if (/Bits (received|sent)/i.test(itemName)) {
        const dir = /received/i.test(itemName) ? 'Rx' : 'Tx';
        const mapped = cleanName(itemName);
        const base = mapped !== itemName
            ? mapped.replace(/\s(Rx|Tx)$/, '')
            : itemName.replace(/^\s*Interface\s+/i, '').split(':')[0].replace(/\(.*?\)/g, '').trim();
        // Traffic VLAN CCTV (mis. [101] / [111]) termasuk grup VLAN; latensi kamera tetap di grup CCTV.
        const isVlan = /vlan/i.test(itemName) || /\[\d+\]/.test(itemName);
        return {
            group: isVlan ? 'VLAN' : 'ETHERNET',
            base,
            label: `${base} ${dir}`,
            dir,
            unit: 'bps',
            scale: 1
        };
    }

    if (/CPU|Memory|Temperature/i.test(itemName)) {
        // "CPU utilization: cpu0" -> "CPU cpu0" (cleanName akan menghasilkan "CPU CORE CPU utilization")
        const cpuLabel = /CPU/i.test(itemName) && itemName.includes(':')
            ? `CPU ${itemName.split(':').pop().trim()}`
            : cleanName(itemName);
        return { group: 'ROUTER', base: cpuLabel, label: cpuLabel, dir: null, unit: null, scale: 1 };
    }

    return { group: 'LAINNYA', base: itemName, label: itemName, dir: null, unit: null, scale: 1 };
}

const authorize = (req, res) => {
    const dashboardPin = process.env.DASHBOARD_PIN;
    const clientPin = req.headers['x-dashboard-pin'];
    if (dashboardPin && clientPin !== dashboardPin) {
        res.status(401).json({ error: 'Unauthorized', message: 'PIN salah atau kosong.' });
        return false;
    }
    return true;
};

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

    if (!authorize(req, res)) return;

    if (!process.env.ZABBIX_URL || !process.env.ZABBIX_TOKEN) {
        return res.status(500).json({ error: 'ZABBIX_URL atau ZABBIX_TOKEN belum diatur di Vercel Env.' });
    }

    if (req.method === 'HEAD') {
        return res.status(200).end();
    }

    try {
        const now = Math.floor(Date.now() / 1000);
        const from = now - WINDOW_SECONDS;

        // 1. Cari item yang relevan beserta host dan tipe nilainya.
        const allItems = await zabbixCall('item.get', {
            output: ['itemid', 'name', 'units', 'value_type'],
            selectHosts: ['name'],
            search: { name: ITEM_SEARCH },
            searchByAny: true,
            filter: { status: 0 },
            limit: 1000
        }, 1);

        const items = allItems.filter((item) => SUPPORTED_VALUE_TYPES.has(Number(item.value_type)));
        const itemById = new Map(items.map((item) => [item.itemid, item]));

        // 2. Ambil history per tipe nilai (history.get butuh parameter tipe yang sama).
        const idsByType = new Map();
        for (const item of items) {
            const type = Number(item.value_type);
            if (!idsByType.has(type)) idsByType.set(type, []);
            idsByType.get(type).push(item.itemid);
        }

        const historyBatches = await Promise.all([...idsByType].map(([type, itemids], index) => zabbixCall('history.get', {
            output: ['itemid', 'clock', 'value'],
            history: type,
            itemids,
            time_from: from,
            time_till: now,
            sortfield: 'clock',
            sortorder: 'ASC'
        }, index + 2)));

        // 3. Rata-rata per bucket 5 menit.
        const buckets = new Map(); // itemid -> { sum: Float64Array, count: Uint32Array }
        for (const rows of historyBatches) {
            for (const row of rows) {
                const value = Number.parseFloat(row.value);
                const clock = Number.parseInt(row.clock, 10);
                if (!Number.isFinite(value) || !Number.isFinite(clock)) continue;

                const index = Math.floor((clock - from) / BUCKET_SECONDS);
                if (index < 0 || index >= BUCKET_COUNT) continue;

                if (!buckets.has(row.itemid)) {
                    buckets.set(row.itemid, {
                        sum: new Float64Array(BUCKET_COUNT),
                        count: new Uint32Array(BUCKET_COUNT)
                    });
                }
                const slot = buckets.get(row.itemid);
                slot.sum[index] += value;
                slot.count[index] += 1;
            }
        }

        // 4. Susun series yang punya data saja.
        const series = [];
        for (const [itemid, slot] of buckets) {
            const item = itemById.get(itemid);
            if (!item) continue;

            const meta = describeItem(item.name, item.hosts?.[0]?.name);
            const values = Array.from(slot.count, (count, index) => {
                if (!count) return null;
                const avg = (slot.sum[index] / count) * meta.scale;
                return Math.round(avg * 100) / 100;
            });

            series.push({
                id: itemid,
                group: meta.group,
                base: meta.base,
                label: meta.label,
                dir: meta.dir,
                unit: meta.unit || item.units || '',
                host: item.hosts?.[0]?.name || '',
                values
            });
        }

        // Nama interface yang sama bisa muncul di lebih dari satu item/host (mis. duplikat template).
        // Hanya satu series per (kelompok, interface, arah) yang ditampilkan: yang datanya paling lengkap.
        const bestByKey = new Map();
        for (const s of series) {
            const key = `${s.group}|${s.base}|${s.dir || s.id}`;
            // Utamakan seri yang benar-benar berisi trafik (nilai > 0); nol penuh dari item duplikat
            // tidak boleh mengalahkan item yang datanya sungguhan. Seri nol tetap dipakai bila tidak ada pilihan lain.
            const active = s.values.reduce((n, v) => n + (v !== null && v > 0 ? 1 : 0), 0);
            const filled = s.values.reduce((n, v) => n + (v === null ? 0 : 1), 0);
            const current = bestByKey.get(key);
            if (!current || active > current.active || (active === current.active && filled > current.filled)) {
                bestByKey.set(key, { series: s, active, filled });
            }
        }
        const uniqueSeries = [...bestByKey.values()].map((entry) => entry.series);
        const duplicatesRemoved = series.length - uniqueSeries.length;

        uniqueSeries.sort((a, b) =>
            GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group)
            || a.base.localeCompare(b.base, 'id')
            || (a.dir || '').localeCompare(b.dir || '')
        );

        res.status(200).json({
            status: 'success',
            from: from * 1000,
            to: now * 1000,
            bucketMinutes: BUCKET_SECONDS / 60,
            times: Array.from({ length: BUCKET_COUNT }, (_, i) => (from + i * BUCKET_SECONDS) * 1000),
            duplicatesRemoved,
            series: uniqueSeries
        });
    } catch (error) {
        res.status(500).json({ error: 'Gagal mengambil history Zabbix', details: error.message });
    }
}
