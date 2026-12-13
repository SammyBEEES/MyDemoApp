// Turns noisy marketplace listing titles into short inventory names.
//
//   "LEGO 75359 Star Wars 332nd Ahsoka's Clone Trooper Battle Pack New Sealed NISB."
//   -> "LEGO 75359 Star Wars Ahsoka's Clone Trooper Battle Pack"

const NOISE = [
  /\b(brand new|new sealed|new in box|new in sealed box|nisb|mib|nrfb|nib)\b/gi,
  /\b(case fresh|sealed|never opened|unopened)\b/gi,
  /\b(free (and )?(fast )?shipping|fast shipping|ships fast|free postage)\b/gi,
  /\b(please (read|look)|read (the )?description|l@@k|look at pictures)\b/gi,
  /\b(obo|o\.b\.o\.?|or best offer|best offer)\b/gi,
  /\b(rare|htf|hard to find|vhtf|must see|must have)\b/gi,
  /\b(used|pre-?owned|preowned|excellent condition|great condition|mint)\b/gi,
  /\b(retired|retiring soon|discontinued|sold out|clearance)\b/gi,
  /\b(new)\b/gi,
];

// Emoji, flags, variation selectors and zero-width joiners.
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{20E3}\u{1F1E6}-\u{1F1FF}]/gu;

const tidy = (value) => {
  let text = String(value || '').replace(EMOJI, ' ');
  text = text.replace(/\s*[|]\s*/g, ' - ');
  text = text.replace(/\s+[-\u2013\u2014]\s+/g, ' - ');   // spaced dashes only
  text = text.replace(/[-\u2013\u2014]{2,}/g, ' - ');        // runs of dashes
  text = text.replace(/[*#~`]+/g, ' ');                    // stray symbols
  text = text.replace(/\//g, ' ');
  text = text.replace(/!+/g, '');
  text = text.replace(/,\s*U\.?S\.?A?\.?\s*(?=,|$)/gi, ' ');
  text = text.replace(/\s*,\s*/g, ', ');
  text = text.replace(/(,\s*)+/g, ', ');
  text = text.replace(/\s{2,}/g, ' ');
  return text
    .replace(/^[\s,;:.\-\u2013\u2014]+/, '')
    .replace(/[\s,;:.\-\u2013\u2014]+$/, '')
    .trim();
};

const stripNoise = (value) => {
  let text = ` ${value} `;
  for (const pattern of NOISE) text = text.replace(pattern, ' ');
  return tidy(text.replace(/\s{2,}/g, ' '));
};

const SET_NUMBER = /\b(\d{4,6})\b/;

// LEGO titles get normalised to "LEGO <set> <name>" so every set looks the same.
const simplifyLego = (name, setNumber) => {
  const number = setNumber || (SET_NUMBER.exec(name) || [])[1];
  if (!number) return null;
  let rest = name
    .replace(/\blego\b/gi, ' ')
    .replace(new RegExp(`\\b${number}\\b`, 'g'), ' ')
    .replace(/\b(star wars|technic|city|friends|ninjago|ideas|creator|architecture)\b/gi, ' ')
    .replace(/\b(set|building set|bricks?)\b/gi, ' ');
  rest = stripNoise(rest);
  const theme = /\b(star wars|technic|city|friends|ninjago|ideas|creator|architecture)\b/i.exec(name);
  const parts = ['LEGO', number];
  if (theme) parts.push(theme[1].replace(/\b\w/g, (c) => c.toUpperCase()));
  if (rest) parts.push(rest);
  return parts.join(' ').replace(/\s{2,}/g, ' ').trim();
};

export const simplifyItemName = (rawName, specifics) => {
  const name = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (!name) return '';

  if (/lego/i.test(name)) {
    const lego = simplifyLego(name, specifics?.['Set Number']);
    if (lego) return lego;
  }

  return stripNoise(name);
};
