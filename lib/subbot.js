// cr: Abdul MD
// lib/subbot.js — QR + Link-with-Code Multi-Device Manager (Fixes "Logging in..." 515 Loop!)
'use strict'

const fs = require('fs')
const path = require('path')
const pino = require('pino')
const QRCode = require('qrcode')
const referral = require('./referral.js')
const forcejoin = require('./forcejoin.js')
const antiban = require('./antiban.js')

const SESSIONS_ROOT = path.join(__dirname, '..', 'sessions', 'subbots')
const silentLogger = pino({ level: 'silent' })
const activeSockets = new Map() // ownerId -> { sock, phone, dir, status, qrDataUrl, pairingCode, connectedAt, retries, stopped }

function cleanPhone(raw) {
  return String(raw || '').replace(/\D/g, '')
}

function getStatus(ownerId) {
  const id = referral.normId(ownerId)
  const e = activeSockets.get(id)
  if (!e) return { status: 'idle' }
  return {
    status: e.status,
    phone: e.phone,
    pairingCode: e.pairingCode || null,
    qrDataUrl: e.qrDataUrl || null,
    connectedAt: e.connectedAt || null
  }
}

function stopSession(ownerId, reason = '', deleteFiles = true) {
  const id = referral.normId(ownerId)
  const entry = activeSockets.get(id)
  if (!entry) return false
  entry.stopped = true
  try { entry.sock?.ev?.removeAllListeners?.() } catch {}
  try { entry.sock?.end?.() } catch {}
  if (deleteFiles) {
    try { if (entry.dir && fs.existsSync(entry.dir)) fs.rmSync(entry.dir, { recursive: true, force: true }) } catch {}
  }
  activeSockets.delete(id)
  referral.markDisconnected(id)
  if (reason && global.sock) {
    global.sock.sendMessage(id, { text: reason }).catch(() => {})
  }
  return true
}

function attachSubBotCommands(subSock) {
  subSock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    const m = messages?.[0]
    if (!m || !m.message || m.key.fromMe) return
    const from = m.key.remoteJid
    const sender = m.key.participant || from
    const txt = (m.message.conversation || m.message.extendedTextMessage?.text || '').trim()
    if (!txt.startsWith('.')) return
    if (!antiban.checkCooldown(sender, 1500)) return

    const [rawCmd, ...args] = txt.slice(1).trim().split(/\s+/)
    const cmd = (rawCmd || '').toLowerCase()
    const reply = (t) => subSock.sendMessage(from, { text: String(t) }, { quoted: m }).catch(() => {})

    if (cmd === 'ping') {
      return reply('⚡ *Abdul MD Connected Bot Active!*\n🛡️ Anti-Ban & Anti-Call Shield: ON')
    }
    if (cmd === 'menu' || cmd === 'help') {
      return reply([
        '╭───「 ✦ *ABDUL MD — CONNECTED BOT* ✦ 」───╮',
        '│ • *.ping* — Bot speed check karein',
        '│ • *.ref* — Apna referral code & status dekhein',
        '│ • *.premium* — Premium progress dekhein',
        '│ • *.htmlgames* — Interactive HTML Games list',
        '│ • *.shayari* / *.joke* / *.dua* — Fun & Islam',
        '│ • *.password* / *.bmi* / *.umar* — Useful Tools',
        '╰────────────────────────────────────────╯'
      ].join('\n'))
    }
    const quickMap = {
      ref: '../plugins/premium/referral.js',
      referral: '../plugins/premium/referral.js',
      premium: '../plugins/premium/premiuminfo.js',
      htmlgames: '../plugins/rich/htmlgames.js',
      shayari: '../plugins/fun/shayari.js',
      joke: '../plugins/fun/lateefa.js',
      dua: '../plugins/islam/masnoondua.js',
      password: '../plugins/tools/passgen.js',
      bmi: '../plugins/tools/bmi.js',
      umar: '../plugins/tools/age.js'
    }
    if (quickMap[cmd]) {
      try {
        const plug = require(quickMap[cmd])
        if (plug && typeof plug.run === 'function') {
          await plug.run({ sock: subSock, msg: m, from, sender, args, text: args.join(' '), command: cmd, prefix: '.', reply, isOwner: false })
        }
      } catch {}
    }
  })
}

async function openSubSocket(ownerId, phone, sessDir, mode, mainSock, isReconnect = false) {
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers
  } = require('@whiskeysockets/baileys')

  fs.mkdirSync(sessDir, { recursive: true })
  const { state, saveCreds } = await useMultiFileAuthState(sessDir)

  let version
  try { version = (await fetchLatestBaileysVersion()).version } catch {}

  const subSock = makeWASocket({
    ...(version ? { version } : {}),
    logger: silentLogger,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, silentLogger)
    },
    printQRInTerminal: false,
    // Consistent Chrome/Ubuntu fingerprint prevents "Logging in..." stuck loop
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    connectTimeoutMs: 60000,
    keepAliveIntervalMs: 25000,
    defaultQueryTimeoutMs: 60000
  })

  subSock.ev.on('creds.update', saveCreds)
  antiban.attach(subSock)
  attachSubBotCommands(subSock)

  let entry = activeSockets.get(ownerId)
  if (!entry) {
    entry = {
      sock: subSock,
      phone,
      dir: sessDir,
      status: isReconnect ? 'logging_in' : 'initializing',
      qrDataUrl: null,
      pairingCode: null,
      connectedAt: null,
      retries: 0,
      stopped: false
    }
    activeSockets.set(ownerId, entry)
  } else {
    entry.sock = subSock
    if (isReconnect) entry.status = 'logging_in'
  }

  let codeRequested = false
  let resolveInitial = null
  const initialPromise = new Promise((res) => { resolveInitial = res })
  const initialTimeout = setTimeout(() => {
    if (resolveInitial) {
      resolveInitial({ ok: false, error: 'WhatsApp server se jawab der se aaya, dobara koshish karein.' })
      resolveInitial = null
    }
  }, 25000)

  const finishInitial = (payload) => {
    clearTimeout(initialTimeout)
    if (resolveInitial) {
      resolveInitial(payload)
      resolveInitial = null
    }
  }

  subSock.ev.on('connection.update', async (upd) => {
    if (entry.stopped) return
    const { connection, lastDisconnect, qr } = upd

    // Handle QR event (also signals WebSocket is ready for requestPairingCode!)
    if (qr && !state.creds.registered) {
      try {
        entry.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 })
      } catch {}

      if (mode === 'qr') {
        entry.status = 'waiting_qr'
        finishInitial({ ok: true, mode: 'qr', phone, qrDataUrl: entry.qrDataUrl, qrRaw: qr, connectDays: referral.cfg().connectDays })
      } else if (mode === 'code' && !codeRequested && !isReconnect) {
        codeRequested = true
        entry.status = 'requesting_code'
        try {
          // Standard Baileys pairing code (NO custom string arg — fixes stuck "Logging in..."!)
          const code = await subSock.requestPairingCode(phone)
          entry.pairingCode = code
          entry.status = 'waiting_code'
          finishInitial({ ok: true, mode: 'code', phone, pairingCode: code, connectDays: referral.cfg().connectDays })
        } catch (err) {
          finishInitial({ ok: false, error: 'Pairing code nahi ban saka: ' + (err?.message || err) })
        }
      }
    }

    if (connection === 'open') {
      entry.status = 'connected'
      entry.qrDataUrl = null
      entry.pairingCode = null
      entry.retries = 0
      entry.connectedAt = Date.now()
      referral.markConnected(ownerId)

      finishInitial({ ok: true, mode, phone, alreadyLinked: true, connectDays: referral.cfg().connectDays })

      // Automatically follow configured channels & join configured groups
      forcejoin.applyToSocket(subSock).catch(() => {})

      const c = referral.cfg()
      const notifySock = mainSock || global.sock
      if (notifySock && !isReconnect) {
        notifySock.sendMessage(ownerId, {
          text: [
            '╭───「 ✅ *WHATSAPP CONNECT HO GAYA!* 」───╮',
            `│ ▸ *Number* : +${phone}`,
            `│ ▸ *Status* : Connected on Abdul MD`,
            `│ ▸ *Shield* : Anti-Call & Anti-Ban Active 🛡️`,
            `│ ▸ *Rule*   : *${c.connectDays} din* tak connected rahein taake referral VALID ho jaye!`,
            '╰────────────────────────────────────────╯',
            '_Aap apne bot par .menu, .ping, .ref, .premium, .htmlgames chala sakte hain!_'
          ].join('\n')
        }).catch(() => {})
      }
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode
      const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401
      const isRestartReq = statusCode === DisconnectReason.restartRequired || statusCode === 515

      if (isLoggedOut) {
        finishInitial({ ok: false, error: 'Session logout ho gaya. Dobara pair karein.' })
        stopSession(ownerId, '🔌 Aap ka WhatsApp disconnect ho gaya hai. Agar 2 din poore nahi hue thay to referral abhi pending rahega.', true)
        return
      }

      // CRITICAL FIX: 515 restartRequired happens right after pairing/QR scan!
      // Reconnect cleanly with the SAME creds folder so phone finishes "Logging in..."!
      if (!entry.stopped && (isRestartReq || entry.retries < 6)) {
        entry.retries = isRestartReq ? 0 : (entry.retries + 1)
        entry.status = 'logging_in'
        const delay = isRestartReq ? 1500 : Math.min(10000, 2000 * entry.retries)
        console.log(`[SUBBOT:${phone}] Reconnecting (code ${statusCode}, restartReq=${isRestartReq}) in ${delay}ms...`)
        try { subSock.ev.removeAllListeners() } catch {}
        try { subSock.end() } catch {}
        setTimeout(() => {
          if (!entry.stopped) {
            openSubSocket(ownerId, phone, sessDir, mode, mainSock, true).catch(() => {})
          }
        }, delay)
      } else {
        finishInitial({ ok: false, error: 'Connection band ho gaya (code ' + statusCode + '). Dobara koshish karein.' })
        stopSession(ownerId, '', false)
      }
    }
  })

  return initialPromise
}

async function startConnect(ownerJid, rawPhone, mainSock, opts = {}) {
  const mode = opts.mode === 'qr' ? 'qr' : 'code'
  const ownerId = referral.normId(ownerJid)
  const phone = cleanPhone(rawPhone) || cleanPhone(ownerId.split('@')[0])
  if (mode === 'code' && (phone.length < 10 || phone.length > 15)) {
    return { ok: false, error: 'Sahi WhatsApp number likhein (country code ke sath, baghair +). Misaal: 923001234567' }
  }

  // Stop & wipe previous incomplete session before starting a fresh pair
  if (activeSockets.has(ownerId)) {
    stopSession(ownerId, '', true)
  }
  const sessDir = path.join(SESSIONS_ROOT, phone || ('qr_' + Date.now()))
  if (fs.existsSync(sessDir)) {
    try { fs.rmSync(sessDir, { recursive: true, force: true }) } catch {}
  }

  return openSubSocket(ownerId, phone, sessDir, mode, mainSock, false)
}

function activeCount() {
  let n = 0
  for (const e of activeSockets.values()) if (e.status === 'connected') n++
  return n
}

function sweepExpired() {
  referral.sweepValidations(global.sock)
}

module.exports = { startConnect, stopSession, getStatus, activeCount, sweepExpired, activeSockets }
