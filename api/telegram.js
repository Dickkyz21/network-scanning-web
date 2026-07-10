export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const DASHBOARD_PIN = process.env.DASHBOARD_PIN;
    const clientPin = req.headers['x-dashboard-pin'];

    if (DASHBOARD_PIN && clientPin !== DASHBOARD_PIN) {
        return res.status(401).json({ error: 'Unauthorized', message: 'PIN salah atau kosong.' });
    }

    const ZABBIX_URL = process.env.ZABBIX_URL; 
    const ZABBIX_TOKEN = process.env.ZABBIX_TOKEN;
    const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
    const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

    if (!ZABBIX_TOKEN || !TELEGRAM_TOKEN || !CHAT_ID) {
        return res.status(500).json({ error: 'Environment variables belum lengkap.' });
    }

    const headers = { 'Content-Type': 'application/json-rpc', 'Authorization': `Bearer ${ZABBIX_TOKEN}` };

    const escapeTelegramHtml = (value) => String(value ?? '').replace(/[&<>]/g, (char) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;'
    }[char]));

    const cleanName = (name) => {
        let n = name.toUpperCase();
        if (n.includes('ETHER1')) return n.includes('RECEIVED') ? 'INDIBIZ Rx' : 'INDIBIZ Tx';
        if (n.includes('ETHER2')) return n.includes('RECEIVED') ? 'OMN Rx' : 'OMN Tx';
        if (n.includes('ETHER3')) return n.includes('RECEIVED') ? 'WEBHOSTING Rx' : 'WEBHOSTING Tx';
        if (n.includes('ETHER4')) return n.includes('RECEIVED') ? 'TOKO/MKT Rx' : 'TOKO/MKT Tx';
        if (n.includes('ETHER5')) return n.includes('RECEIVED') ? 'NASS Rx' : 'NASS Tx';
        if (n.includes('ETHER6')) return n.includes('RECEIVED') ? 'MESS PUTRI Rx' : 'MESS PUTRI Tx';
        if (n.includes('ETHER7')) return n.includes('RECEIVED') ? 'RMH ATAS Rx' : 'RMH ATAS Tx';
        if (n.includes('VLAN-WIFI()')) return n.includes('RECEIVED') ? 'WIFI Rx' : 'WIFI Tx';
        if (n.includes('VLAN-CCTV')) return n.includes('01') ? (n.includes('RECEIVED')?'VLAN CCTV-01 Rx':'VLAN CCTV-01 Tx') : (n.includes('RECEIVED')?'VLAN CCTV-11 Rx':'VLAN CCTV-11 Tx');
        if (n.includes('VLAN-WIFI.ID')) return n.includes('RECEIVED') ? 'WIFI.ID Rx' : 'WIFI.ID Tx';
        if (n.includes('VLAN-PC')) return n.includes('RECEIVED') ? 'VLAN PC Rx' : 'VLAN PC Tx';
        if (n.includes('INTERFACE NAS')) return n.includes('RECEIVED') ? 'NAS Rx' : 'NAS Tx';
        if (n.includes('TEMPERATURE') || n.includes('SUHU')) return 'TEMPERATURE';
        if (n.includes('MEMORY')) return n.includes('TOTAL') ? 'TOTAL RAM' : (n.includes('USED') ? 'USED RAM' : 'RAM USAGE');
        if (n.includes('CPU UTILIZATION')) return 'CPU CORE ' + name.split(':')[0];
        return name;
    };

    const formatTrafficStr = (valRaw) => {
        if (valRaw === 0) return '0.00 Mbps';
        if (valRaw < 1000000) return (valRaw/1000).toFixed(1) + ' Kbps';
        return (valRaw/1000000).toFixed(2) + ' Mbps';
    };
    
    const getCondition = (rx, tx) => {
        if (rx === 0 && tx === 0) return '🔴 MATI';
        if (rx < 1000000 && tx < 1000000) return '🟠 IDLE';
        return '🟢 NORMAL';
    };

    try {
        const [triggerRes, metricRes] = await Promise.all([
            fetch(ZABBIX_URL, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: "2.0", method: "trigger.get", params: { output: ["description"], filter: { value: 1 }, sortfield: "priority", sortorder: "DESC", skipDependent: true }, id: 1 }) }),
            fetch(ZABBIX_URL, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: "2.0", method: "item.get", params: { output: ["name", "lastvalue", "units"], selectHosts: ["name"], searchByAny: true, search: { name: ["CPU", "Temperature", "Uptime", "ICMP", "Memory", "Interface ether1", "Interface ether2", "Interface ether3", "Interface ether4", "Interface ether5", "Interface ether6", "Interface ether7", "vlan-wifi", "vlan-CCTV", "vlan-WIFI.ID", "vlan-PC", "Interface nas"] }, filter: { status: 0 }, limit: 150 }, id: 3 }) })
        ]);

        if (!triggerRes.ok) throw new Error(`Ambil trigger gagal: HTTP ${triggerRes.status}`);
        if (!metricRes.ok) throw new Error(`Ambil metrik gagal: HTTP ${metricRes.status}`);

        const triggers = await triggerRes.json();
        const metrics = await metricRes.json();

        if (triggers.error) throw new Error(triggers.error.data || triggers.error.message);
        if (metrics.error) throw new Error(metrics.error.data || metrics.error.message);
        
        let activeAlerts = triggers.result || [];
        let systemInfo = { uptime: 'N/A', cpu: 'N/A', ram: 'N/A', temp: 'N/A' };
        let trafficGroups = {};
        let pingList = [];
        let cctvTotal = 0, cctvOnline = 0, offlineCCTVNames = [];

        (metrics.result || []).forEach((item) => {
            let val = parseFloat(item.lastvalue);
            let unit = item.units || '';
            const nameOriginal = item.name;
            const hostName = item.hosts?.[0]?.name || '';
            const cName = cleanName(nameOriginal);

            if (nameOriginal.toLowerCase().includes('uptime')) {
                let d = Math.floor(val / 86400), h = Math.floor((val % 86400) / 3600), m = Math.floor((val % 3600) / 60);
                systemInfo.uptime = `${d}h ${h}j ${m}m`;
                return;
            }

            if (hostName.toLowerCase().includes('cctv') && nameOriginal.includes("ICMP")) {
                cctvTotal++;
                if (val > 0) { cctvOnline++; } else { offlineCCTVNames.push(hostName.replace(/cctv\s*[-_]?\s*/i, '').toUpperCase()); }
                return;
            }

            if (cName.includes('Rx') || cName.includes('Tx')) {
                let baseName = cName.replace(' Rx', '').replace(' Tx', '').trim();
                let bitValue = (nameOriginal.includes("Bits") || unit === 'bps') ? val : val; 
                if (!trafficGroups[baseName]) trafficGroups[baseName] = { rxRaw: 0, txRaw: 0 };
                if (cName.includes('Rx')) trafficGroups[baseName].rxRaw = bitValue;
                if (cName.includes('Tx')) trafficGroups[baseName].txRaw = bitValue;
            }
            else if (cName.includes('TEMPERATURE') || cName.includes('RAM') || cName.includes('CPU')) {
                if (unit === 'B') val = (val / 1048576).toFixed(0) + ' MB'; 
                else if (unit === '%' || unit === 'C' || unit === '°C') val = val.toFixed(1) + (unit==='%'?' %':' °C');
                
                if (cName.includes('CPU')) systemInfo.cpu = val;
                if (cName.includes('RAM USAGE')) systemInfo.ram = val;
                if (cName.includes('TEMPERATURE')) systemInfo.temp = val;
            }
            else if (nameOriginal.includes('Ping') || nameOriginal.includes('ICMP')) {
                pingList.push({ name: hostName, val: val });
            }
        });

        let msg = `<b>📊 DAFFI IT - LAPORAN KONDISI JARINGAN</b>\n\n`;
        msg += `<b>🚨 ALERT SISTEM (${activeAlerts.length})</b>\n`;
        if (activeAlerts.length === 0) msg += `✅ Semua sistem normal tanpa kendala.\n\n`; 
        else { activeAlerts.forEach(a => msg += `• ❌ ${escapeTelegramHtml(a.description)}\n`); msg += `\n`; }

        msg += `<b>🖥️ STATUS MIKROTIK</b>\n⏱ Uptime : <code>${escapeTelegramHtml(systemInfo.uptime)}</code>\n🌡 Suhu   : <code>${escapeTelegramHtml(systemInfo.temp)}</code>\n🧠 CPU    : <code>${escapeTelegramHtml(systemInfo.cpu)}</code>\n💾 RAM    : <code>${escapeTelegramHtml(systemInfo.ram)}</code>\n\n`;

        let uplinkTxt = '', localTxt = '';
        for (const [tName, tData] of Object.entries(trafficGroups)) {
            let cond = getCondition(tData.rxRaw, tData.txRaw);
            let str = `• <b>${escapeTelegramHtml(tName)}</b> [${cond}]\n  ⬇️ <code>${formatTrafficStr(tData.rxRaw)}</code> | ⬆️ <code>${formatTrafficStr(tData.txRaw)}</code>\n`;
            if (tName === 'INDIBIZ' || tName === 'OMN') uplinkTxt += str; else localTxt += str;
        }
        msg += `<b>🌐 JARINGAN UPLINK (ISP)</b>\n${uplinkTxt || 'Data tidak tersedia\n'}\n<b>🖧 JARINGAN LOKAL & VLAN</b>\n${localTxt || 'Data tidak tersedia\n'}\n`;
        msg += `<b>📡 LATENSI PERANGKAT (NON-CCTV)</b>\n`;
        pingList.forEach(p => { let ms = p.val * 1000; msg += `• ${escapeTelegramHtml(p.name)}: ` + (ms > 0 ? `<code>${ms.toFixed(1)} ms</code>\n` : `🔴 <b>RTO / OFFLINE</b>\n`); });
        msg += `\n<b>📹 STATUS CCTV (${cctvOnline}/${cctvTotal} ONLINE)</b>\n`;
        if (offlineCCTVNames.length > 0) msg += `⚠️ <b>OFFLINE:</b> ${offlineCCTVNames.map(escapeTelegramHtml).join(', ')}\n`; 
        else msg += `✅ Seluruh CCTV terpantau hidup dan responsif.\n`;

        const telegramRes = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: CHAT_ID, text: msg, parse_mode: 'HTML' })
        });

        if (!telegramRes.ok) {
            throw new Error(`Kirim Telegram gagal: HTTP ${telegramRes.status}`);
        }

        res.status(200).json({ success: true, message: 'Laporan Detail berhasil dikirim ke Telegram.' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
}
