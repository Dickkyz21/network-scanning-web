export default async function handler(req, res) {
    const ZABBIX_URL = process.env.ZABBIX_URL; 
    const ZABBIX_TOKEN = process.env.ZABBIX_TOKEN;
    const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
    const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

    if (!ZABBIX_TOKEN || !TELEGRAM_TOKEN || !CHAT_ID) {
        return res.status(500).json({ error: 'Environment variables belum lengkap.' });
    }

    const headers = { 'Content-Type': 'application/json-rpc', 'Authorization': `Bearer ${ZABBIX_TOKEN}` };

    // --- Fungsi Helper Pembersih Nama ---
    function cleanName(name) {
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
    }

    // --- Fungsi Format Traffic & Kondisi Jaringan ---
    function formatTrafficStr(valRaw) {
        if (valRaw === 0) return '0.00 Mbps';
        if (valRaw < 1000000) return (valRaw/1000).toFixed(1) + ' Kbps';
        return (valRaw/1000000).toFixed(2) + ' Mbps';
    }
    
    function getCondition(rx, tx) {
        if (rx === 0 && tx === 0) return '🔴 MATI';
        if (rx < 1000000 && tx < 1000000) return '🟠 IDLE';
        return '🟢 NORMAL';
    }

    try {
        // 1. Tarik Data dari Zabbix API (Sama dengan format zabbix.js)
        const [triggerRes, metricRes] = await Promise.all([
            fetch(ZABBIX_URL, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: "2.0", method: "trigger.get", params: { output: ["description"], filter: { value: 1 }, sortfield: "priority", sortorder: "DESC", skipDependent: true }, id: 1 }) }),
            fetch(ZABBIX_URL, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: "2.0", method: "item.get", params: { output: ["name", "lastvalue", "units"], selectHosts: ["name"], searchByAny: true, search: { name: ["CPU", "Temperature", "Uptime (hardware)", "ICMP response time", "Memory", "Interface ether1", "Interface ether2", "Interface ether3", "Interface ether4", "Interface ether5", "Interface ether6", "Interface ether7", "vlan-wifi", "vlan-CCTV", "vlan-WIFI.ID", "vlan-PC", "Interface nas"] }, filter: { status: 0 }, limit: 150 }, id: 3 }) })
        ]);

        const triggers = await triggerRes.json();
        const metrics = await metricRes.json();
        
        let activeAlerts = triggers.result || [];
        
        // Penampung Data
        let systemInfo = { uptime: 'N/A', cpu: 'N/A', ram: 'N/A', temp: 'N/A' };
        let trafficGroups = {};
        let pingList = [];
        let cctvTotal = 0, cctvOnline = 0, offlineCCTVNames = [];

        // 2. Parsing Data
        (metrics.result || []).forEach(item => {
            let val = parseFloat(item.lastvalue);
            let unit = item.units || '';
            const nameOriginal = item.name;
            const hostName = item.hosts[0]?.name || '';
            const cName = cleanName(nameOriginal);

            // A. Uptime Hardware
            if (nameOriginal.toLowerCase().includes('uptime')) {
                let d = Math.floor(val / 86400), h = Math.floor((val % 86400) / 3600), m = Math.floor((val % 3600) / 60);
                systemInfo.uptime = `${d}h ${h}j ${m}m`;
                return;
            }

            // B. CCTV Status (Berdasarkan ICMP/Ping)
            if (hostName.toLowerCase().includes('cctv') && nameOriginal.includes("ICMP")) {
                cctvTotal++;
                if (val > 0) { cctvOnline++; } else { offlineCCTVNames.push(hostName.replace(/cctv\s*[-_]?\s*/i, '').toUpperCase()); }
                return;
            }

            // C. Traffic Interfaces (Bits)
            if (cName.includes('Rx') || cName.includes('Tx')) {
                let baseName = cName.replace(' Rx', '').replace(' Tx', '').trim();
                let bitValue = (nameOriginal.includes("Bits") || unit === 'bps') ? val : val; 
                
                if (!trafficGroups[baseName]) trafficGroups[baseName] = { rxRaw: 0, txRaw: 0 };
                if (cName.includes('Rx')) trafficGroups[baseName].rxRaw = bitValue;
                if (cName.includes('Tx')) trafficGroups[baseName].txRaw = bitValue;
            }
            // D. System Resource
            else if (cName.includes('TEMPERATURE') || cName.includes('RAM') || cName.includes('CPU')) {
                if (unit === 'B') { val = (val / 1048576).toFixed(0) + ' MB'; } 
                else if (unit === '%' || unit === 'C' || unit === '°C') { val = val.toFixed(1) + (unit==='%'?' %':' °C'); }
                
                if (cName.includes('CPU')) systemInfo.cpu = val;
                if (cName.includes('RAM USAGE')) systemInfo.ram = val;
                if (cName.includes('TEMPERATURE')) systemInfo.temp = val;
            }
            // E. Ping Non-CCTV (Access Point, dsb)
            else if (nameOriginal.includes('Ping') || nameOriginal.includes('ICMP')) {
                pingList.push({ name: hostName, val: val });
            }
        });

        // 3. Merakit Pesan (Menggunakan parse_mode: HTML untuk menghindari error Markdown)
        let msg = `<b>📊 DAFFI IT - LAPORAN KONDISI JARINGAN</b>\n\n`;

        // ALERT
        msg += `<b>🚨 ALERT SISTEM (${activeAlerts.length})</b>\n`;
        if (activeAlerts.length === 0) { msg += `✅ Semua sistem normal tanpa kendala.\n\n`; } 
        else { activeAlerts.forEach(a => msg += `• ❌ ${a.description}\n`); msg += `\n`; }

        // MIKROTIK
        msg += `<b>🖥️ STATUS MIKROTIK</b>\n`;
        msg += `⏱ Uptime : <code>${systemInfo.uptime}</code>\n`;
        msg += `🌡 Suhu   : <code>${systemInfo.temp}</code>\n`;
        msg += `🧠 CPU    : <code>${systemInfo.cpu}</code>\n`;
        msg += `💾 RAM    : <code>${systemInfo.ram}</code>\n\n`;

        // UPLINK & LOCAL TRAFFIC
        let uplinkTxt = '', localTxt = '';
        for (const [tName, tData] of Object.entries(trafficGroups)) {
            let cond = getCondition(tData.rxRaw, tData.txRaw);
            let str = `• <b>${tName}</b> [${cond}]\n  ⬇️ <code>${formatTrafficStr(tData.rxRaw)}</code> | ⬆️ <code>${formatTrafficStr(tData.txRaw)}</code>\n`;
            
            if (tName === 'INDIBIZ' || tName === 'OMN') { uplinkTxt += str; } else { localTxt += str; }
        }
        msg += `<b>🌐 JARINGAN UPLINK (ISP)</b>\n${uplinkTxt || 'Data tidak tersedia\n'}\n`;
        msg += `<b>🖧 JARINGAN LOKAL & VLAN</b>\n${localTxt || 'Data tidak tersedia\n'}\n`;

        // PING PERANGKAT
        msg += `<b>📡 LATENSI PERANGKAT (NON-CCTV)</b>\n`;
        if (pingList.length === 0) { msg += `Data tidak tersedia\n\n`; }
        else {
            pingList.forEach(p => {
                let ms = p.val * 1000;
                msg += `• ${p.name}: ` + (ms > 0 ? `<code>${ms.toFixed(1)} ms</code>\n` : `🔴 <b>RTO / OFFLINE</b>\n`);
            });
            msg += `\n`;
        }

        // CCTV STATUS
        msg += `<b>📹 STATUS CCTV (${cctvOnline}/${cctvTotal} ONLINE)</b>\n`;
        if (offlineCCTVNames.length > 0) { msg += `⚠️ <b>OFFLINE:</b> ${offlineCCTVNames.join(', ')}\n`; } 
        else { msg += `✅ Seluruh CCTV terpantau hidup dan responsif.\n`; }

        // 4. Kirim ke Telegram API
        const tgUrl = `https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`;
        await fetch(tgUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: CHAT_ID, text: msg, parse_mode: 'HTML' })
        });

        res.status(200).json({ success: true, message: 'Laporan Detail berhasil dikirim ke Telegram.' });
    } catch (error) {
        res.status(500).json({ error: 'Gagal membuat laporan telegram', details: error.message });
    }
}
