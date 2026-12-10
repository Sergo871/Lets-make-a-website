#!/usr/bin/env python3
"""Caută pe Google Maps afaceri a căror fișă nu are link către un site.

ATENȚIE: asta NU înseamnă că afacerea nu are site. Multe au unul, dar
proprietarul nu l-a adăugat niciodată în fișa Google. Verifică fiecare
candidat (caută numele pe Google) înainte să-l contactezi.

Folosire:
    python3 tools/find_prospects.py "Тирасполь" --what кафе ресторан пиццерия
    python3 tools/find_prospects.py "Кишинёв" --csv clienti.csv

Întoarce afacerile fără link de site în fișă, sortate după recenzii.
"""

import argparse
import csv
import json
import re
import subprocess
import sys
import time
import urllib.parse

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/130.0 Safari/537.36")
CONSENT = "SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg"

# Centrele orașelor, ca să știe Google unde să caute, și limba în care se
# caută acolo (Google întoarce fișele în limba cerută).
CITIES = {
    # Moldova și Transnistria — se caută în rusă
    "бендеры": (46.8228, 29.4820, "ru"),
    "тирасполь": (46.8403, 29.6433, "ru"),
    "рыбница": (47.7667, 29.0000, "ru"),
    "дубоссары": (47.2667, 29.1667, "ru"),
    "слободзея": (46.7333, 29.7000, "ru"),
    "кишинёв": (47.0245, 28.8323, "ru"),
    "кишинев": (47.0245, 28.8323, "ru"),
    "бельцы": (47.7615, 27.9292, "ru"),
    "комрат": (46.2983, 28.6592, "ru"),
    "кагул": (45.9042, 28.1944, "ru"),
    "унгены": (47.2050, 27.8000, "ru"),
    "орхей": (47.3831, 28.8236, "ru"),
    # România — se caută în română
    "bucurești": (44.4268, 26.1025, "ro"),
    "bucuresti": (44.4268, 26.1025, "ro"),
    "cluj": (46.7712, 23.6236, "ro"),
    "cluj-napoca": (46.7712, 23.6236, "ro"),
    "iași": (47.1585, 27.6014, "ro"),
    "iasi": (47.1585, 27.6014, "ro"),
    "timișoara": (45.7489, 21.2087, "ro"),
    "timisoara": (45.7489, 21.2087, "ro"),
    "constanța": (44.1598, 28.6348, "ro"),
    "constanta": (44.1598, 28.6348, "ro"),
    "brașov": (45.6427, 25.5887, "ro"),
    "brasov": (45.6427, 25.5887, "ro"),
    "oradea": (47.0465, 21.9189, "ro"),
    "sibiu": (45.7983, 24.1256, "ro"),
    "craiova": (44.3302, 23.7949, "ro"),
    "galați": (45.4353, 28.0080, "ro"),
    "galati": (45.4353, 28.0080, "ro"),
    "ploiești": (44.9369, 26.0125, "ro"),
    "ploiesti": (44.9369, 26.0125, "ro"),
    "arad": (46.1866, 21.3123, "ro"),
    # Diaspora românească — afaceri ținute de români, în orașe mari din vest.
    # Proprietarul vorbește româna și plătește în euro sau lire.
    "roma": (41.9028, 12.4964, "dia"),
    "milano": (45.4642, 9.1900, "dia"),
    "torino": (45.0703, 7.6869, "dia"),
    "madrid": (40.4168, -3.7038, "dia"),
    "barcelona": (41.3851, 2.1734, "dia"),
    "londra": (51.5074, -0.1278, "dia"),
    "london": (51.5074, -0.1278, "dia"),
    "dublin": (53.3498, -6.2603, "dia"),
    "berlin": (52.5200, 13.4050, "dia"),
    "münchen": (48.1351, 11.5820, "dia"),
    "munchen": (48.1351, 11.5820, "dia"),
    "paris": (48.8566, 2.3522, "dia"),
    "bruxelles": (50.8503, 4.3517, "dia"),
    "viena": (48.2082, 16.3738, "dia"),
}

# Ce se caută implicit, pe limbă.
DEFAULT_WHAT = {
    "ru": ["кафе", "ресторан", "пиццерия", "суши", "бар", "кофейня"],
    "ro": ["restaurant", "cafenea", "pizzerie", "bar", "cofetărie", "bistro"],
    "dia": ["restaurant romanesc", "magazin romanesc", "produse romanesti",
            "carmangerie romaneasca", "brutarie romaneasca", "alimentara romaneasca"],
}

# Gazde care apar în fișă dar nu sunt site-ul afacerii.
NOT_A_SITE = re.compile(
    r"google\.com|gstatic\.com|googleusercontent|google\.ru|goo\.gl|"
    r"instagram\.com|facebook\.com|fb\.me|vk\.com|t\.me|telegram|wa\.me", re.I)
# Un "nume" care începe cu un cuvânt de stradă e de fapt o adresă prinsă
# greșit, nu o afacere.
STREET = re.compile(
    r"(Strada|Str\\.|Bulevardul|Bd\\.|Calea|Piața|Piata|Șoseaua|Soseaua|Aleea|"
    r"Splaiul|Intrarea|ул\\.|улица|бульвар|бул\\.|переулок|Via|Viale|Corso|C\\.so|"
    r"Calle|Carrer|Avenida|Av\\.|Plaza|Rue|Street|Road|Lane|Avenue)\\b", re.I)
SOCIAL = re.compile(r"instagram|facebook|vk\.com|t\.me|telegram", re.I)


def fetch(query, lat, lon, lang="ru"):
    url = "https://www.google.com/search?" + urllib.parse.urlencode({
        "tbm": "map", "hl": lang, "q": query,
        "pb": (f"!4m12!1m3!1d14000!2d{lon}!3d{lat}!2m3!1f0!2f0!3f0"
               "!3m2!1i1280!2i800!4f13.1!7i20!10b1"),
    })
    try:
        out = subprocess.run(["curl", "-sS", "-m", "40", "-A", UA, "-b", CONSENT, url],
                             capture_output=True)
    except FileNotFoundError:
        sys.exit("Lipsește 'curl'. Pe Windows 10/11 vine instalat; altfel: https://curl.se/download.html")
    # Decodăm noi, în UTF-8: pe Windows codificarea locală strică textul rusesc.
    text = out.stdout.decode("utf-8", "replace")
    if not text:
        print("  (fără răspuns de la Google)", file=sys.stderr)
        return ""
    return text[text.index("\n") + 1:] if "\n" in text else ""


def find_places(raw):
    """Găsește perechile (nume, adresă) din răspuns, fără să depindă de limbă.

    Google scrie adresa fiecărei fișe de două ori: o dată cu numele în față
    ("Dei Frati, Piața George Enescu 16, Brașov, România") și o dată fără
    ("Piața George Enescu 16, Brașov, România"). Diferența dintre ele este
    exact numele, așa că nu trebuie să știm cum se cheamă străzile în fiecare
    țară — merge la fel în România, Spania sau Italia.
    """
    strings = set(re.findall(r'"((?:[^"\\]|\\.){6,140})"', raw))
    tails = {t for t in strings if t.count(",") >= 1}
    pairs = []
    for full in strings:
        if full.count(",") < 2:
            continue
        for tail in tails:
            if full != tail and full.endswith(", " + tail):
                name = full[: -len(tail) - 2].strip(" ,")
                # Numele nu conține virgulă și nu e un cod poștal sau un plus code.
                if (name and "," not in name and len(name) >= 3
                        and not name[0].isdigit()
                        and not re.fullmatch(r"[A-Z0-9+]{4,9}", name)
                        and not name.startswith("http")
                        and not STREET.match(name)):
                    pairs.append((name.replace("\\u0026", "&"), tail))
                break
    return pairs


def parse(raw):
    """Scoate datele fiecărei afaceri din răspunsul Google Maps.

    Fiecare fișă e marcată de un identificator de forma 0x…:0x…, scris chiar
    între datele afacerii (recenzii, site) și numele cu adresa ei. Luăm deci
    o fereastră strânsă în jurul acelui marcaj; fără ea, site-ul unui local
    s-ar lipi de vecinul lui din listă.
    """
    seen_ids = set()
    bounds = []
    for m in re.finditer(r'"(0x[0-9a-f]+:0x[0-9a-f]+)"', raw):
        if m.group(1) not in seen_ids:   # fiecare id apare de două ori
            seen_ids.add(m.group(1))
            bounds.append(m.start())

    places = {}
    for name, street in find_places(raw):
        at = raw.find('"%s, %s"' % (name, street))
        if at < 0:
            continue
        anchor = max((b for b in bounds if b <= at), default=at)
        window = raw[max(0, anchor - 1200):anchor + 1200]
        # Rusă: "Отзывов: 573".  Română: "288 recenzii".  Engleză: "288 reviews".
        # Mia se scrie cu spațiu neîntrerupt sau punct, după limbă.
        reviews = (re.search(r"Отзывов: ?([\d\u00a0 .,]{1,9})\"", window)
                   or re.search(r"\"([\d\u00a0 .,]{1,9}) recenzii\"", window)
                   or re.search(r"\"([\d\u00a0 .,]{1,9}) reviews\"", window))
        # Nota apare ca 4.6 sau, în română, 4,6.
        rating_m = re.search(r",(\d[.,]\d),\[", window)
        rating = rating_m.group(1).replace(",", ".") if rating_m else ""
        urls = re.findall(r'"(https?://[^"\\]{5,90})"', window)

        # Telefonul nu se leagă sigur de fișa potrivită în acest răspuns, așa
        # că dăm un link către fișa reală, unde numărul e de încredere.
        row = {
            "name": name,
            "address": street,
            "reviews": int(re.sub(r"\D", "", reviews.group(1))) if reviews else 0,
            "rating": rating,
            "site": next((u for u in urls if not NOT_A_SITE.search(u)), ""),
            "social": next((u for u in urls if SOCIAL.search(u)), ""),
            "maps": "https://www.google.com/maps/search/?api=1&query=" +
                    urllib.parse.quote(f"{name} {street}"),
        }
        key = (name, street)
        old = places.get(key)
        # Păstrează varianta cu cele mai multe date.
        if not old or sum(bool(v) for v in row.values()) > sum(bool(v) for v in old.values()):
            places[key] = row
    return places


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("city", help="orașul (ex. Тирасполь, București, Cluj)")
    parser.add_argument("--what", nargs="+", default=None,
                        help="ce tipuri de afaceri cauți (implicit: după limba orașului)")
    parser.add_argument("--min-reviews", type=int, default=20,
                        help="ignoră afacerile cu mai puține recenzii (implicit 20)")
    parser.add_argument("--csv", help="salvează rezultatul într-un fișier CSV")
    parser.add_argument("--all", action="store_true",
                        help="arată și afacerile care au deja site")
    args = parser.parse_args()

    # Consola Windows nu scrie chirilice cu codificarea ei implicită.
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    key = args.city.lower()
    if key not in CITIES:
        sys.exit(f"Oraș necunoscut: {args.city}\nCunoscute: {', '.join(CITIES)}")
    lat, lon, lang = CITIES[key]
    what_list = args.what or DEFAULT_WHAT[lang]
    hl = "ro" if lang in ("ro", "dia") else lang

    found = {}
    for what in what_list:
        print(f"caut: {what} {args.city} …", file=sys.stderr)
        raw = fetch(f"{what} {args.city}", lat, lon, hl)
        if raw:
            found.update(parse(raw))
        time.sleep(1)

    rows = [r for r in found.values() if r["reviews"] >= args.min_reviews]
    if not args.all:
        rows = [r for r in rows if not r["site"]]
    rows.sort(key=lambda r: -r["reviews"])

    if not rows:
        print("Nimic găsit. Încearcă --min-reviews mai mic sau alte categorii.")
        return

    print(f"\n{'НАЗВАНИЕ':34} {'ОТЗ':>5} {'РЕЙТ':>5}  {'АДРЕС':32} СОЦСЕТИ/САЙТ")
    print("-" * 110)
    for r in rows:
        social = "Instagram" if "instagram" in r["social"] else (
            "Facebook" if "facebook" in r["social"] else ("соцсеть" if r["social"] else ""))
        print(f"{r['name'][:34]:34} {r['reviews']:>5} {r['rating']:>5}  "
              f"{r['address'][:32]:32} {social or r['site'][:34]}")

    print(f"\n{len(rows)} candidați în {args.city} — fișa Google nu arată un site.")
    print("ATENȚIE: mulți pot avea totuși site. Verifică fiecare înainte de a-l contacta.")

    if args.csv:
        with open(args.csv, "w", newline="", encoding="utf-8-sig") as fh:
            writer = csv.DictWriter(fh, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)
        print(f"Salvat: {args.csv}")


if __name__ == "__main__":
    main()
