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
TRAILING_MONEY = re.compile(r"\b(\d{2,5})\s?\$")
# Short negotiation lines like "300?" or "how about 250"
SHORT_NUMBER = re.compile(r"^[^a-zA-Z]{0,12}(\d{2,4})\s*(?:\?|$|obo|cash)?$", re.I)
BUYER_HINTS = re.compile(
    r"i'?ll take|i will take|on my way|coming to (pick|get)|picked (it )?up|"
    r"just picked|eta|see you|sounds good|i can (do|pick)|i'?ll be there|cash|venmo|paid",
    re.I,
)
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


IMG_MARK = "@@IMG@@"


def image_entry(src):
    """Describe an <img> reference: photos, stickers, GIFs and remote URLs."""
    src = src.strip()
    if src.startswith("http"):
        return {"f": src, "k": "remote"}
    name = os.path.basename(src)
    if "/stickers_used/" in src:
        kind = "sticker"
    elif "/gifs/" in src:
        kind = "gif"
    else:
        kind = "photo"
    return {"f": name, "k": kind}


def visible_lines(path):
    doc = open(path, encoding="utf8", errors="ignore").read()
    start = doc.find("<body")
    body = doc[start:] if start != -1 else doc
    # Keep image sources as markers so they can be attached to messages.
    body = re.sub(
        r'<img[^>]*?src="([^"]+)"[^>]*>',
        lambda m: f"\n{IMG_MARK}{m.group(1)}\n",
        body,
    )
    text = html_lib.unescape(re.sub(r"<[^>]+>", "\n", body))
    return [line.strip() for line in text.split("\n") if line.strip()]


SOLD = re.compile(r"^(.*?)\s+sold\s+(.+)$", re.I)
YOU_SOLD = re.compile(r"^you sold\s+(.+)$", re.I)
YOU_MARKED = re.compile(r"^you marked the listing as (?:sold|pending)", re.I)


def parse_thread(path):
    lines = visible_lines(path)
    if not lines:
        return None
    title = lines[0]

    # Messages with their following timestamp.
    messages = []
    pending = []
    started = False
    header_images = []
    for line in lines:
        if TIMESTAMP.match(line):
            if not started:
                # The lines before the first timestamp are the export header
                # (thread title, generation date, group photo) - not messages.
                header_images = [
                    image_entry(part.replace(IMG_MARK, ""))
                    for part in pending
                    if part.startswith(IMG_MARK)
                ]
                started = True
                pending = []
                continue
            if pending:
                sender = pending[0]
                images = [
                    image_entry(part.replace(IMG_MARK, ""))
                    for part in pending[1:]
                    if part.startswith(IMG_MARK)
                ]
                body = " ".join(
                    part for part in pending[1:] if not part.startswith(IMG_MARK)
                ).strip()
                if (body or images) and not SYSTEM.search(body):
                    messages.append(
                        {"sender": sender, "body": body, "when": line, "img": images}
                    )
            pending = []
        else:
            pending.append(line)

    system_messages = []
    for index, line in enumerate(lines):
        if TIMESTAMP.match(line) or "·" in line:
            continue
        system_messages.append((line, lines[index + 1] if index + 1 < len(lines) else ""))

    # Determine role from the completion notices: who sold?
    role = None
    sold_item = ""
    sold_when = ""
    for line, when in system_messages:
        if YOU_MARKED.match(line):
            role = "sale"
            continue
        you = YOU_SOLD.match(line)
        if you:
            role = "sale"
            sold_item = you.group(1).strip()
            sold_when = when if TIMESTAMP.match(when) else sold_when
            continue
        sold = SOLD.match(line)
        if sold and "marked" not in line.lower():
            seller = sold.group(1).strip()
            sold_item = sold.group(2).strip()
            sold_when = when if TIMESTAMP.match(when) else sold_when
            if seller.lower() in ("you", "samuel benoit", "samuel"):
                role = "sale"
            else:
                role = "purchase"
            break

    # A "sold" notice means the listing was marked sold — not necessarily to
    # Samuel. Require evidence from Samuel's own messages before calling it a
    # purchase: arranging pickup, agreeing a price, or receiving an address.
    samuel_said = "\n".join(
        m["body"] for m in messages if m["sender"].lower().startswith("samuel")
    )
    buyer_hits = len(BUYER_HINTS.findall(samuel_said))

    address_tmp = ""
    for message in messages:
        if message["sender"].lower().startswith("samuel"):
            continue
        for line in message["body"].split("\n"):
            lowered_line = line.lower()
            has_zip = bool(ZIP.search(line)) and len(line) < 90
            looks_like_address = bool(STREET.search(line)) or bool(
                re.search(r",\s*[A-Za-z .]{2,20},\s*[A-Z]{2}\b", line)
            )
            if has_zip and looks_like_address and "samuel benoit" not in lowered_line:
                address_tmp = line.strip()
                break
        if address_tmp:
            break

    message_count = len(messages)

    if role == "sale":
        confidence = "sale"
    elif address_tmp:
        confidence = "purchase"
    elif buyer_hits >= 2 and message_count >= 5:
        confidence = "purchase"
    elif buyer_hits >= 2:
        # Short thread, no address: looks like intent but not proof.
        confidence = "weak"
    elif role == "purchase" and buyer_hits >= 1 and message_count >= 5:
        confidence = "likely"
    elif role == "purchase" and message_count >= 8:
        # Long negotiation with a sold notice: usually a real deal.
        confidence = "likely"
    elif role == "purchase":
        confidence = "maybe"
    else:
        confidence = None

    other_replies = [
        m for m in messages if not m["sender"].lower().startswith("samuel")
    ]
    if confidence is None and not other_replies and not address_tmp:
        # Nobody ever replied: an unanswered enquiry cannot be a deal.
        confidence = "no_reply"
        role = "unknown"
    elif confidence is None:
        # No sold notice: keep it, flagged, so nothing is silently dropped.
        quick_money = MONEY.findall(" ".join(m["body"] for m in messages))
        # Never drop a thread: zero-signal ones are kept as "none" so the
        # review page can show every conversation if needed.
        if buyer_hits > 0 or address_tmp or quick_money:
            confidence = "unclassified"
        else:
            confidence = "none"
        role = "unknown"
    if confidence == "sale":
        role = "sale"
    elif confidence in ("unclassified", "none", "no_reply", "weak"):
        role = "unknown"
    else:
        role = "purchase"

    def parsed_time(value):
        try:
            return datetime.strptime(value, "%b %d, %Y %I:%M:%S %p")
        except ValueError:
            return None

    when = parsed_time(sold_when)
    if when is None:
        dated = [parsed_time(m["when"]) for m in messages if parsed_time(m["when"])]
        when = dated[-1] if dated else None

    others = [
        m["sender"]
        for m in messages
        if not m["sender"].lower().startswith("samuel")
    ]
    counterparty = others[0] if others else (title.split("·")[0].strip() if "·" in title else "")

    item = sold_item or (title.split("·", 1)[1].strip() if "·" in title else title)

    joined = "\n".join(m["body"] for m in messages)
    prices = [int(v) for v in MONEY.findall(joined)]
    prices += [int(v) for v in BARE_MONEY.findall(joined)]
    for message in messages:
        body = message["body"].strip()
        if len(body) <= 24:
            match = SHORT_NUMBER.match(body)
            if match:
                prices.append(int(match.group(1)))
    title_price = MONEY.search(item)
    if title_price:
        prices.append(int(title_price.group(1)))

    # What the seller was asking. Facebook does not export the listing itself,
    # but price-change notices ("reduced the price to $120 for ...") and a
    # listing title carrying a price do survive in the chat.
    asking = ""
    for pattern in (
        r"reduced the price to \$([\d,]+)",
        r"changed the listing title to[^\n]*?\$([\d,]+)",
    ):
        match = re.search(pattern, joined, re.I)
        if match:
            asking = match.group(1).replace(",", "")
            break
    if not asking:
        # Sellers often answer with just the number ("40", "35 obo").
        for message in messages:
            if message["sender"].lower().startswith("samuel"):
                continue
            body = message["body"].strip()
            if len(body) <= 24:
                match = SHORT_NUMBER.match(body)
                if match:
                    value = int(match.group(1))
                    if 5 <= value <= 5000:
                        asking = str(value)
                        break
    if not asking:
        # Otherwise the first price the other side quoted is their ask: that is
        # what was on the listing, before any haggling. Sellers write both
        # "$40" and "40$", so accept either.
        for message in messages:
            if message["sender"].lower().startswith("samuel"):
                continue
            match = MONEY.search(message["body"]) or TRAILING_MONEY.search(message["body"])
            if match:
                candidate_price = int(match.group(1).replace(",", ""))
                if 5 <= candidate_price <= 5000:
                    asking = str(candidate_price)
                    break
    if not asking:
        title_match = MONEY.search(item)
        if title_match:
            asking = title_match.group(1)
    prices = [p for p in prices if 5 <= p <= 5000]
    prices_present = bool(prices)

    address = address_tmp

    snippet = " | ".join(m["body"][:90] for m in messages[-3:])[:240]

    # Card thumbnail: the thread/listing image if there is one, else the first
    # photo anyone sent.
    photo = header_images[0]["f"] if header_images else ""
    if not photo:
        for message in messages:
            if message.get("img"):
                photo = message["img"][0]["f"]
                break

    # Compact transcript so the review page can show the conversation.
    transcript = [
        {"w": m["when"], "s": m["sender"], "t": m["body"][:400], "img": m.get("img") or []}
        for m in messages
    ]

    return {
        "role": role,
        "date": when.strftime("%Y-%m-%d") if when else "",
        "counterparty": counterparty,
        "item": item[:120],
        "price": prices[-1] if prices else "",
        "asking": asking,
        "address": address,
        "confidence": confidence,
        "messages": message_count,
        "signals": {
            "sold_notice": role in ("purchase", "sale"),
            "buyer_hints": buyer_hits,
            "address": bool(address_tmp),
            "price": bool(prices),
        },
        "score": (
            (1 if prices else 0) * 2
            + (3 if address else 0)
            + buyer_hits
            + min(message_count, 12) / 2
        ),
        "snippet": snippet,
        "photo": photo,
        "transcript": transcript,
        "thread": os.path.basename(os.path.dirname(path)),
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
    purchases = [r for r in rows if r["role"] == "purchase"]
    sales = [r for r in rows if r["role"] == "sale"]

    columns = [
        "role",
        "confidence",
        "date",
        "counterparty",
        "item",
        "price",
        "asking",
        "address",
        "score",
        "pickup_signals",
        "messages",
        "signals",
        "snippet",
        "photo",
        "transcript",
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
    strong = [r for r in purchases if r.get("confidence") == "purchase"]
    likely = [r for r in purchases if r.get("confidence") == "likely"]
    maybe = [r for r in purchases if r.get("confidence") == "maybe"]
    print(
        f"threads={len(files)} purchases={len(purchases)} "
        f"(strong={len(strong)} likely={len(likely)} maybe={len(maybe)}) "
        f"sales={len(sales)} with_price={len(with_price)} with_address={len(with_address)}"
    )
    print(f"written: {OUT}")
    print(f"written: {OUT}.json")


if __name__ == "__main__":
    sys.exit(main())
