// Helper bersama untuk endpoint /api/* (Zabbix JSON-RPC & pemetaan nama metrik).

export const severityMap = {
    0: 'Not classified',
    1: 'Information',
    2: 'Warning',
    3: 'Average',
    4: 'High',
    5: 'Disaster'
};

export const readZabbixResponse = async (response, label) => {
    if (!response.ok) {
        throw new Error(`${label} gagal: HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (payload.error) {
        throw new Error(payload.error.data || payload.error.message || `${label} gagal.`);
    }

    return payload;
};

// Memanggil satu method Zabbix JSON-RPC dan mengembalikan `result`-nya.
export const zabbixCall = async (method, params, id = 1) => {
    const url = process.env.ZABBIX_URL;
    const token = process.env.ZABBIX_TOKEN;
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json-rpc',
            'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ jsonrpc: '2.0', method, params, id })
    });
    const payload = await readZabbixResponse(response, `Zabbix ${method}`);
    return payload.result ?? [];
};

// Mengubah nama item MikroTik menjadi label ringkas (mis. "INDIBIZ Rx", "TEMPERATURE").
// Mengembalikan nama asli jika tidak ada aturan yang cocok.
export const cleanName = (name) => {
    const n = String(name || '').toUpperCase();
    if (n.includes('ETHER1')) return n.includes('RECEIVED') ? 'INDIBIZ Rx' : 'INDIBIZ Tx';
    if (n.includes('ETHER2')) return n.includes('RECEIVED') ? 'OMN Rx' : 'OMN Tx';
    if (n.includes('ETHER3')) return n.includes('RECEIVED') ? 'WEBHOSTING Rx' : 'WEBHOSTING Tx';
    if (n.includes('ETHER4')) return n.includes('RECEIVED') ? 'TOKO/MKT Rx' : 'TOKO/MKT Tx';
    if (n.includes('ETHER5')) return n.includes('RECEIVED') ? 'NASS Rx' : 'NASS Tx';
    if (n.includes('ETHER6')) return n.includes('RECEIVED') ? 'MESS PUTRI Rx' : 'MESS PUTRI Tx';
    if (n.includes('ETHER7')) return n.includes('RECEIVED') ? 'Meeting Kantin Rx' : 'Meeting Kantin Tx';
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

// Memecah teks laporan menjadi beberapa pesan agar tidak melewati batas 4096 karakter Telegram.
// Dipecah per baris; setiap baris dianggap berdiri sendiri (tag HTML tertutup dalam baris yang sama).
export const splitTelegramMessage = (text, limit = 3900) => {
    const lines = String(text || '').split('\n');
    const parts = [];
    let current = '';

    for (const line of lines) {
        const piece = line.length > limit ? line.slice(0, limit) : line;
        const next = current ? `${current}\n${piece}` : piece;
        if (next.length > limit) {
            if (current) parts.push(current);
            current = piece;
        } else {
            current = next;
        }
    }

    if (current) parts.push(current);
    return parts;
};
