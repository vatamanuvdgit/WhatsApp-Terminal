# WhatsApp-Terminal

Client WhatsApp minimalist, complet în linia de comandă, construit pe [Baileys](https://github.com/WhiskeySockets/Baileys) (Node.js).

Rămâi în terminal: scanezi un cod QR o singură dată, apoi trimiți și primiți mesaje, atașați fișiere (PDF, imagini, orice) și navigați prin conversații — fără să ieșiți din shell. Gândit pentru cineva care preferă tastatura și nu vrea mouse-ul.

---

## Funcții

- Conectare prin cod QR (WhatsApp → Dispozitive conectate), o singură dată
- Trimitere/primire mesaje text
- Trimitere fișiere (`/file`): PDF, imagini, orice document
- `/list` — listează conversațiile sincronizate din telefon (persoane + grupuri)
- `/find <nume>` — caută un prieten după nume sau număr
- `/pick <n>` — selectează destinatarul din lista afișată
- Mesajele primite apar cu **numele real + numărul** expeditorului
- Mesajele trimise de tine NU se afișează de două ori
- Conversațiile sunt salvate local (`store.json`) și reîncărcate la fiecare pornire
- Agendă locală opțională (`contacte.txt`) pentru căutare rapidă după nume

---

## Instalare

Necesită **Node.js 18+** (testat pe 22.x).

```bash
git clone <url-repo> whatsapp-term
cd whatsapp-term
npm install
```

Adaugă un alias în `.bashrc` / `.zshrc` pentru lansare rapidă:

```bash
echo "alias whatsapp='node $(pwd)/index.js'" >> ~/.bashrc
source ~/.bashrc
```

---

## Folosire

```bash
whatsapp          # lanseaza clientul (scaneaza QR la prima rulare)
```

În interiorul clientului:

| Comandă | Descriere |
|---------|-----------|
| `/to +40...` | setează destinatarul activ (număr sau `123@g.us` pentru grup) |
| `/list` | afișează conversațiile (persoane + grupuri) |
| `/find <nume/număr>` | caută un contact (în agenda locală + store) |
| `/pick <n>` | selectează destinatarul din lista `/list` sau `/find` |
| `/file <cale>` | trimite fișier către destinatarul activ |
| `/file +40... <cale>` | trimite fișier către un număr direct |
| `/qr` | re-afișează ultimul cod QR |
| `/me` | arată destinatarul activ |
| `/reconnect` | reconectează (util după un conflict 440) |
| `/quit` | iese |

Orice text fără `/` se trimite ca mesaj către destinatarul activ.

### Exemplu de sesiune

```
whatsapp -> /list
Conversatii (62):
  1. Marian  [40769822946]
  2. Olivia Vatamanu  [40735147992]
  ...

whatsapp -> /pick 1
✓ Destinatar activ: 40769822946

whatsapp -> 40769822946> Salut!
[9:33:37 PM] Marian [40769822946]: Salut, ce faci?

whatsapp -> 40769822946> /file ./cerere.pdf
✓ Fisier trimis: cerere.pdf (application/pdf)
```

---

## Agendă locală (`contacte.txt`)

Opțional — dacă vrei căutare după nume fără să depinzi de sincronizarea telefonului.
Creează `contacte.txt` în directorul proiectului, format:

```
# Nume = +numar  (număr cu prefix internațional)
Marian = +40769822946
Olivia Vatamanu = +40735147992
```

Poți genera agenda dintr-un export vCard (`.vcf`) de pe telefon:

```bash
node vcf2contacts.js contacte.vcf
```

---

## Note de securitate

- Directorul `auth/` conține cheile de sesiune ale contului tău de WhatsApp.
  Este exclus prin `.gitignore` — **nu îl publica niciodată**.
- La prima rulare se generează `auth/` și un cod QR. Scanează-l cu telefonul.
- Pentru a te deconecta complet: șterge directorul `auth/` și deloghează dispozitivul
  din WhatsApp (Setări → Dispozitive conectate).

---

## Dependențe

- [`@whiskeysockets/baileys`](https://github.com/WhiskeySockets/Baileys) — protocol WhatsApp Web
- `qrcode-terminal` — afișare QR în terminal
- `pino` — logging (silenzios)

---

## Licență

MIT

™ **vatamanuvd** — toate drepturile rezervate.
