// Facebook Marketplace bulk upload wants a broad category, not the eBay
// taxonomy the barcode lookups return ("LEGO (R) Complete Sets & Packs").
// This maps both the stored category and the item name onto the buckets the
// spreadsheet recognises.

const RULES = [
  [
    /lego|minifig|playset|building (?:toy|set)|action figure|funko|plush|doll|board game|puzzle|hot wheels|nerf|toy\b|transformers?\b|robot\b|gundam|chogokin|mega bloks|power rangers|beyblade|pok[eé]mon|yu-?gi-?oh|die-?cast|model kit|statue|bobblehead/i,
    'Toys & Games',
  ],

  [
    /theremin|synthesi[sz]er|synth\b|keyboard (?:controller|piano)|guitar|bass guitar|ukulele|mandolin|violin|saxophone|sax\b|trumpet|trombone|flute|clarinet|drum(?:s| kit)?\b|piano|amplifier|amp\b|pedal\b|mixer\b|audio interface|turntable|looper|vocoder|midi/i,
    'Musical Instruments',
  ],

  [
    /playstation|ps[345]\b|xbox|nintendo|switch\b|game ?boy|video game|controller\b|joy-?con|steam deck/i,
    'Video Games',
  ],

  [
    /camera|lens\b|camcorder|dslr|mirrorless|gopro|drone|tripod|monitor\b|television|\btv\b|speaker|headphone|earbud|microphone|\bmic\b|phone\b|tablet|laptop|computer|printer|scanner|hard drive|\bssd\b|charger|cable|adapter|battery|projector|ring light|led light|graphics card|router|webcam|gimbal|speedbooster|recorder|handycam/i,
    'Electronics',
  ],

  [/book\b|novel|dvd|blu-?ray|vinyl|cd\b|comic/i, 'Books & Media'],

  [/sofa|couch|chair|desk\b|table\b|lamp\b|shelf|bookcase|dresser|bed\b|mattress|furniture/i, 'Furniture'],

  [/shirt|jacket|shoe|sneaker|boot\b|hat\b|dress|coat|pants|jeans/i, 'Clothing & Accessories'],

  [/bike|bicycle|tent\b|kayak|treadmill|dumbbell|weight|golf|fishing|ski\b|snowboard/i, 'Sporting Goods'],

  [/perfume|makeup|cosmetic|skincare|shampoo/i, 'Health & Beauty'],

  [/stroller|crib|baby|toddler/i, 'Baby & Kids'],

  [/\bdog\b|\bcat\b|pet\b|aquarium|fish tank/i, 'Pet Supplies'],

  [/drill\b|saw\b|wrench|socket|tool\b|ladder|hardware/i, 'Home & Garden'],

  [/mug|plate|kitchen|cookware|vacuum|blender|garden|plant pot/i, 'Home & Garden'],

  [/stamp|coin\b|collectible|memorabilia|poster|trading card/i, 'Collectibles'],
];

const CATEGORY_HINTS = [
  [/lego|building toy|action figure|toy/i, 'Toys & Games'],
  [/camera|photo|electronic|audio|computer/i, 'Electronics'],
  [/video game/i, 'Video Games'],
  [/instrument|music/i, 'Musical Instruments'],
  [/book|media|movie/i, 'Books & Media'],
  [/furniture/i, 'Furniture'],
  [/clothing|apparel/i, 'Clothing & Accessories'],
];

/**
 * Best-guess Marketplace category for an item.
 * Returns '' when nothing sensible can be inferred, so the spreadsheet cell
 * stays blank rather than being filled with something wrong.
 */
export const marketplaceCategory = (item) => {
  if (!item) return '';
  const name = String(item.name || '');
  const stored = String(item.category || '');

  // An explicit stored category wins when it looks like a Marketplace bucket.
  if (stored && !/^ebay$/i.test(stored.trim())) {
    for (const [pattern, category] of CATEGORY_HINTS) {
      if (pattern.test(stored)) return category;
    }
  }

  for (const [pattern, category] of RULES) {
    if (pattern.test(name)) return category;
  }

  // Fall back to a stored category that already looks like a bucket name.
  if (/toys|electronics|furniture|clothing|media|instrument|games/i.test(stored)) {
    return stored.trim();
  }

  return '';
};
