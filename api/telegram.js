export default async function handler(req, res) {
    const ZABBIX_URL = process.env.ZABBIX_URL; 
    const ZABBIX_TOKEN = process.env.ZABBIX_TOKEN;
    const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
    const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

    if (!ZABBIX_TOKEN || !TELEGRAM_TOKEN || !CHAT_ID) {
        return res.status(500).json({ error: 'Environment variables belum lengkap.' });
    }

    
    const headers = { 'Content-Type': 'application/json-rpc', 'Authorization': `Bearer ${ZABBIX_TOKEN}` };

    try {
        // 1. Ambil Data Zabbix (Alerts, Devices, Metrics)
        const [triggerRes, hostRes, metricRes] = await Promise.all([
            fetch(ZABBIX_URL, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: "2.0", method: "trigger.get", params: { output: ["description"], filter: { value: 1 }, sortfield: "priority", sortorder: "DESC", skipDependent: true }, id: 1 }) }),
            fetch(ZABBIX_URL, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: "2.0", method: "host.get", params: { output: ["name", "available"] }, id: 2 }) }),
            fetch(ZABBIX_URL, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: "2.0", method: "item.get", params: { output: ["name", "lastvalue"], selectHosts: ["name"], searchByAny: true, search: { name: ["Uptime (hardware)", "ICMP response time", "Bits received", "Bits sent"] }, filter: { status: 0 } }, id: 3 }) })
        ]);

        const triggers = await triggerRes.json();
        const hosts = await hostRes.json();
        const metrics = await metricRes.json();

        // 2. Olah Data untuk Laporan
        let activeAlerts = triggers.result || [];
        let uptimeText = "N/A";
        let traffic = { indibizRx: 0, indibizTx: 0, omnRx: 0, omnTx: 0 };
        
        let cctvTotal = 0;
        let cctvOnline = 0;
        let offlineCCTVNames = [];

        // Parsing Metrics
        metrics.result.forEach(item => {
            const name = item.name.toUpperCase();
            const hostName = item.hosts[0].name;
            const val = parseFloat(item.lastvalue);

            if (name.includes('UPTIME')) {
                let d = Math.floor(val / 86400), h = Math.floor((val % 86400) / 3600), m = Math.floor((val % 3600) / 60);
                uptimeText = `${d} Hari ${h} Jam ${m} Menit`;
            }
            
            // Hitung Traffic (Konversi bit ke Mbps)
            if (name.includes('ETHER1') && name.includes('RECEIVED')) traffic.indibizRx = (val / 1000000).toFixed(2);
            if (name.includes('ETHER1') && name.includes('SENT')) traffic.indibizTx = (val / 1000000).toFixed(2);
            if (name.includes('ETHER2') && name.includes('RECEIVED')) traffic.omnRx = (val / 1000000).toFixed(2);
            if (name.includes('ETHER2') && name.includes('SENT')) traffic.omnTx = (val / 1000000).toFixed(2);
            
            // Cek CCTV Ping
            if (hostName.toLowerCase().includes('cctv') && name.includes("ICMP")) {
                cctvTotal++;
                if (val > 0) { cctvOnline++; } else { offlineCCTVNames.push(hostName.replace(/cctv\s*[-_]?\s*/i, '').toUpperCase()); }
            }
        });

        // 3. Format Pesan Telegram
        let message = `📊 *DAFFI IT - HOURLY REPORT* 📊\n`;
        message += `⏱️ *Uptime:* ${uptimeText}\n\n`;

        message += `🔴 *ALERTS (${activeAlerts.length}):*\n`;
        if (activeAlerts.length === 0) { message += `✅ Sistem Normal\n`; } 
        else { activeAlerts.forEach(a => message += `- ${a.description}\n`); }
        
        message += `\n🌐 *UPLINK TRAFFIC:*\n`;
        message += `🔹 *INDIBIZ:* ⬇️ ${traffic.indibizRx} Mbps | ⬆️ ${traffic.indibizTx} Mbps\n`;
        message += `🔹 *OMN:* ⬇️ ${traffic.omnRx} Mbps | ⬆️ ${traffic.omnTx} Mbps\n`;

        message += `\n📹 *STATUS CCTV (${cctvOnline}/${cctvTotal} ONLINE):*\n`;
        if (offlineCCTVNames.length > 0) {
            message += `⚠️ *OFFLINE:* ${offlineCCTVNames.join(', ')}\n`;
        } else {
            message += `✅ Semua CCTV Aktif\n`;
        }

        // 4. Kirim ke Telegram API
        const tgUrl = `https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`;
        await fetch(tgUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: CHAT_ID, text: message, parse_mode: 'Markdown' })
        });

        res.status(200).json({ success: true, message: 'Laporan berhasil dikirim ke Telegram.' });
    } catch (error) {
        res.status(500).json({ error: 'Gagal membuat laporan', details: error.message });
    }
}
