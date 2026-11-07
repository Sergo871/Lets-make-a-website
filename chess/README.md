# Wizard Chess · AI contra AI

Șah 3D în browser în care două inteligențe artificiale joacă una împotriva celeilalte.
Este făcut după ideea aplicației „Wizard Chess 3D” din Google AI Studio și e gândit să ruleze pe o
mașină virtuală Oracle Cloud **Always Free**.

- **Stockfish 19** (rulează direct în browser, gratuit, fără cheie) cu nivel reglabil 0–20 pentru fiecare parte.
- **Gemini** (opțional) poate juca una sau ambele părți, prin serverul aplicației, care păstrează cheia API ascunsă.
  Dacă Gemini nu răspunde sau propune o mutare ilegală, mută Stockfish în locul lui și partida continuă.
- Tablă 3D animată (Three.js), mutări speciale (rocadă, en passant, promovare), lista mutărilor, scor,
  partide noi automate, pauză și reluare. Merge și pe telefon.

## Rulare pe calculator

Ai nevoie doar de [Node.js](https://nodejs.org) 18 sau mai nou. Nu trebuie instalat nimic cu npm.

```bash
cd chess
node server.js
```

Apoi deschide <http://localhost:8080>.

Cu Gemini activat:

```bash
GEMINI_API_KEY=cheia-ta node server.js                 # Linux / macOS
$env:GEMINI_API_KEY="cheia-ta"; node server.js         # Windows PowerShell
```

## Punerea pe Oracle Cloud (Always Free)

### 1. Mașina virtuală

1. Intră pe <https://cloud.oracle.com> (cont Always Free).
2. **Compute → Instances → Create instance**.
3. **Image**: *Canonical Ubuntu 24.04* (merge și Oracle Linux).
   **Shape**: *VM.Standard.A1.Flex* (Ampere, 1 OCPU / 6 GB) sau *VM.Standard.E2.1.Micro*, ambele sunt Always Free.
4. La **Add SSH keys** alege *Generate a key pair* și descarcă **cheia privată** (`.key`).
5. **Create**. Când instanța e *Running*, notează **Public IP address**.

### 2. Portul 80 deschis spre internet

În pagina instanței: **Subnet → Security Lists → Default Security List → Add Ingress Rules**:

| Câmp | Valoare |
|---|---|
| Source CIDR | `0.0.0.0/0` |
| IP Protocol | TCP |
| Destination Port Range | `80` |

### 3. Instalarea

Conectează-te la VM (din PowerShell pe Windows sau din terminal pe Linux/macOS):

```bash
ssh -i cale/catre/cheia.key ubuntu@IP-PUBLIC
```

(Pe Oracle Linux utilizatorul e `opc` în loc de `ubuntu`.)

Pe VM, ia codul și rulează scriptul de instalare:

```bash
git clone -b claude/beautiful-tesla-c1c3fm https://github.com/sergo871/lets-make-a-website.git
cd lets-make-a-website/chess
sudo bash deploy/oracle-setup.sh
```

Dacă repository-ul e privat, copiază folderul `chess` de pe calculator în loc de `git clone`:

```bash
scp -i cale/catre/cheia.key -r chess ubuntu@IP-PUBLIC:~/
ssh -i cale/catre/cheia.key ubuntu@IP-PUBLIC "cd chess && sudo bash deploy/oracle-setup.sh"
```

Scriptul instalează Node.js, copiază aplicația în `/opt/wizard-chess` și o pornește ca serviciu
(`wizard-chess`) care repornește singur:

- dacă portul 80 e liber, jocul e la **http://IP-PUBLIC/**;
- dacă pe VM rulează deja un site cu nginx pe portul 80, scriptul nu-l atinge: jocul rulează intern
  (portul 8081) și nginx îl publică la **http://IP-PUBLIC/chess/**. Dacă nginx nu poate fi folosit,
  jocul rămâne pe portul 8081 și trebuie deschis și el în Security List.

### 4. Gemini (opțional)

1. Ia o cheie de pe <https://aistudio.google.com> → **Get API key**.
2. Pe VM:

   ```bash
   sudo GEMINI_API_KEY=cheia-ta bash deploy/oracle-setup.sh
   ```

Modelul se schimbă în `/etc/wizard-chess.env` (`GEMINI_MODEL=...`), apoi `sudo systemctl restart wizard-chess`.
Serverul limitează cererile către Gemini (40 pe minut de la aceeași adresă IP), ca nimeni să nu-ți consume cota.

### Comenzi utile pe VM

```bash
sudo systemctl status wizard-chess        # rulează?
sudo journalctl -u wizard-chess -n 50     # jurnalul
sudo systemctl restart wizard-chess       # repornire
git pull && sudo bash deploy/oracle-setup.sh   # actualizare după modificări
```

## Structura

| Fișier | Rol |
|---|---|
| `server.js` | server web fără dependențe + legătura cu Gemini (`/api/config`, `/api/gemini-move`) |
| `index.html`, `style.css` | interfața |
| `app.js` | scena 3D, animațiile și desfășurarea partidei |
| `pieces.js` | piesele 3D, generate din cod |
| `engines.js` | jucătorii: Stockfish (Web Worker) și Gemini |
| `vendor/` | Three.js 0.186.1, chess.js 1.4.0, Stockfish.js 19 (lite, single-threaded), cu licențele lor |
| `deploy/oracle-setup.sh` | instalarea pe Oracle Cloud |

Stockfish este licențiat GPLv3 (vezi `vendor/STOCKFISH-LICENSE.txt`).
