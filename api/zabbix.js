export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  // Ambil PIN Rahasia dari Vercel Environment Variables
  const DASHBOARD_PIN = process.env.DASHBOARD_PIN;
  
  // Baca PIN yang dikirim oleh Frontend Dashboard (melalui Headers)
  const clientPin = req.headers['x-dashboard-pin'];

  // Jika PIN diset di Vercel, tetapi PIN yang dimasukkan user tidak cocok/kosong, tolak akses!
  if (DASHBOARD_PIN && clientPin !== DASHBOARD_PIN) {
    return res.status(401).json({ error: 'Unauthorized', message: 'PIN Salah atau Kosong!' });
  }
  
  // Mengambil pengaturan kredensial dari Vercel Environment Variables
  const ZABBIX_URL = process.env.ZABBIX_URL; 
  const ZABBIX_TOKEN = process.env.ZABBIX_TOKEN; 

  if (!ZABBIX_URL) {
    return res.status(500).json({ error: 'URL Zabbix belum diatur di Vercel Env.' });
  }

  if (!ZABBIX_TOKEN) {
    return res.status(500).json({ error: 'Token Zabbix belum diatur di Vercel Env.' });
  }

  const headers = {
    'Content-Type': 'application/json-rpc',
    'Authorization': `Bearer ${ZABBIX_TOKEN}`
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

  try {
    // 1. Mengambil Active Problems (Trigger/Alert merah)
    const triggerRes = await fetch(ZABBIX_URL, {
      method: 'POST', headers: headers,
      body: JSON.stringify({
        jsonrpc: "2.0", method: "trigger.get",
        params: { 
          output: ["description", "priority"], 
          filter: { value: 1 }, 
          sortfield: "priority", 
          sortorder: "DESC", 
          skipDependent: true 
        },
        id: 1
      })
    });
    const triggerData = await readZabbixResponse(triggerRes, 'Ambil trigger');

    // 2. Mengambil Status Up/Down CCTV dan Router (Hosts)
    const hostRes = await fetch(ZABBIX_URL, {
      method: 'POST', headers: headers,
      body: JSON.stringify({
        jsonrpc: "2.0", method: "host.get",
        params: { output: ["host", "name", "available", "error"] },
        id: 2
      })
    });
    const hostData = await readZabbixResponse(hostRes, 'Ambil host');

    // 3. Mengambil Nilai Metrik Performa Terkini (Suhu, Ping, CPU, Memory)
    const metricRes = await fetch(ZABBIX_URL, {
      method: 'POST', headers: headers,
      body: JSON.stringify({
        jsonrpc: "2.0", method: "item.get",
        params: {
          output: ["name", "lastvalue", "units"],
          selectHosts: ["name"], 
          search: { name: ["CPU", "Temperature", "Uptime (hardware)", "ICMP response time", "Memory", "Interface ether1-UPLINK INDIBIZ(Telkom): Bits received", "Interface ether1-UPLINK INDIBIZ(Telkom): Bits sent", "Interface ether2-UPLINK UTAMA(Data Buana Nusantara): Bits received", "Interface ether2-UPLINK UTAMA(Data Buana Nusantara): Bits sent", "Interface ether3 -WebHosting(): Bits received", "Interface ether3 -WebHosting(): Bits sent", "Interface ether4-Toko&Marketing(): Bits received", "Interface ether4-Toko&Marketing(): Bits sent", "Interface ether5(nass): Bits received", "Interface ether5(nass): Bits sent", "Interface ether6-TO MESS PUTRI(): Bits received", "Interface ether6-TO MESS PUTRI(): Bits sent", "Interface ether7-TO Meeting Kantin(): Bits received", "Interface ether7-TO Meeting Kantin(): Bits sent", "Interface vlan-wifi(): Bits received", "Interface vlan-wifi(): Bits sent", "Interface [101]-vlan-CCTV-01(): Bits received", "Interface [101]-vlan-CCTV-01(): Bits sent", "Interface [111]-vlan-CCTV-11(): Bits received", "Interface [111]-vlan-CCTV-11(): Bits sent", "Interface [120] vlan-WIFI.ID(): Bits received", "Interface [120] vlan-WIFI.ID(): Bits sent", "Interface [161]-vlan-PC(): Bits received", "Interface [161]-vlan-PC(): Bits sent", "Interface nas(): Bits received", "Interface nas(): Bits sent"] },
          searchByAny: true,
          filter: { status: 0 }, // Hanya sensor aktif
          limit: 100 
        },
        id: 3
      })
    });
    const metricData = await readZabbixResponse(metricRes, 'Ambil metrik');

    // Mengembalikan JSON gabungan ke Dashboard Frontend
    res.status(200).json({
      status: 'success',
      active_issues: triggerData.result || [],
      devices: hostData.result || [],
      metrics: metricData.result || []
    });

  } catch (error) {
    res.status(500).json({ error: 'Gagal terhubung ke Zabbix API', details: error.message });
  }
}
