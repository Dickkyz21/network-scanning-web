export default async function handler(req, res) {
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
          search: { name: ["CPU", "Temperature", "ICMP response time", "Memory", "Interface ether1-UPLINK INDIBIZ(Telkom): Bits received", "Interface ether1-UPLINK INDIBIZ(Telkom): Bits sent", "Interface ether2-UPLINK UTAMA(Data Buana Nusantara): Bits received", "Interface ether2-UPLINK UTAMA(Data Buana Nusantara): Bits sent"] },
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
