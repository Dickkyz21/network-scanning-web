export default async function handler(req, res) {
  // Ambil PIN Rahasia dari Vercel Environment Variables
  const DASHBOARD_PIN = process.env.DASHBOARD_PIN;
  
  // Baca PIN yang dikirim oleh Frontend Dashboard (melalui Headers)
  const clientPin = req.headers['x-dashboard-pin'];

  // Jika PIN diset di Vercel, tetapi PIN yang dimasukkan user tidak cocok/kosong, tolak akses!
  if (DASHBOARD_PIN && clientPin !== DASHBOARD_PIN) {
    return res.status(401).json({ error: 'Unauthorized', message: 'PIN Salah atau Kosong!' });
  }
  
  // Mengambil pengaturan kredensial dari Vercel Environment Variables
  const ZABBIX_URL = process.env.ZABBIX_URL || 'http://31.57.178.154:8080/api_jsonrpc.php'; 
  const ZABBIX_TOKEN = process.env.ZABBIX_TOKEN; 

  if (!ZABBIX_TOKEN) {
    return res.status(500).json({ error: 'Token Zabbix belum diatur di Vercel Env.' });
  }

  const headers = {
    'Content-Type': 'application/json-rpc',
    'Authorization': `Bearer ${ZABBIX_TOKEN}`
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
    const triggerData = await triggerRes.json();
    if (triggerData.error) throw new Error(triggerData.error.data || triggerData.error.message);

    // 2. Mengambil Status Up/Down CCTV dan Router (Hosts)
    const hostRes = await fetch(ZABBIX_URL, {
      method: 'POST', headers: headers,
      body: JSON.stringify({
        jsonrpc: "2.0", method: "host.get",
        params: { output: ["host", "name", "available", "error"] },
        id: 2
      })
    });
    const hostData = await hostRes.json();
    if (hostData.error) throw new Error(hostData.error.data || hostData.error.message);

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
    const metricData = await metricRes.json();
    if (metricData.error) throw new Error(metricData.error.data || metricData.error.message);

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
