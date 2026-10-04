#!/usr/bin/env python3
"""Caută pe Google Maps afaceri care nu au site — clienți potențiali.

Folosire:
    python3 tools/find_prospects.py "Тирасполь" --what кафе ресторан пиццерия
    python3 tools/find_prospects.py "Кишинёв" --csv clienti.csv

Întoarce doar afacerile fără site (sau cu Instagram/Facebook în loc de site),
sortate după numărul de recenzii — cele cu mulți clienți și fără site primele.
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

# Centrele orașelor, ca să știe Google unde să caute.
CITIES = {
    "бендеры": (46.8228, 29.4820),
    "тирасполь": (46.8403, 29.6433),
    "рыбница": (47.7667, 29.0000),
    "дубоссары": (47.2667, 29.1667),
    "слободзея": (46.7333, 29.7000),
    "кишинёв": (47.0245, 28.8323),
    "кишинев": (47.0245, 28.8323),
    "бельцы": (47.7615, 27.9292),
    "комрат": (46.2983, 28.6592),
    "кагул": (45.9042, 28.1944),
    "унгены": (47.2050, 27.8000),
    "орхей": (47.3831, 28.8236),
}

# Gazde care apar în fișă dar nu sunt site-ul afacerii.
NOT_A_SITE = re.compile(
    r"google\.com|gstatic\.com|googleusercontent|google\.ru|goo\.gl|"
    r"instagram\.com|facebook\.com|fb\.me|vk\.com|t\.me|telegram|wa\.me", re.I)
SOCIAL = re.compile(r"instagram|facebook|vk\.com|t\.me|telegram", re.I)


def fetch(query, lat, lon):
    url = "https://www.google.com/search?" + urllib.parse.urlencode({
        "tbm": "map", "hl": "ru", "q": query,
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


# Adresa completă a fiecărei fișe: "Nume, strada, [oraș,] țara".
ADDRESS = re.compile(r'"([^"]{3,60}?), ((?:Strada|Bulevardul|ул\.|str\.|бул\.)[^"]{2,60}?), '
                     r'([^"]{0,40}?(?:Молдова|Moldova))"')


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
    for match in ADDRESS.finditer(raw):
        name, street = match.group(1).strip(" ,"), match.group(2)
        if not name or name.startswith(("Strada", "ул.", "http")) or \
                re.fullmatch(r"[A-Z0-9+]{4,9}", name):
            continue
        name = name.replace("\\u0026", "&")

        anchor = max((b for b in bounds if b <= match.start()), default=match.start())
        window = raw[max(0, anchor - 1200):anchor + 1200]
        # Mia se scrie cu spațiu neîntrerupt: "Отзывов: 1 289".
        reviews = re.search(r"Отзывов: ([\d  ]+)", window)
        rating = re.search(r",(\d\.\d),\[", window)
        urls = re.findall(r'"(https?://[^"\\]{5,90})"', window)

        # Telefonul nu se leagă sigur de fișa potrivită în acest răspuns, așa
        # că dăm un link către fișa reală, unde numărul e de încredere.
        row = {
            "name": name,
            "address": street,
            "reviews": int(re.sub(r"\D", "", reviews.group(1))) if reviews else 0,
            "rating": rating.group(1) if rating else "",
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
    parser.add_argument("city", help="orașul, în rusă (ex. Тирасполь)")
    parser.add_argument("--what", nargs="+",
                        default=["кафе", "ресторан", "пиццерия", "суши", "бар", "кофейня"],
                        help="ce tipuri de afaceri cauți")
    parser.add_argument("--min-reviews", type=int, default=20,
                        help="ignoră afacerile cu mai puține recenzii (implicit 20)")
    parser.add_argument("--csv", help="salvează rezultatul într-un fișier CSV")
    parser.add_argument("--all", action="store_true",
                        help="arată și afacerile care au deja site")
    args = parser.parse_args()

    # Consola Windows nu scrie chirilice cu codificarea ei implicită.
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    key = args.city.lower().replace("ё", "ё")
    if key not in CITIES:
        sys.exit(f"Oraș necunoscut: {args.city}\nCunoscute: {', '.join(CITIES)}")
    lat, lon = CITIES[key]

    found = {}
    for what in args.what:
        print(f"caut: {what} {args.city} …", file=sys.stderr)
        raw = fetch(f"{what} {args.city}", lat, lon)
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

    print(f"\n{len(rows)} потенциальных клиентов в городе {args.city}")

    if args.csv:
        with open(args.csv, "w", newline="", encoding="utf-8-sig") as fh:
            writer = csv.DictWriter(fh, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)
        print(f"Сохранено: {args.csv}")


if __name__ == "__main__":
    main()
