export default async function handler(req, res) {
  const ZABBIX_URL = process.env.ZABBIX_URL || 'http://31.57.178.154/api_jsonrpc.php'; 
  const ZABBIX_TOKEN = process.env.ZABBIX_TOKEN; 

  if (!ZABBIX_TOKEN) {
    return res.status(500).json({ error: 'Token Zabbix belum diatur di Vercel Env.' });
  }

  const headers = {
    'Content-Type': 'application/json-rpc',
    'Authorization': `Bearer ${ZABBIX_TOKEN}`
  };

  try {
    // 1. Mengambil 'Active Problems'
    const triggerRes = await fetch(ZABBIX_URL, {
      method: 'POST', headers: headers,
      body: JSON.stringify({
        jsonrpc: "2.0", method: "trigger.get",
        params: { output: ["description", "priority"], filter: { value: 1 }, sortfield: "priority", sortorder: "DESC", skipDependent: true },
        id: 1
      })
    });
    const triggerData = await triggerRes.json();

    // 2. Mengambil Status Host (Up/Down)
    const hostRes = await fetch(ZABBIX_URL, {
      method: 'POST', headers: headers,
      body: JSON.stringify({
        jsonrpc: "2.0", method: "host.get",
        params: { output: ["host", "name", "available", "error"] },
        id: 2
      })
    });
    const hostData = await hostRes.json();

    // 3. BARU: Mengambil Nilai Performa Terkini (Metrics)
    const metricRes = await fetch(ZABBIX_URL, {
      method: 'POST', headers: headers,
      body: JSON.stringify({
        jsonrpc: "2.0", method: "item.get",
        params: {
          output: ["name", "lastvalue", "units"],
          selectHosts: ["name"], // Mengetahui metrik ini milik perangkat mana
          search: {
            // Kita mencari metrik yang nama itemnya mengandung kata-kata kunci ini
            name: ["CPU", "Temperature", "ICMP response time", "Memory"]
          },
          searchByAny: true,
          filter: { status: 0 }, // Hanya mengambil sensor/metrik yang aktif
          limit: 50 // Membatasi data agar Vercel tidak timeout
        },
        id: 3
      })
    });
    const metricData = await metricRes.json();

    res.status(200).json({
      status: 'success',
      active_issues: triggerData.result || [],
      devices: hostData.result || [],
      metrics: metricData.result || [] // Mengirim metrik ke Frontend
    });

  } catch (error) {
    res.status(500).json({ error: 'Gagal terhubung ke Zabbix API', details: error.message });
  }
}
