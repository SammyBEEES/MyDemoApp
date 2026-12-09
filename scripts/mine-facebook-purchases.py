#!/usr/bin/env python3
"""One-off: mine Facebook Marketplace message threads for purchases.

The export's thread titles start with the listing owner's name:
  "Samuel · LEGO ..."  -> Samuel was selling (skip)
  "Aaron · Transformers Lot" -> Samuel was buying (candidate)

Outputs a CSV for review; nothing is written to the inventory.
"""
import csv
import html as html_lib
import json
import os
import re
import sys
from datetime import datetime

ROOT = os.environ.get(
    "FB_MESSAGES_DIR", "/home/sammyb/data/facebook/messages"
)
OUT = os.environ.get("FB_OUT", "/home/sammyb/data/facebook/purchase-candidates.csv")

TIMESTAMP = re.compile(
    r"^[A-Z][a-z]{2} \d{1,2}, \d{4} \d{1,2}:\d{2}:\d{2}\s?(?:am|pm)$"
)
MONEY = re.compile(r"\$\s?(\d{1,5})(?:\.\d{2})?")
BARE_MONEY = re.compile(r"\b(\d{2,4})\s?(?:cash|dollars|obo|each|for all|for the)\b", re.I)
# Short negotiation lines like "300?" or "how about 250"
SHORT_NUMBER = re.compile(r"^[^a-zA-Z]{0,12}(\d{2,4})\s*(?:\?|$|obo|cash)?$", re.I)
SYSTEM = re.compile(
    r"started this chat|sold |reacted to|sent an attachment|changed the (subject|theme)|"
    r"joined the (group|chat)|left the (group|chat)|\bYou (sent|created)\b",
    re.I,
)
STREET = re.compile(
    r"\b\d{1,6}\s+[A-Za-z0-9.'\- ]{2,40}?\b(?:st|street|rd|road|ave|avenue|dr|drive|"
    r"ln|lane|blvd|way|ct|court|ter|terrace|pl|place|cir|circle)\b\.?",
    re.I,
)
ZIP = re.compile(r"\b(\d{5})\b")
PICKUP_WORDS = re.compile(
    r"pick(ed|ing)?\s?up|on my way|come get|i'?ll take|i will take|meet (me|you)|"
    r"thanks? (again|for)|pleasure|venmo|cash|paid|see you",
    re.I,
)


def visible_lines(path):
    doc = open(path, encoding="utf8", errors="ignore").read()
    start = doc.find("<body")
    body = doc[start:] if start != -1 else doc
    text = html_lib.unescape(re.sub(r"<[^>]+>", "\n", body))
    return [line.strip() for line in text.split("\n") if line.strip()]


def parse_thread(path):
    lines = visible_lines(path)
    if not lines:
        return None
    title = lines[0]
    if "·" not in title:
        return None
    owner, item = [part.strip() for part in title.split("·", 1)]
    if owner.lower().startswith("samuel"):
        return None  # Samuel was the seller here

    messages = []
    pending = []
    for line in lines:
        if TIMESTAMP.match(line):
            if pending:
                sender = pending[0]
                body = " ".join(pending[1:]).strip()
                if body and not SYSTEM.search(body):
                    messages.append({"sender": sender, "body": body, "when": line})
            pending = []
        else:
            pending.append(line)

    if not messages:
        return None

    def parsed_time(value):
        try:
            return datetime.strptime(value, "%b %d, %Y %I:%M:%S %p")
        except ValueError:
            return None

    dated = [m for m in messages if parsed_time(m["when"])]
    when = parsed_time(dated[-1]["when"]) if dated else None

    joined = "\n".join(m["body"] for m in messages)
    title_price = MONEY.search(item)

    # Prices: explicit "$x", "x each/obo", or short haggling lines ("300?").
    prices = [int(v) for v in MONEY.findall(joined)]
    prices += [int(v) for v in BARE_MONEY.findall(joined)]
    for message in messages:
        body = message["body"].strip()
        if len(body) <= 24:
            match = SHORT_NUMBER.match(body)
            if match:
                prices.append(int(match.group(1)))
    if title_price:
        prices.append(int(title_price.group(1)))
    prices = [p for p in prices if 5 <= p <= 5000]

    # Address must come from the other person (not Samuel's own details),
    # and should look like a real delivery address.
    address = ""
    for message in messages:
        if message["sender"].lower().startswith("samuel"):
            continue
        for line in message["body"].split("\n"):
            lowered = line.lower()
            has_zip = bool(ZIP.search(line)) and len(line) < 90
            looks_like_address = bool(STREET.search(line)) or bool(
                re.search(r",\s*[A-Za-z .]{2,20},\s*[A-Z]{2}\b", line)
            )
            if has_zip and looks_like_address and "samuel benoit" not in lowered:
                address = line.strip()
                break
        if address:
            break

    pickups = len(PICKUP_WORDS.findall(joined))
    has_address = 1 if address else 0
    has_price = 1 if prices else 0

    snippet_parts = [m["body"] for m in messages[-3:]]
    snippet = " | ".join(part[:90] for part in snippet_parts)[:240]

    return {
        "date": when.strftime("%Y-%m-%d") if when else "",
        "counterparty": owner,
        "item": item,
        "price": prices[-1] if prices else "",
        "address": address,
        "pickup_signals": pickups,
        "snippet": snippet,
        "thread": os.path.basename(os.path.dirname(path)),
        "score": has_price * 2 + has_address * 3 + min(pickups, 4),
    }


def main():
    by_thread = {}
    for dirpath, _, names in os.walk(ROOT):
        for name in names:
            if name.startswith("message_") and name.endswith(".html"):
                path = os.path.join(dirpath, name)
                thread = os.path.basename(dirpath)
                size = os.path.getsize(path)
                if thread not in by_thread or size > by_thread[thread][1]:
                    by_thread[thread] = (path, size)
    files = [entry[0] for entry in by_thread.values()]

    rows = []
    for path in files:
        entry = parse_thread(path)
        if entry:
            rows.append(entry)

    rows.sort(key=lambda r: (r["score"], r["date"]), reverse=True)

    columns = [
        "date",
        "counterparty",
        "item",
        "price",
        "address",
        "score",
        "pickup_signals",
        "snippet",
        "thread",
    ]
    with open(OUT + ".json", "w", encoding="utf8") as handle:
        json.dump(rows, handle, indent=1)

    with open(OUT, "w", newline="", encoding="utf8") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns)
        writer.writeheader()
        writer.writerows(rows)

    strong = [r for r in rows if r["score"] >= 5]
    with_price = [r for r in rows if r["price"]]
    with_address = [r for r in rows if r["address"]]
    print(
        f"threads={len(files)} candidates={len(rows)} "
        f"with_price={len(with_price)} with_address={len(with_address)} strong={len(strong)}"
    )
    print(f"written: {OUT}")
    print(f"written: {OUT}.json")


if __name__ == "__main__":
    sys.exit(main())
