const TRAFFIC_IDLE_THRESHOLD_BPS = 1000000;
const HIGH_LATENCY_MS = 250;

const severityMap = {
    0: 'Not classified',
    1: 'Information',
    2: 'Warning',
    3: 'Average',
    4: 'High',
    5: 'Disaster'
};

const segmentRules = [
    { segment: 'UPLINK INDIBIZ', keywords: ['ETHER1', 'INDIBIZ', 'TELKOM'] },
    { segment: 'UPLINK OMN', keywords: ['ETHER2', 'OMN', 'DATA BUANA', 'UTAMA'] },
    { segment: 'WEBHOSTING', keywords: ['ETHER3', 'WEBHOSTING'] },
    { segment: 'TOKO/MARKETING', keywords: ['ETHER4', 'TOKO', 'MARKETING'] },
    { segment: 'NASS', keywords: ['ETHER5', 'NASS'] },
    { segment: 'MESS PUTRI', keywords: ['ETHER6', 'MESS PUTRI'] },
    { segment: 'RUMAH ATAS/MEETING', keywords: ['ETHER7', 'RMH ATAS', 'MEETING', 'KANTIN'] },
    { segment: 'VLAN WIFI', keywords: ['VLAN-WIFI()', 'VLAN WIFI'] },
    { segment: 'VLAN CCTV-01', keywords: ['CCTV-01', '[101]'] },
    { segment: 'VLAN CCTV-11', keywords: ['CCTV-11', '[111]'] },
    { segment: 'VLAN WIFI.ID', keywords: ['WIFI.ID', '[120]'] },
    { segment: 'VLAN PC', keywords: ['VLAN-PC', 'VLAN PC', '[161]'] },
    { segment: 'NAS', keywords: ['INTERFACE NAS', 'NAS()'] },
    { segment: 'CCTV', keywords: ['CCTV'] },
    { segment: 'MIKROTIK RESOURCE', keywords: ['CPU', 'MEMORY', 'RAM', 'TEMPERATURE', 'SUHU', 'UPTIME'] },
    { segment: 'LATENSI/ICMP', keywords: ['ICMP', 'PING', 'UNREACHABLE', 'RTO'] }
];

const escapeTelegramHtml = (value) => String(value ?? '').replace(/[&<>]/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;'
}[char]));

const cleanName = (name) => {
    const n = String(name || '').toUpperCase();
    if (n.includes('ETHER1')) return n.includes('RECEIVED') ? 'INDIBIZ Rx' : 'INDIBIZ Tx';
    if (n.includes('ETHER2')) return n.includes('RECEIVED') ? 'OMN Rx' : 'OMN Tx';
    if (n.includes('ETHER3')) return n.includes('RECEIVED') ? 'WEBHOSTING Rx' : 'WEBHOSTING Tx';
    if (n.includes('ETHER4')) return n.includes('RECEIVED') ? 'TOKO/MKT Rx' : 'TOKO/MKT Tx';
    if (n.includes('ETHER5')) return n.includes('RECEIVED') ? 'NASS Rx' : 'NASS Tx';
    if (n.includes('ETHER6')) return n.includes('RECEIVED') ? 'MESS PUTRI Rx' : 'MESS PUTRI Tx';
    if (n.includes('ETHER7')) return n.includes('RECEIVED') ? 'RMH ATAS Rx' : 'RMH ATAS Tx';
    if (n.includes('VLAN-WIFI()')) return n.includes('RECEIVED') ? 'WIFI Rx' : 'WIFI Tx';
    if (n.includes('VLAN-CCTV')) return n.includes('01') ? (n.includes('RECEIVED') ? 'VLAN CCTV-01 Rx' : 'VLAN CCTV-01 Tx') : (n.includes('RECEIVED') ? 'VLAN CCTV-11 Rx' : 'VLAN CCTV-11 Tx');
    if (n.includes('VLAN-WIFI.ID')) return n.includes('RECEIVED') ? 'WIFI.ID Rx' : 'WIFI.ID Tx';
    if (n.includes('VLAN-PC')) return n.includes('RECEIVED') ? 'VLAN PC Rx' : 'VLAN PC Tx';
    if (n.includes('INTERFACE NAS')) return n.includes('RECEIVED') ? 'NAS Rx' : 'NAS Tx';
    if (n.includes('TEMPERATURE') || n.includes('SUHU')) return 'TEMPERATURE';
    if (n.includes('MEMORY')) return n.includes('TOTAL') ? 'TOTAL RAM' : (n.includes('USED') ? 'USED RAM' : 'RAM USAGE');
    if (n.includes('CPU UTILIZATION')) return `CPU CORE ${String(name).split(':')[0]}`;
    return name;
};

const classifySegment = (...values) => {
    const text = values.filter(Boolean).join(' ').toUpperCase();
    const matched = segmentRules.find((rule) => rule.keywords.some((keyword) => text.includes(keyword)));
    return matched?.segment || 'UMUM / BELUM TERKLASIFIKASI';
};

const formatTrafficStr = (valRaw) => {
    if (!Number.isFinite(valRaw) || valRaw <= 0) return '0.00 Mbps';
    if (valRaw < 1000000) return `${(valRaw / 1000).toFixed(1)} Kbps`;
    return `${(valRaw / 1000000).toFixed(2)} Mbps`;
};

const formatSince = (lastchange) => {
    const timestamp = Number.parseInt(lastchange || '0', 10);
    if (!timestamp) return 'N/A';
    return new Date(timestamp * 1000).toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        dateStyle: 'medium',
        timeStyle: 'short'
    });
};

const getCondition = (rx, tx) => {
    if (rx === 0 && tx === 0) return 'MATI';
    if (rx < TRAFFIC_IDLE_THRESHOLD_BPS && tx < TRAFFIC_IDLE_THRESHOLD_BPS) return 'IDLE';
    return 'NORMAL';
};

const readZabbixResponse = async (response, label) => {
    if (!response.ok) {
        throw new Error(`${label} gagal: HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (payload.error) {
        throw new Error(payload.error.data || payload.error.message || `${label} gagal.`);
    }

    return payload;
};

const authorizeRequest = (req, res) => {
    if (req.method === 'POST') {
        const dashboardPin = process.env.DASHBOARD_PIN;
        const clientPin = req.headers['x-dashboard-pin'];

        if (dashboardPin && clientPin !== dashboardPin) {
            res.status(401).json({ error: 'Unauthorized', message: 'PIN salah atau kosong.' });
            return false;
        }

        return true;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
        const cronSecret = process.env.CRON_SECRET;
        const authHeader = req.headers.authorization || '';
        const userAgent = req.headers['user-agent'] || '';
        const cronSchedule = req.headers['x-vercel-cron-schedule'];
        const isVercelCron = userAgent.includes('vercel-cron/1.0') && Boolean(cronSchedule);

        if (cronSecret && authHeader !== `Bearer ${cronSecret}` && !isVercelCron) {
            res.status(401).json({ error: 'Unauthorized', message: 'CRON_SECRET tidak cocok.' });
            return false;
        }

        return true;
    }

    res.setHeader('Allow', 'GET, HEAD, POST');
    res.status(405).json({ error: 'Method Not Allowed' });
    return false;
};

export default async function handler(req, res) {
    if (!authorizeRequest(req, res)) return;

    const ZABBIX_URL = process.env.ZABBIX_URL;
    const ZABBIX_TOKEN = process.env.ZABBIX_TOKEN;
    const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
    const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

    const missingEnv = [
        ['ZABBIX_URL', ZABBIX_URL],
        ['ZABBIX_TOKEN', ZABBIX_TOKEN],
        ['TELEGRAM_BOT_TOKEN', TELEGRAM_TOKEN],
        ['TELEGRAM_CHAT_ID', CHAT_ID]
    ].filter(([, value]) => !value).map(([name]) => name);

    if (missingEnv.length > 0) {
        return res.status(500).json({ error: `Environment variables belum lengkap: ${missingEnv.join(', ')}` });
    }

    if (req.method === 'HEAD') {
        return res.status(200).end();
    }

    const headers = {
        'Content-Type': 'application/json-rpc',
        'Authorization': `Bearer ${ZABBIX_TOKEN}`
    };

    try {
        const [triggerRes, metricRes] = await Promise.all([
            fetch(ZABBIX_URL, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    method: 'trigger.get',
                    params: {
                        output: ['description', 'priority', 'lastchange'],
                        selectHosts: ['name', 'host'],
                        selectTags: ['tag', 'value'],
                        filter: { value: 1 },
                        sortfield: 'priority',
                        sortorder: 'DESC',
                        skipDependent: true
                    },
                    id: 1
                })
            }),
            fetch(ZABBIX_URL, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    method: 'item.get',
                    params: {
                        output: ['name', 'lastvalue', 'units'],
                        selectHosts: ['name'],
                        searchByAny: true,
                        search: {
                            name: ['CPU', 'Temperature', 'Uptime', 'ICMP', 'Memory', 'Interface ether1', 'Interface ether2', 'Interface ether3', 'Interface ether4', 'Interface ether5', 'Interface ether6', 'Interface ether7', 'vlan-wifi', 'vlan-CCTV', 'vlan-WIFI.ID', 'vlan-PC', 'Interface nas']
                        },
                        filter: { status: 0 },
                        limit: 150
                    },
                    id: 3
                })
            })
        ]);

        const triggers = await readZabbixResponse(triggerRes, 'Ambil trigger');
        const metrics = await readZabbixResponse(metricRes, 'Ambil metrik');

        const activeAlerts = triggers.result || [];
        const systemInfo = { uptime: 'N/A', cpu: 'N/A', ram: 'N/A', temp: 'N/A' };
        const trafficGroups = {};
        const pingList = [];
        const cctvOffline = [];
        const issueDetails = [];
        let cctvTotal = 0;
        let cctvOnline = 0;

        activeAlerts.forEach((alert) => {
            const hostName = alert.hosts?.[0]?.name || alert.hosts?.[0]?.host || 'N/A';
            const tagText = (alert.tags || []).map((tag) => `${tag.tag}:${tag.value}`).join(' ');
            issueDetails.push({
                level: 'TRIGGER',
                segment: classifySegment(alert.description, hostName, tagText),
                host: hostName,
                title: alert.description,
                detail: `Severity: ${severityMap[alert.priority] || alert.priority || 'N/A'} | Sejak: ${formatSince(alert.lastchange)}`
            });
        });

        (metrics.result || []).forEach((item) => {
            let val = Number.parseFloat(item.lastvalue);
            const unit = item.units || '';
            const nameOriginal = item.name || '';
            const hostName = item.hosts?.[0]?.name || '';
            const cName = cleanName(nameOriginal);

            if (!Number.isFinite(val)) val = 0;

            if (nameOriginal.toLowerCase().includes('uptime')) {
                const d = Math.floor(val / 86400);
                const h = Math.floor((val % 86400) / 3600);
                const m = Math.floor((val % 3600) / 60);
                systemInfo.uptime = `${d}h ${h}j ${m}m`;
                return;
            }

            if (hostName.toLowerCase().includes('cctv') && nameOriginal.toUpperCase().includes('ICMP')) {
                cctvTotal++;
                const cctvName = hostName.replace(/cctv\s*[-_]?\s*/i, '').toUpperCase();
                if (val > 0) {
                    cctvOnline++;
                } else {
                    cctvOffline.push(cctvName);
                    issueDetails.push({
                        level: 'CCTV OFFLINE',
                        segment: classifySegment('CCTV', hostName),
                        host: hostName,
                        title: 'CCTV tidak merespons ICMP',
                        detail: `Segmen CCTV | Nilai ICMP: ${val}`
                    });
                }
                return;
            }

            if (cName.includes('Rx') || cName.includes('Tx')) {
                const baseName = cName.replace(' Rx', '').replace(' Tx', '').trim();
                if (!trafficGroups[baseName]) {
                    trafficGroups[baseName] = {
                        rxRaw: 0,
                        txRaw: 0,
                        sourceNames: [],
                        host: hostName
                    };
                }
                trafficGroups[baseName].sourceNames.push(nameOriginal);
                if (cName.includes('Rx')) trafficGroups[baseName].rxRaw = val;
                if (cName.includes('Tx')) trafficGroups[baseName].txRaw = val;
                return;
            }

            if (cName.includes('TEMPERATURE') || cName.includes('RAM') || cName.includes('CPU')) {
                let formatted = val;
                if (unit === 'B') formatted = `${(val / 1048576).toFixed(0)} MB`;
                else if (unit === '%' || unit === 'C' || unit === '°C') formatted = `${val.toFixed(1)}${unit === '%' ? ' %' : ' °C'}`;

                if (cName.includes('CPU')) systemInfo.cpu = formatted;
                if (cName.includes('RAM USAGE')) systemInfo.ram = formatted;
                if (cName.includes('TEMPERATURE')) systemInfo.temp = formatted;
                return;
            }

            if (nameOriginal.includes('Ping') || nameOriginal.includes('ICMP')) {
                pingList.push({ name: hostName, val, item: nameOriginal });
                if (val <= 0) {
                    issueDetails.push({
                        level: 'PING RTO',
                        segment: classifySegment(nameOriginal, hostName),
                        host: hostName,
                        title: 'Perangkat non-CCTV tidak merespons ping',
                        detail: `Item: ${nameOriginal} | Nilai ICMP: ${val}`
                    });
                } else if (val * 1000 >= HIGH_LATENCY_MS) {
                    issueDetails.push({
                        level: 'LATENSI TINGGI',
                        segment: classifySegment(nameOriginal, hostName),
                        host: hostName,
                        title: 'Latency perangkat melewati ambang batas',
                        detail: `Latency: ${(val * 1000).toFixed(1)} ms | Ambang: ${HIGH_LATENCY_MS} ms`
                    });
                }
            }
        });

        Object.entries(trafficGroups).forEach(([tName, tData]) => {
            const condition = getCondition(tData.rxRaw, tData.txRaw);
            if (condition !== 'NORMAL') {
                issueDetails.push({
                    level: `TRAFFIC ${condition}`,
                    segment: classifySegment(tName, ...tData.sourceNames),
                    host: tData.host || 'Router/MikroTik',
                    title: condition === 'MATI' ? 'Traffic RX/TX 0 bps' : 'Traffic RX/TX sangat rendah',
                    detail: `RX ${formatTrafficStr(tData.rxRaw)} | TX ${formatTrafficStr(tData.txRaw)} | Segmen: ${tName}`
                });
            }
        });

        let msg = '<b>📊 DAFFI IT - LAPORAN KONDISI JARINGAN</b>\n';
        msg += `<code>${escapeTelegramHtml(new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }))} WIB</code>\n\n`;

        msg += `<b>🚨 RINGKASAN PERINGATAN (${issueDetails.length})</b>\n`;
        if (issueDetails.length === 0) {
            msg += '✅ Semua sistem normal tanpa kendala terdeteksi.\n\n';
        } else {
            issueDetails.slice(0, 20).forEach((issue, index) => {
                msg += `${index + 1}. <b>${escapeTelegramHtml(issue.level)}</b> - ${escapeTelegramHtml(issue.segment)}\n`;
                msg += `   Host: <code>${escapeTelegramHtml(issue.host)}</code>\n`;
                msg += `   Masalah: ${escapeTelegramHtml(issue.title)}\n`;
                msg += `   Detail: ${escapeTelegramHtml(issue.detail)}\n`;
            });
            if (issueDetails.length > 20) msg += `   ...dan ${issueDetails.length - 20} peringatan lain.\n`;
            msg += '\n';
        }

        msg += `<b>🖥️ STATUS MIKROTIK</b>\n⏱ Uptime : <code>${escapeTelegramHtml(systemInfo.uptime)}</code>\n🌡 Suhu   : <code>${escapeTelegramHtml(systemInfo.temp)}</code>\n🧠 CPU    : <code>${escapeTelegramHtml(systemInfo.cpu)}</code>\n💾 RAM    : <code>${escapeTelegramHtml(systemInfo.ram)}</code>\n\n`;

        let uplinkTxt = '';
        let localTxt = '';
        Object.entries(trafficGroups).forEach(([tName, tData]) => {
            const cond = getCondition(tData.rxRaw, tData.txRaw);
            const icon = cond === 'NORMAL' ? '🟢' : (cond === 'IDLE' ? '🟠' : '🔴');
            const line = `• <b>${escapeTelegramHtml(tName)}</b> [${icon} ${cond}]\n  ⬇️ <code>${formatTrafficStr(tData.rxRaw)}</code> | ⬆️ <code>${formatTrafficStr(tData.txRaw)}</code>\n`;
            if (tName === 'INDIBIZ' || tName === 'OMN') uplinkTxt += line;
            else localTxt += line;
        });
        msg += `<b>🌐 JARINGAN UPLINK (ISP)</b>\n${uplinkTxt || 'Data tidak tersedia\n'}\n<b>🖧 JARINGAN LOKAL & VLAN</b>\n${localTxt || 'Data tidak tersedia\n'}\n`;

        msg += '<b>📡 LATENSI PERANGKAT (NON-CCTV)</b>\n';
        if (pingList.length === 0) {
            msg += 'Data ping tidak tersedia\n';
        } else {
            pingList.forEach((p) => {
                const ms = p.val * 1000;
                msg += `• ${escapeTelegramHtml(p.name)}: ${ms > 0 ? `<code>${ms.toFixed(1)} ms</code>` : '🔴 <b>RTO / OFFLINE</b>'}\n`;
            });
        }

        msg += `\n<b>📹 STATUS CCTV (${cctvOnline}/${cctvTotal} ONLINE)</b>\n`;
        if (cctvOffline.length > 0) msg += `⚠️ <b>OFFLINE:</b> ${cctvOffline.map(escapeTelegramHtml).join(', ')}\n`;
        else msg += '✅ Seluruh CCTV terpantau hidup dan responsif.\n';

        const telegramRes = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: CHAT_ID,
                text: msg,
                parse_mode: 'HTML',
                disable_web_page_preview: true
            })
        });

        if (!telegramRes.ok) {
            const telegramError = await telegramRes.text();
            throw new Error(`Kirim Telegram gagal: HTTP ${telegramRes.status} - ${telegramError}`);
        }

        res.status(200).json({
            success: true,
            message: 'Laporan detail berhasil dikirim ke Telegram.',
            source: req.method === 'GET' ? 'vercel-cron' : 'manual',
            issues: issueDetails.length
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
}
