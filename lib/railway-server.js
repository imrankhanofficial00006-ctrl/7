// cr: Abdul MD
// lib/railway-server.js — Live Dark-Navy Web Pairing Portal (QR Code + Link with Code + Live Polling)
'use strict'

const http = require('http')
const referral = require('./referral.js')
const subbot = require('./subbot.js')
const forcejoin = require('./forcejoin.js')

let started = false

function readBody(req) {
  return new Promise((resolve) => {
    let data = ''
    req.on('data', (c) => { data += c; if (data.length > 10000) req.destroy() })
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')) } catch { resolve({}) }
    })
  })
}

function startRailwayServer() {
  if (started) return
  started = true
  const port = parseInt(process.env.PORT || '3000', 10)

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://localhost:${port}`)
    const pathname = urlObj.pathname

    if (pathname === '/health' || pathname === '/api/health') {
      const fj = forcejoin.getData()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({
        status: 'ok',
        bot: global.botname || 'Abdul MD',
        mainBot: (global.__mainPairState || {}).status || 'starting',
        uptime: Math.floor(process.uptime()),
        activeSubBots: subbot.activeCount(),
        channels: fj.channels.length,
        groups: fj.groups.length
      }))
    }

    // Live polling endpoint for sub-bot connection status (prevents user confusion during 515 reconnect)
    if (pathname === '/api/status') {
      const phone = String(urlObj.searchParams.get('phone') || '').replace(/\D/g, '')
      const st = subbot.getStatus(`${phone}@s.whatsapp.net`)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify(st))
    }

    // Main Bot QR/Code status API for Owner
    if (pathname === '/api/main-status') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify(global.__mainPairState || { status: 'starting' }))
    }

    // Pair sub-bot via Link with Code OR QR Code
    if (pathname === '/api/pair' && req.method === 'POST') {
      const body = await readBody(req)
      const mode = body.mode === 'qr' ? 'qr' : 'code'
      const phone = String(body.phone || '').replace(/\D/g, '')
      const refCode = String(body.refCode || '').trim().toUpperCase()
      if (phone.length < 10 || phone.length > 15) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, error: 'Sahi WhatsApp number daalein (e.g. 923001234567)' }))
      }
      const userJid = `${phone}@s.whatsapp.net`
      if (refCode) referral.redeem(userJid, refCode)
      try {
        const result = await subbot.startConnect(userJid, phone, global.sock, { mode })
        res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify(result))
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, error: e.message || 'Pairing failed' }))
      }
    }

    // Owner Main Bot QR Page (/main)
    if (pathname === '/main') {
      const botname = global.botname || 'Abdul MD'
      const mainHtml = `<!DOCTYPE html><html lang="ur"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${botname} — Owner Main Bot Pair</title><style>
      *{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;}
      body{margin:0;min-height:100vh;background:radial-gradient(circle at top,#0f1b3d,#060b18);color:#e6f1ff;display:flex;align-items:center;justify-content:center;padding:20px;}
      .card{max-width:400px;width:100%;background:rgba(15,25,55,0.88);border:1px solid rgba(56,189,248,0.35);border-radius:22px;padding:24px;text-align:center;}
      h2{margin:0 0 8px;color:#38bdf8;} .st{font-size:13px;color:#94a3b8;margin-bottom:14px;}
      img{max-width:260px;border-radius:14px;border:3px solid #38bdf8;background:#fff;padding:6px;display:none;margin:0 auto;}
      .code{font-size:28px;font-weight:900;letter-spacing:3px;color:#34d399;margin:12px 0;display:none;}
      </style></head><body><div class="card">
        <h2>👑 ${botname} Main Bot</h2>
        <div class="st" id="st">Status check ho raha hai...</div>
        <img id="qr" alt="QR Code">
        <div class="code" id="cd"></div>
        <div class="st" style="margin-top:12px;">Har 3 second mein automatic refresh hota hai</div>
      </div><script>
      async function poll(){
        try{
          const r=await fetch('/api/main-status'), d=await r.json();
          const st=document.getElementById('st'), qr=document.getElementById('qr'), cd=document.getElementById('cd');
          if(d.status==='connected'){ st.textContent='✅ Main Bot Connected & Online!'; qr.style.display='none'; cd.style.display='none'; return; }
          if(d.qrDataUrl){ qr.src=d.qrDataUrl; qr.style.display='block'; st.textContent='📱 WhatsApp -> Linked Devices se QR scan karein'; }
          if(d.code){ cd.textContent=d.code.replace(/(.{4})(.{4})/,'$1-$2'); cd.style.display='block'; st.textContent='🔐 Code daalein ya QR scan karein'; }
        }catch{}
        setTimeout(poll,3000);
      }
      poll();
      </script></body></html>`
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(mainHtml)
    }

    // Main Dual-Tab User Pairing Portal (/)
    const botname = global.botname || 'Abdul MD'
    const upMin = Math.floor(process.uptime() / 60)
    const c = referral.cfg()
    const fj = forcejoin.getData()
    const top = referral.leaderboard(5)
    const topHtml = top.length
      ? top.map((u, i) => `<div class="lb-row"><span>#${i + 1} +${u.id.split('@')[0].slice(0, 6)}****</span><b>${u.valid} valid</b></div>`).join('')
      : '<div class="sub">Abhi koi valid referral nahi hua</div>'

    const html = `<!DOCTYPE html><html lang="ur"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${botname} — QR & Code Pairing</title><style>
    *{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;}
    body{margin:0;min-height:100vh;background:radial-gradient(circle at top,#0f1b3d,#060b18);color:#e6f1ff;display:flex;align-items:center;justify-content:center;padding:18px;}
    .card{max-width:440px;width:100%;background:rgba(15,25,55,0.88);border:1px solid rgba(56,189,248,0.35);border-radius:22px;padding:24px;box-shadow:0 18px 45px rgba(0,0,0,0.65);backdrop-filter:blur(12px);}
    .top{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;}
    .title{font-size:22px;font-weight:900;color:#f8fafc;}
    .badge{padding:4px 12px;border-radius:99px;background:rgba(16,185,129,0.16);color:#34d399;border:1px solid rgba(16,185,129,0.4);font-size:11px;font-weight:700;}
    .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px;}
    .box{background:rgba(6,11,24,0.75);border:1px solid rgba(56,189,248,0.22);border-radius:12px;padding:10px;text-align:center;}
    .box small{display:block;font-size:10px;color:#94a3b8;} .box b{font-size:15px;color:#38bdf8;}
    .tabs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;}
    .tab{padding:10px;border-radius:11px;border:1px solid rgba(56,189,248,0.3);background:rgba(6,11,24,0.7);color:#94a3b8;font-weight:700;font-size:13px;cursor:pointer;}
    .tab.active{background:linear-gradient(135deg,#0284c7,#2563eb);color:#fff;border-color:transparent;}
    label{display:block;font-size:11px;color:#94a3b8;margin:10px 0 4px;font-weight:600;}
    input{width:100%;padding:11px 12px;border-radius:11px;border:1px solid rgba(56,189,248,0.3);background:#070d20;color:#fff;font-size:14px;outline:none;}
    .btn{width:100%;margin-top:14px;padding:12px;border:none;border-radius:12px;background:linear-gradient(135deg,#0284c7,#2563eb);color:#fff;font-weight:800;font-size:14px;cursor:pointer;}
    .out{margin-top:14px;padding:14px;border-radius:14px;background:#050814;border:1px dashed #38bdf8;text-align:center;display:none;}
    .out b{font-size:26px;letter-spacing:3px;color:#34d399;display:block;}
    .out img{max-width:220px;border-radius:12px;background:#fff;padding:6px;margin:8px auto;display:none;}
    .lb{margin-top:16px;background:rgba(6,11,24,0.65);border-radius:14px;padding:12px;}
    .lb h4{margin:0 0 8px;font-size:12px;color:#7dd3fc;}
    .lb-row{display:flex;justify-content:space-between;font-size:12px;padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.06);}
    .sub{font-size:12px;color:#94a3b8;text-align:center;margin-top:8px;}
    a.mlink{display:block;text-align:center;margin-top:12px;font-size:11px;color:#7dd3fc;text-decoration:none;}
    </style></head><body><div class="card">
      <div class="top"><div class="title">✦ ${botname}</div><div class="badge">● ONLINE</div></div>
      <div class="grid">
        <div class="box"><small>⏱️ Uptime</small><b>${upMin}m</b></div>
        <div class="box"><small>🔗 Sub-Bots</small><b>${subbot.activeCount()}</b></div>
        <div class="box"><small>📢 Channels</small><b>${fj.channels.length}</b></div>
      </div>
      <div class="tabs">
        <button class="tab active" id="t-code" onclick="setMode('code')">🔐 Link with Code</button>
        <button class="tab" id="t-qr" onclick="setMode('qr')">📱 Scan QR Code</button>
      </div>
      <label>WhatsApp Number (Country Code ke sath, baghair +)</label>
      <input id="ph" placeholder="923001234567">
      <label>Referral Code (Optional — e.g. ABDUL-1A2B3C)</label>
      <input id="rf" placeholder="ABDUL-XXXXXX">
      <button class="btn" id="go" onclick="pair()">🔐 Pairing Code Hasil Karein</button>
      <div class="out" id="out">
        <div id="olbl" style="font-size:11px;color:#94a3b8;margin-bottom:4px;">AAP KA PAIRING CODE</div>
        <b id="code"></b>
        <img id="qrimg" alt="QR Code">
        <div class="sub" id="msg"></div>
      </div>
      <div class="lb"><h4>🏆 Top Valid Referrers (${c.minRefs} Valid = Premium)</h4>${topHtml}</div>
      <a class="mlink" href="/main">👑 Owner Main Bot QR / Pair Status →</a>
    </div><script>
    let mode='code', pollTimer=null;
    function setMode(m){
      mode=m;
      document.getElementById('t-code').className='tab'+(m==='code'?' active':'');
      document.getElementById('t-qr').className='tab'+(m==='qr'?' active':'');
      document.getElementById('go').textContent=m==='code'?'🔐 Pairing Code Hasil Karein':'📱 QR Code Banayein';
    }
    async function pollStatus(phone){
      clearTimeout(pollTimer);
      try{
        const r=await fetch('/api/status?phone='+encodeURIComponent(phone));
        const s=await r.json();
        const m=document.getElementById('msg'), q=document.getElementById('qrimg'), c=document.getElementById('code');
        if(s.status==='connected'){
          c.textContent='✅ CONNECTED!'; c.style.display='block'; q.style.display='none';
          m.textContent='Mubarak ho! Aap ka WhatsApp Abdul MD se connect ho gaya hai!';
          return;
        }
        if(s.status==='logging_in'){
          m.textContent='🔄 Logging in... 5-10 second intezar karein, auto-connect ho raha hai!';
        } else if(mode==='qr' && s.qrDataUrl){
          q.src=s.qrDataUrl; q.style.display='block';
        }
        if(s.status!=='idle') pollTimer=setTimeout(()=>pollStatus(phone),2500);
      }catch{}
    }
    async function pair(){
      clearTimeout(pollTimer);
      const b=document.getElementById('go'), o=document.getElementById('out'), c=document.getElementById('code'), q=document.getElementById('qrimg'), m=document.getElementById('msg'), l=document.getElementById('olbl');
      const phone=document.getElementById('ph').value.replace(/\\D/g,'');
      b.disabled=true; b.textContent=mode==='code'?'⏳ Pairing code ban raha hai...':'⏳ QR Code ban raha hai...';
      try{
        const r=await fetch('/api/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode,phone,refCode:document.getElementById('rf').value})});
        const d=await r.json(); o.style.display='block'; c.style.display='none'; q.style.display='none';
        if(d.ok){
          if(d.alreadyLinked){ c.textContent='✅ CONNECTED!'; c.style.display='block'; m.textContent='Pehle se connected hai!'; }
          else if(d.mode==='qr' && d.qrDataUrl){ l.textContent='WHATSAPP SE QR SCAN KAREIN'; q.src=d.qrDataUrl; q.style.display='block'; m.textContent='WhatsApp -> Linked Devices -> Link a Device se scan karein!'; pollStatus(phone); }
          else if(d.pairingCode){ l.textContent='AAP KA PAIRING CODE'; c.textContent=d.pairingCode.replace(/(.{4})(.{4})/,'$1-$2'); c.style.display='block'; m.textContent='WhatsApp -> Linked Devices -> Link with phone number mein code daalein!'; pollStatus(phone); }
        } else { l.textContent='ERROR'; c.textContent='❌'; c.style.display='block'; m.textContent=d.error||'Masla aa gaya'; }
      }catch(e){ o.style.display='block'; c.textContent='ERROR'; c.style.display='block'; m.textContent=e.message; }
      b.disabled=false; setMode(mode);
    }
    </script></body></html>`

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(html)
  })

  server.listen(port, '0.0.0.0', () => {
    console.log(`[RAILWAY] Abdul MD QR & Code Pairing Portal live on port ${port}`)
  })
  server.on('error', (err) => console.log('[RAILWAY] Server warning:', err.message))
}

module.exports = { startRailwayServer }
