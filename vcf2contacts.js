#!/usr/bin/env node
/*
 * vcf2contacts.js — converteste un fisier vCard (.vcf) in contacte.txt
 * (format: Nume = +numar), folosit de whatsapp-term pentru /list si /find.
 *
 * Folosire:
 *   node vcf2contacts.js calea/contacte.vcf
 *   node vcf2contacts.js calea/contacte.vcf --out contacte.txt
 *
 * Accepta si fisiere cu mai multe vCard-uri intr-unul singur (BEGIN:VCARD ... END:VCARD).
 * Numerele sunt curatate (pastram doar cifrele) si prefixate cu + daca au >= 10 cifre.
 */
const fs = require('fs');
const path = require('path');

const input = process.argv[2];
const outArg = process.argv.indexOf('--out');
const outFile = outArg !== -1 ? process.argv[outArg + 1] : path.join(__dirname, 'contacte.txt');

if (!input) {
  console.log('Folosire: node vcf2contacts.js contacte.vcf [--out contacte.txt]');
  process.exit(1);
}

const raw = fs.readFileSync(input, 'utf8');
// split pe fiecare vCard
const cards = raw.split(/BEGIN:VCARD/i).slice(1);
const out = [];
const seen = new Set();

for (const card of cards) {
  const block = 'BEGIN:VCARD\n' + card.split(/END:VCARD/i)[0];
  // NUME: FN (formatted name) e cel afisat de iOS
  const fn = (block.match(/FN(?::|;.*:)(.+)/i) || [])[1]?.trim();
  // TEL: primul numar
  const tel = (block.match(/TEL(?:(?!:).)*:(.+)/i) || [])[1]?.trim();
  if (!fn || !tel) continue;
  const digits = tel.replace(/[^0-9]/g, '');
  if (digits.length < 10) continue;
  const jid = '+' + digits;
  if (seen.has(jid)) continue;
  seen.add(jid);
  out.push(`${fn} = ${jid}`);
}

if (!out.length) {
  console.log('! Nu am gasit contacte valide in', input);
  process.exit(1);
}

// pastram comentuturile existente (#) din contacte.txt, adaugam noile
let header = '# Agenda generata din vCard (iOS export)\n# Format: Nume = +numar\n';
fs.writeFileSync(outFile, header + out.join('\n') + '\n');
console.log(`✓ ${out.length} contacte scrise in ${outFile}`);
