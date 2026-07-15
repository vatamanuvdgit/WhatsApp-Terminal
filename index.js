#!/usr/bin/env node
/*
 * whatsapp-term - client WhatsApp minimal in terminal (chat + fisiere)
 * Bazat pe @whiskeysockets/baileys.
 *
 * Prima rulare: scaneaza QR-ul afisat cu telefonul (Meniu WhatsApp -> Dispozitive conectate).
 * Sesinea se salveaza in ./auth, deci QR-ul se cere o singura data.
 *
 * Comenzi (in terminal, dupa ce esti conectat):
 *   /to +40....        -> seteaza destinatarul activ (numar cu prefix, fara spatiu)
 *   /to 123@g.us       -> sau un JID de grup
 *   /list               -> afiseaza conversatiile (persoane + grupuri)
 *   /find <nume/numar>  -> cauta un contact (onWhatsApp + store local)
 *   /pick <n>           -> selecteaza destinatarul din lista /list sau /find
 *   /file cale.pdf     -> trimite fisierul catre destinatarul activ
 *   /file +40... cale  -> trimite fisierul catre un numar explicit
 *   /qr                -> re-afiseaza QR-ul (daca sesiunea a expirat)
 *   /me                -> arata destinatarul activ
 *   /help              -> listeaza comenzile
 *   /quit              -> iese
 * Orice altceva (fara /) se trimite ca mesaj catre destinatarul activ.
 */

const path = require('path');
const fs = require('fs');
const readline = require('readline');
const pino = require('pino');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, getContentType, makeInMemoryStore } =
  require('@whiskeysockets/baileys');
const QR = require('qrcode-terminal');

const CONTACTS_FILE = path.join(__dirname, 'contacte.txt');

// Incarca agenda locala (nume = numar) din contacte.txt
function loadLocalContacts() {
  const out = [];
  try {
    const txt = fs.readFileSync(CONTACTS_FILE, 'utf8');
    for (const line of txt.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const m = t.match(/^(.*?)\s*=\s*(.+)$/);
      if (!m) continue;
      const name = m[1].trim();
      const jid = m[2].trim().replace(/[^0-9]/g, '') + '@s.whatsapp.net';
      out.push({ jid, name });
    }
  } catch (e) { /* lipseste fisierul - ignoram */ }
  return out;
}

// Rezolva numele unui JID pentru afisare: contactul din store > pushName >
// agenda locala (contacte.txt) > numarul curat (cu +). Folosit la afisarea mesajelor.
function resolveName(jid, pushName) {
  if (!jid) return '?';
  if (jid.endsWith('@g.us')) {
    const c = localStore.chats.get(jid);
    return (c && c.name) || jid.split('@')[0] + ' (grup)';
  }
  const num = jid.split('@')[0];
  const contact = localStore.contacts.get(jid);
  if (contact && (contact.name || contact.notify)) return contact.name || contact.notify;
  if (pushName) return pushName;
  for (const c of loadLocalContacts()) if (c.jid === jid) return c.name;
  return '+' + num;
}
const AUTH_DIR = path.join(__dirname, 'auth');
const STORE_FILE = path.join(__dirname, 'store.json'); // persistenta conversatii intre sesiuni

// Mini-store propriu + PERSISTENT pe disc. Baileys (rc13) nu expune makeInMemoryStore
// pe npm si nu aduce lista de chat-uri la conectare; conversatiile vin pe masura
// ce vorbesti. Le salvam in store.json ca sa supravietuiasca re-conectarilor.
const localStore = { chats: new Map(), contacts: new Map() };
function loadStore() {
  try {
    const d = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    for (const [k, v] of Object.entries(d.chats || {})) localStore.chats.set(k, v);
    for (const [k, v] of Object.entries(d.contacts || {})) localStore.contacts.set(k, v);
  } catch (e) { /* prima rulare, fara store */ }
}
function saveStore() {
  const d = { chats: {}, contacts: {} };
  for (const [k, v] of localStore.chats) d.chats[k] = v;
  for (const [k, v] of localStore.contacts) d.contacts[k] = v;
  try { fs.writeFileSync(STORE_FILE, JSON.stringify(d)); } catch (e) {}
}
function upsertChats(arr) { if (Array.isArray(arr)) for (const c of arr) if (c?.id) { localStore.chats.set(c.id, c); saveStore(); } }
function upsertContacts(arr) { if (Array.isArray(arr)) for (const c of arr) if (c?.id) { localStore.contacts.set(c.id, c); saveStore(); } }
function bindLocalStore(sock) {
  sock.ev.on('chats.upsert', upsertChats);
  sock.ev.on('chats.update', upsertChats);
  sock.ev.on('contacts.upsert', upsertContacts);
  sock.ev.on('contacts.update', upsertContacts);
  sock.ev.on('messaging-history.set', (h) => {
    upsertChats(h?.chats);
    upsertContacts(h?.contacts);
  });
}
loadStore();

function toJid(input) {
  const s = input.trim();
  if (s.includes('@')) return s;            // deja JID (ex. grup 123@g.us)
  const digits = s.replace(/[^0-9]/g, '');
  if (!digits) throw new Error('Numar invalid: ' + input);
  return digits + '@s.whatsapp.net';
}

function printQR(qr) {
  console.log('\nScaneaza acest QR cu telefonul (WhatsApp -> Dispozitive conectate):\n');
  QR.generate(qr, { small: true });
  console.log('\n');
}

// Extrage textul/meda din orice tip de mesaj WhatsApp
function getMessageInfo(msg) {
  const m = msg.message;
  if (!m) return null;
  if (m.conversation) return { text: m.conversation };
  if (m.extendedTextMessage?.text) return { text: m.extendedTextMessage.text };
  if (m.imageMessage?.caption) return { text: m.imageMessage.caption };
  if (m.videoMessage?.caption) return { text: m.videoMessage.caption };
  if (m.documentMessage?.caption) return { text: m.documentMessage.caption };
  if (m.imageMessage) return { text: '[imagine]' };
  if (m.videoMessage) return { text: '[video]' };
  if (m.audioMessage) return { text: '[audio]' };
  if (m.stickerMessage) return { text: '[sticker]' };
  if (m.documentMessage) return { text: '[document: ' + (m.documentMessage.fileName || '?') + ']' };
  if (m.locationMessage) return { text: '[locatie]' };
  if (m.contactMessage) return { text: '[contact]' };
  if (m.reactionMessage) return { text: '[reactie]' };
  if (m.protocolMessage) return { text: '[sistem: ' + (m.protocolMessage.type || '?') + ']' };
  if (m.senderKeyDistributionMessage) return null;
  return { text: null, raw: JSON.stringify(m).slice(0, 300) };
}

let sock = null;
let activeJid = null;
let convoList = [];
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
// input-ul e inregistrat O SINGURA DATA (altfel, la /reconnect, handleLine s-ar
// lega de 2 socket-uri si ar trimite fiecare mesaj de 2 ori -> dublare la destinatar).
rl.on('line', handleLine);

// Afiseaza conversatiile din telefon; rezolva numele din agenda daca se poate.
async function listConversations() {
  try {
    const chats = await sock.groupFetchAllParticipating();
    const groups = Object.values(chats).map((g) => ({ jid: g.id, name: g.subject || g.id }));
    const direct = [];
    for (const c of localStore.chats.values()) {
      if (c.id.endsWith('@s.whatsapp.net')) {
        const contact = localStore.contacts.get(c.id);
        const name = (contact && (contact.name || contact.notify)) || c.name || c.id.split('@')[0];
        direct.push({ jid: c.id, name });
      }
    }
    convoList = [...direct, ...groups];
    // adauga contactele din agenda locala (contacte.txt) — functioneaza chiar daca
    // WhatsApp nu sincronizeaza lista de prieteni (cazul rc13)
    const local = loadLocalContacts();
    const have = new Set(convoList.map((c) => c.jid));
    for (const c of local) if (!have.has(c.jid)) convoList.push(c);
    if (!convoList.length) { console.log('! Nicio conversatie gasita. Scrie direct: /to +40...'); prompt(); return; }
    console.log('\nConversatii (' + convoList.length + '):');
    convoList.slice(0, 50).forEach((c, i) => {
      console.log(`  ${i + 1}. ${c.name}  [${c.jid.split('@')[0]}]${c.jid.endsWith('@g.us') ? ' (grup)' : ''}`);
    });
    if (convoList.length > 50) console.log(`  ... si inca ${convoList.length - 50}. Scrie /list pentru toate (nu e paginat).`);
    console.log('\nFoloseste /pick <numar> pentru a selecta.\n');
  } catch (e) {
    console.log('! Nu am putut trage conversatiile:', e.message);
  }
  prompt();
}

// Cauta un contact dupa nume/numar in store-ul local + il verifica pe server
// via onWhatsApp (daca e un numar). Adauga rezultatele in convoList.
async function findContact(term) {
  const q = term.trim().toLowerCase();
  const found = [];
  // 1) cauta in store (grupuri + conversatii aparute)
  for (const c of localStore.chats.values()) {
    const contact = localStore.contacts.get(c.id);
    const name = (contact && (contact.name || contact.notify)) || c.name || '';
    if (name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q)) {
      found.push({ jid: c.id, name: name || c.id.split('@')[0] });
    }
  }
  // 1b) cauta in agenda locala (contacte.txt) — functioneaza fara sync WhatsApp
  for (const c of loadLocalContacts()) {
    if (c.name.toLowerCase().includes(q) || c.jid.toLowerCase().includes(q)) {
      found.push({ jid: c.jid, name: c.name + ' (agenda locala)' });
    }
  }
  // 2) daca e numar, verifica pe server daca e pe WhatsApp
  const digits = q.replace(/[^0-9]/g, '');
  if (digits.length >= 10) {
    try {
      const res = await sock.onWhatsApp(digits);
      for (const r of res) {
        if (r.exists) found.push({ jid: r.jid, name: r.jid.split('@')[0] + ' (confirmat WhatsApp)' });
      }
    } catch (e) { console.log('! onWhatsApp a esuat:', e.message); }
  }
  if (!found.length) { console.log('! Nimic gasit pentru "' + term + '".'); return; }
  convoList = found;
  console.log('\nRezultate cautare (' + found.length + '):');
  found.forEach((c, i) => {
    console.log(`  ${i + 1}. ${c.name}  [${c.jid.split('@')[0]}]${c.jid.endsWith('@g.us') ? ' (grup)' : ''}`);
  });
  console.log('\nFoloseste /pick <numar> pentru a selecta.\n');
  prompt();
}

function prompt() {
  const tag = activeJid ? ` -> ${activeJid.split('@')[0]}` : ' (foloseste /to)';
  rl.setPrompt(`whatsapp${tag}> `);
  rl.prompt();
}

async function sendFile(jid, filepath) {
  if (!fs.existsSync(filepath)) { console.log('! Fisier inexistent:', filepath); return; }
  const buffer = fs.readFileSync(filepath);
  const mime = getContentType(filepath) || 'application/octet-stream';
  const name = path.basename(filepath);
  await sock.sendMessage(jid, { document: buffer, mimetype: mime, fileName: name });
  console.log(`✓ Fisier trimis: ${name} (${mime})`);
}

function handleLine(line) {
  const text = line.trim();
  if (!text) { prompt(); return; }

  if (text.startsWith('/')) {
    const [cmd, ...rest] = text.split(/\s+/);
    switch (cmd) {
      case '/to': {
        if (!rest[0]) { console.log('! Foloseste: /to +40.... sau /to 123@g.us'); break; }
        try { activeJid = toJid(rest[0]); console.log('✓ Destinatar activ:', activeJid); }
        catch (e) { console.log('!', e.message); }
        break;
      }
      case '/list': {
        listConversations();
        break;
      }
      case '/find': {
        if (!rest[0]) { console.log('! Foloseste: /find <nume> sau /find <numar>'); break; }
        findContact(rest.join(' '));
        break;
      }
      case '/pick': {
        const n = parseInt(rest[0], 10);
        if (!convoList.length || isNaN(n) || n < 1 || n > convoList.length) {
          console.log('! Foloseste /list mai intai, apoi /pick <numar>');
          break;
        }
        activeJid = convoList[n - 1].jid;
        console.log('✓ Destinatar activ:', activeJid.split('@')[0]);
        break;
      }
      case '/file': {
        if (rest.length === 2) {
          let jid; try { jid = toJid(rest[0]); } catch (e) { console.log('!', e.message); break; }
          sendFile(jid, rest[1]);
        } else if (rest.length === 1) {
          if (!activeJid) { console.log('! Seteaza mai intai un destinatar cu /to'); break; }
          sendFile(activeJid, rest[0]);
        } else { console.log('! Foloseste: /file cale.pdf  SAU  /file +40... cale.pdf'); }
        break;
      }
      case '/qr': printQR(lastQR); break;
      case '/me': console.log('Destinatar activ:', activeJid || '(nenic)'); break;
      case '/reconnect': console.log('Reconectare...'); try { sock?.end(); } catch {} connect(); break;
      case '/help':
        console.log('Comenzi: /to <nr>, /list, /find <nume/numar>, /pick <n>, /file <cale>, /file <nr> <cale>, /qr, /me, /reconnect, /quit');
        break;
      case '/quit': rl.close(); process.exit(0); break;
      default: console.log('! Comanda necunoscuta. /help pentru lista.');
    }
    prompt();
    return;
  }

  // mesaj normal catre destinatarul activ
  if (!activeJid) { console.log('! Seteaza intai un destinatar cu /to +40....'); prompt(); return; }
  sock.sendMessage(activeJid, { text }).then(() => prompt()).catch(e => { console.log('! Eroare:', e.message); prompt(); });
}

let lastQR = null;

async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    logger: pino({ level: 'silent' }),
  });
  bindLocalStore(sock);

  sock.ev.on('connection.update', (u) => {
    if (u.qr) { lastQR = u.qr; printQR(u.qr); }
    if (u.connection === 'open') {
      console.log('\n✓ Conectat la WhatsApp. Scrie /help pentru comenzi, /to +40... pentru a incepe.\n');
      prompt();
    }
    if (u.connection === 'close') {
      const status = u.lastDisconnect?.error?.output?.statusCode;
      const errTxt = u.lastDisconnect?.error?.message || '';
      // 440 = conflict: doua sesiuni pe acelasi cont se bat. NU reconecta automat,
      // ca sa nu agravezi conflictul. Utilizatorul inchide celelalte sesiuni si da /reconnect.
      if (status === 440) {
        console.log('\n! CONFLICT (status 440): parca ai altă sesiune WhatsApp activă');
        console.log('  (WhatsApp Web în browser / WhatsApp Desktop / alt terminal).');
        console.log('  Închide-le pe acelea, apoi scrie /reconnect aici.\n');
        rl.prompt(true);
        return;
      }
      if (status === DisconnectReason.loggedOut) {
        console.log('! Ai fost dat afara (logout). Sterge ./auth si rescanaeaza QR.');
        process.exit(1);
      }
      console.log(`! Conexiune inchisa (status=${status}, ${errTxt}). Reconectare...`);
      try { sock.end(); } catch {}
      setTimeout(() => connect(), 3000);
    }
  });

  sock.ev.on('creds.update', saveCreds);

  // mesaje primite (re-inregistrat la fiecare connect() — sock e nou)
  sock.ev.on('messages.upsert', (m) => {
    for (const msg of m.messages) {
      if (!msg.message) continue;
      const jid = msg.key.remoteJid;
      if (!jid) continue;
      // POPULAM STORE-UL DIN ORICE MESAJ (primt SAU trimis) — asa /find si /list
      // vad conversatiile chiar daca rc13 nu sincronizeaza lista de chat-uri de la server.
      if (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@g.us')) {
        const existing = localStore.chats.get(jid) || {};
        const senderName = msg.pushName || existing.name || jid.split('@')[0];
        localStore.chats.set(jid, { id: jid, name: senderName, ...existing });
        saveStore();
      }
      if (m.type !== 'notify') continue;
      if (msg.key.fromMe) continue;
      if (msg.message.protocolMessage || msg.message.senderKeyDistributionMessage) continue;
      const info = getMessageInfo(msg);
      if (!info) continue;
      // rezolva numele/expeditorul pentru afisare clara (nu JID brut)
      const senderJid = msg.key.remoteJid;
      const who = msg.key.fromMe ? 'eu' : resolveName(senderJid, msg.pushName);
      const tag = msg.key.fromMe ? '' : ` [${senderJid.split('@')[0]}]`;
      if (info.text !== null) {
        console.log(`\n[${new Date().toLocaleTimeString()}] ${who}${tag}: ${info.text}`);
      } else {
        console.log(`\n[${new Date().toLocaleTimeString()}] ${who}${tag}: ${info.raw}`);
      }
      rl.prompt(true);
    }
  });

}

connect();
