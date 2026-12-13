import { getEbayProxyUrl } from './ebay';
import { simplifyItemName } from './nameCleanup';

const TIMEOUT_MS = 8000;

const fetchJson = async (url) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const clean = (value) => (typeof value === 'string' ? value.trim() : '');

const firstCategory = (value) => {
  const text = clean(value);
  if (!text) return '';
  const parts = text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith('en:') && !part.startsWith('pt:'));
  return parts[0] || '';
};

// LEGO-style set numbers are printed in titles: "LEGO 75359 Star Wars ...".
const setNumberFromTitle = (title) => {
  const match = String(title || '').match(/\b(\d{4,6})\b/);
  return match ? match[1] : null;
};

const fromEbayCatalog = async (barcode) => {
  try {
    const base = await getEbayProxyUrl();
    const res = await fetch(
      `${base}/api/ebay/catalog?gtin=${encodeURIComponent(barcode)}`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const top = (data?.results || [])[0];
    if (!top?.name) return null;
    const setNumber = setNumberFromTitle(top.name);
    return {
      barcode,
      name: simplifyItemName(top.name, { 'Set Number': setNumber }),
      originalName: top.name,
      description: '',
      category: top.category || '',
      imageUrl: top.imageUrl || null,
      source: 'eBay catalog',
      specifics: setNumber ? { 'Set Number': setNumber } : {},
    };
  } catch {
    return null;
  }
};

const specificsFromUpc = (item) => {
  const out = {};
  if (clean(item.brand)) out.Brand = clean(item.brand);
  if (clean(item.model)) out.Model = clean(item.model);
  if (clean(item.color)) out.Color = clean(item.color);
  if (clean(item.size)) out.Size = clean(item.size);
  return out;
};

const fromOpenFoodFacts = async (barcode) => {
  const data = await fetchJson(
    `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,brands,categories,quantity,image_url`
  );
  const product = data && data.status === 1 ? data.product : null;
  if (!product) return null;

  const name = clean(product.product_name) || clean(product.brands);
  if (!name) return null;

  const descriptionParts = [];
  if (clean(product.brands)) descriptionParts.push(`Brand: ${clean(product.brands)}`);
  if (clean(product.quantity)) descriptionParts.push(`Size: ${clean(product.quantity)}`);

  return {
    barcode,
    name,
    description: descriptionParts.join('\n'),
    category: firstCategory(product.categories),
    imageUrl: clean(product.image_url) || null,
    source: 'Open Food Facts',
    specifics: {
      ...(clean(product.brands) ? { Brand: clean(product.brands) } : {}),
      ...(clean(product.quantity) ? { Size: clean(product.quantity) } : {}),
    },
  };
};

const fromOpenLibrary = async (barcode) => {
  const isbn = barcode.replace(/[^0-9Xx]/g, '');
  if (!isbn) return null;

  const data = await fetchJson(`https://openlibrary.org/isbn/${encodeURIComponent(isbn)}.json`);
  if (!data || !clean(data.title)) return null;

  const title = clean(data.title);
  const descriptionParts = [];
  if (clean(data.subtitle)) descriptionParts.push(clean(data.subtitle));
  if (Array.isArray(data.publishers) && data.publishers.length) {
    descriptionParts.push(`Publisher: ${clean(data.publishers[0])}`);
  }
  if (clean(data.publish_date)) descriptionParts.push(`Published: ${clean(data.publish_date)}`);

  const coverId = Array.isArray(data.covers) ? data.covers[0] : null;

  return {
    barcode,
    name: title,
    description: descriptionParts.join('\n'),
    category: 'Books',
    imageUrl: coverId ? `https://covers.openlibrary.org/b/id/${coverId}-M.jpg` : null,
    source: 'Open Library',
    specifics: {
      ...(Array.isArray(data.authors) && data.authors[0]?.name
        ? { Author: clean(data.authors[0].name) }
        : {}),
      ...(Array.isArray(data.publishers) && data.publishers[0]
        ? { Publisher: clean(data.publishers[0]) }
        : {}),
      ...(clean(data.publish_date) ? { Published: clean(data.publish_date) } : {}),
    },
  };
};

const fromUpcItemDb = async (barcode) => {
  const data = await fetchJson(
    `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(barcode)}`
  );
  const item = data && Array.isArray(data.items) ? data.items[0] : null;
  if (!item) return null;

  const name = clean(item.title);
  if (!name) return null;

  const imageUrl = Array.isArray(item.images) && item.images.length ? clean(item.images[0]) : null;

  return {
    barcode,
    name,
    description: clean(item.description),
    category: firstCategory(item.category),
    imageUrl: imageUrl || null,
    source: 'UPCitemdb',
    specifics: specificsFromUpc(item),
  };
};

export const lookupProduct = async (barcode) => {
  const code = String(barcode || '').trim();
  if (!/^[0-9]{8,14}$/.test(code)) return null;

  const isBook = /^97[89]/.test(code);
  const sources = isBook
    ? [fromEbayCatalog, fromOpenLibrary, fromOpenFoodFacts, fromUpcItemDb]
    : [fromEbayCatalog, fromOpenFoodFacts, fromUpcItemDb, fromOpenLibrary];

  for (const source of sources) {
    const result = await source(code);
    if (result) return result;
  }

  return null;
};

const searchEbayCatalog = async (text) => {
  try {
    const base = await getEbayProxyUrl();
    const res = await fetch(
      `${base}/api/ebay/catalog?q=${encodeURIComponent(text)}`,
      { signal: AbortSignal.timeout(TIMEOUT_MS) }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.results || []).map((result) => {
      const setNumber = setNumberFromTitle(result.name);
      return {
        barcode: '',
        name: simplifyItemName(result.name, { 'Set Number': setNumber }),
        originalName: result.name,
        description: '',
        category: result.category || '',
        imageUrl: result.imageUrl || null,
        source: 'eBay catalog',
        specifics: setNumber ? { 'Set Number': setNumber } : {},
      };
    });
  } catch {
    return [];
  }
};

// All plausible matches for a barcode. eBay's GTIN filter is fuzzy in
// practice, so a scan can return several unrelated sets; the caller lets the
// user pick instead of trusting the first result.
export const lookupBarcodeOptions = async (barcode) => {
  const code = String(barcode || '').trim();
  if (!code) return [];
  try {
    const base = await getEbayProxyUrl();
    const res = await fetch(`${base}/api/ebay/catalog?gtin=${encodeURIComponent(code)}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) {
      const data = await res.json();
      const results = (data?.results || []).filter((entry) => entry?.name);
      if (results.length) {
        return results.map((entry) => {
          const setNumber = setNumberFromTitle(entry.name);
          return {
            barcode: code,
            name: simplifyItemName(entry.name, { 'Set Number': setNumber }),
            originalName: entry.name,
            description: '',
            category: entry.category || '',
            imageUrl: entry.imageUrl || null,
            source: 'eBay catalog',
            specifics: setNumber ? { 'Set Number': setNumber } : {},
          };
        });
      }
    }
  } catch {
    // fall through to the other sources
  }
  const single = await lookupProduct(code);
  return single ? [single] : [];
};

// Free-text product search (used when an item has no barcode to scan).
export const searchProducts = async (query) => {
  const text = String(query || '').trim();
  if (!text) return [];

  const ebayResults = await searchEbayCatalog(text);
  if (ebayResults.length > 0) return ebayResults;

  const data = await fetchJson(
    `https://api.upcitemdb.com/prod/trial/search?s=${encodeURIComponent(text)}&match_mode=0&type=product`
  );
  const items = data && Array.isArray(data.items) ? data.items : [];

  return items
    .slice(0, 10)
    .map((item) => ({
      barcode: clean(item.upc) || clean(item.ean) || '',
      name: clean(item.title),
      description: clean(item.description),
      category: firstCategory(item.category),
      imageUrl: Array.isArray(item.images) && item.images.length ? clean(item.images[0]) : null,
      source: 'UPCitemdb',
      specifics: specificsFromUpc(item),
    }))
    .filter((result) => result.name);
};
