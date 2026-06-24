export default async function handler(req, res) {
  // Mengambil kredensial dari Environment Variables Vercel
  const ZABBIX_URL = process.env.ZABBIX_URL || 'http://31.57.178.154/api_jsonrpc.php'; 
  const ZABBIX_TOKEN = process.env.ZABBIX_TOKEN; 

  // Validasi jika token belum dimasukkan di Vercel
  if (!ZABBIX_TOKEN) {
    return res.status(500).json({ error: 'Token Zabbix belum diatur di Vercel Env.' });
  }

  // Konfigurasi Header untuk Zabbix 6.4 / 7.0 (Menggunakan Bearer Token)
  const headers = {
    'Content-Type': 'application/json-rpc',
    'Authorization': `Bearer ${ZABBIX_TOKEN}`
  };

  try {
    // 1. Mengambil data 'Active Problems' (Masalah/Trigger yang sedang menyala)
    const triggerRes = await fetch(ZABBIX_URL, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({
        jsonrpc: "2.0", 
        method: "trigger.get",
        params: {
          output: ["description", "priority"],
          filter: { value: 1 }, // 1 = Status Problem (Aktif)
          sortfield: "priority", 
          sortorder: "DESC",
          skipDependent: true
        },
        id: 1
      })
    });
    const triggerData = await triggerRes.json();

    if (triggerData.error) {
      throw new Error(triggerData.error.data || triggerData.error.message);
    }

    // 2. Mengambil data Status Perangkat (CCTV, MikroTik, NAS, dll)
    const hostRes = await fetch(ZABBIX_URL, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({
        jsonrpc: "2.0", 
        method: "host.get",
        params: {
          output: ["host", "name", "available", "error"],
        },
        id: 2
      })
    });
    const hostData = await hostRes.json();

    if (hostData.error) {
      throw new Error(hostData.error.data || hostData.error.message);
    }

    // Menggabungkan dan mengirimkan hasil ke Dashboard
    res.status(200).json({
      status: 'success',
      active_issues: triggerData.result || [],
      devices: hostData.result || []
    });

  } catch (error) {
    res.status(500).json({ 
      error: 'Gagal terhubung ke Zabbix API', 
      details: error.message 
    });
  }
}
