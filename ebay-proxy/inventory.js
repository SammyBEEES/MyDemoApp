import './env.js';
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, 'server-data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'inventory.db');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = FULL;');


// Called by the eBay listing route after a successful AddFixedPriceItem.
export const markItemListed = (itemId, listingId, price) => {
  try {
    const timestamp = Date.now();
    db.prepare(
      `UPDATE items SET ebayItemId = ?, listingStatus = 'listed', listedPrice = ?, listedAt = ?, updatedAt = ?
       WHERE id = ?`
    ).run(String(listingId), Number(price) || 0, timestamp, timestamp, itemId);
    return true;
  } catch (error) {
    console.error('[inventory] could not mark item listed:', error.message);
    return false;
  }
};
db.exec('PRAGMA foreign_keys = ON;');
db.exec(`
  CREATE TABLE IF NOT EXISTS boxes (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    createdAt INTEGER,
    updatedAt INTEGER
  );

  CREATE TABLE IF NOT EXISTS purchases (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT,
    cost REAL NOT NULL DEFAULT 0,
    quantity INTEGER,
    distanceDriven REAL,
    purchaseDate INTEGER,
    supplier TEXT,
    notes TEXT,
    photoUris TEXT,
    facebookThread TEXT,
    shipped INTEGER DEFAULT 0,
    shippingCost REAL,
    trackingNumber TEXT,
    createdAt INTEGER,
    updatedAt INTEGER
  );

  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY NOT NULL,
    boxId TEXT,
    purchaseId TEXT,
    name TEXT NOT NULL,
    description TEXT,
    quantity INTEGER DEFAULT 1,
    location TEXT,
    category TEXT,
    barcode TEXT,
    imageUri TEXT,
    shippingStatus TEXT DEFAULT 'pending',
    ebayItemId TEXT,
    ebaySku TEXT,
    createdAt INTEGER,
    updatedAt INTEGER,
    FOREIGN KEY(boxId) REFERENCES boxes(id),
    FOREIGN KEY(purchaseId) REFERENCES purchases(id)
  );

  CREATE INDEX IF NOT EXISTS idx_items_boxId ON items(boxId);
  CREATE INDEX IF NOT EXISTS idx_items_purchaseId ON items(purchaseId);

  CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY NOT NULL,
    itemId TEXT,
    itemName TEXT,
    channel TEXT NOT NULL DEFAULT 'local',
    salePrice REAL NOT NULL DEFAULT 0,
    shippingCharged REAL NOT NULL DEFAULT 0,
    fees REAL NOT NULL DEFAULT 0,
    shippingCost REAL NOT NULL DEFAULT 0,
    buyer TEXT,
    notes TEXT,
    soldDate INTEGER,
    createdAt INTEGER,
    updatedAt INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_sales_itemId ON sales(itemId);
`);

// Additive migrations for databases created before these columns existed.
const ensureColumn = (table, column, definition) => {
  try {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      return true;
    }
  } catch (error) {
    console.error(`[inventory] migration failed for ${table}.${column}:`, error.message);
  }
  return false;
};

ensureColumn('items', 'status', "TEXT DEFAULT 'in_stock'");
ensureColumn('items', 'soldAt', 'INTEGER');
ensureColumn('items', 'condition', "TEXT DEFAULT 'New'");
ensureColumn('items', 'listingStatus', "TEXT DEFAULT 'not_listed'");
ensureColumn('items', 'photoUris', 'TEXT');
ensureColumn('items', 'specifics', 'TEXT');
ensureColumn('items', 'originalName', 'TEXT');
ensureColumn('purchases', 'pickupAddress', 'TEXT');
ensureColumn('purchases', 'startAddress', 'TEXT');
ensureColumn('purchases', 'facebookThread', 'TEXT');
ensureColumn('purchases', 'shipped', 'INTEGER DEFAULT 0');
ensureColumn('purchases', 'shippingCost', 'REAL');
ensureColumn('purchases', 'trackingNumber', 'TEXT');
ensureColumn('items', 'facebookListed', 'INTEGER DEFAULT 0');
ensureColumn('items', 'facebookListedAt', 'INTEGER');
ensureColumn('items', 'listedPrice', 'REAL');
ensureColumn('items', 'listedAt', 'INTEGER');
ensureColumn('sales', 'quantity', 'INTEGER DEFAULT 1');
ensureColumn('sales', 'unitCost', 'REAL DEFAULT 0');
ensureColumn('sales', 'costBasis', 'REAL DEFAULT 0');
ensureColumn('sales', 'ebayOrderId', 'TEXT');
ensureColumn('sales', 'ebayTransactionId', 'TEXT');
ensureColumn('sales', 'photoUri', 'TEXT');

// One-time backfill: eBay sales synced before estimates existed get the
// standard US fee applied and flagged as estimated.
if (ensureColumn('sales', 'feesEstimated', 'INTEGER DEFAULT 0')) {
  db.prepare(
    `UPDATE sales
     SET fees = ROUND(salePrice * 0.1325 + 0.30, 2), feesEstimated = 1
     WHERE channel = 'ebay' AND COALESCE(fees, 0) = 0`
  ).run();
}

db.exec(
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_ebay
   ON sales(ebayOrderId, ebayTransactionId)
   WHERE ebayOrderId IS NOT NULL;`
);

let fileConfig = {};
try {
  if (fs.existsSync(CONFIG_PATH)) {
    fileConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) || {};
  }
} catch {
  fileConfig = {};
}

const INVENTORY_KEY =
  process.env.INVENTORY_KEY || fileConfig.inventoryKey || crypto.randomBytes(24).toString('hex');

if (!fileConfig.inventoryKey) {
  fileConfig.inventoryKey = INVENTORY_KEY;
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(fileConfig, null, 2));
}

console.log(`[inventory] Database: ${DB_PATH}`);
console.log(`[inventory] Photos:   ${UPLOAD_DIR}`);
console.log(`[inventory] API key:  ${INVENTORY_KEY}`);

const now = () => Date.now();

// Purchases created from Facebook threads before the thread link existed get
// matched back to their conversation (and header photo) by supplier name,
// but only when the supplier matches exactly one thread.
const backfillFacebookPurchaseLinks = () => {
  try {
    const rows = db
      .prepare(
        "SELECT id, supplier FROM purchases WHERE facebookThread IS NULL AND COALESCE(supplier, '') != ''"
      )
      .all();
    if (rows.length === 0) return;
    const candidatesPath = path.join(DATA_DIR, 'facebook-candidates.json');
    if (!fs.existsSync(candidatesPath)) return;
    const candidates = JSON.parse(fs.readFileSync(candidatesPath, 'utf8'));
    const bySupplier = new Map();
    for (const candidate of candidates) {
      const key = String(candidate.counterparty || '').trim().toLowerCase();
      if (!key) continue;
      if (!bySupplier.has(key)) bySupplier.set(key, []);
      bySupplier.get(key).push(candidate);
    }
    const update = db.prepare(
      `UPDATE purchases
       SET facebookThread = ?,
           photoUris = CASE
             WHEN photoUris IS NULL OR photoUris = '' OR photoUris = '[]' THEN ?
             ELSE photoUris
           END,
           updatedAt = ?
       WHERE id = ?`
    );
    for (const row of rows) {
      const matches = bySupplier.get(String(row.supplier || '').trim().toLowerCase()) || [];
      if (matches.length !== 1) continue;
      const candidate = matches[0];
      const photos = candidate.photo
        ? serializePhotos([
            `/api/inventory/facebook/photo/${encodeURIComponent(
              candidate.thread
            )}/${encodeURIComponent(candidate.photo)}`,
          ])
        : null;
      update.run(candidate.thread, photos, now(), row.id);
    }
  } catch (error) {
    console.error('[inventory] Facebook purchase backfill failed:', error.message);
  }
};



// Per-unit cost of an item, derived from the purchase it came from: the lot's
// total cost spread across every unit bought in that lot. Items without a
// purchase (or a lot with no units) have no cost basis.
const unitCostForItem = (item) => {
  if (!item?.purchaseId) return 0;
  const purchase = db
    .prepare('SELECT cost, quantity FROM purchases WHERE id = ?')
    .get(item.purchaseId);
  if (!purchase) return 0;
  // Prefer the lot quantity recorded on the purchase: it stays constant, while
  // the sum of remaining item quantities shrinks as stock sells.
  let units = Number(purchase.quantity) || 0;
  if (units <= 0) {
    const totals = db
      .prepare('SELECT COALESCE(SUM(quantity), 0) AS units FROM items WHERE purchaseId = ?')
      .get(item.purchaseId);
    units = Number(totals?.units) || 0;
  }
  const cost = Number(purchase.cost) || 0;
  return units > 0 ? cost / units : 0;
};
const baseUrl = (req) => `${req.protocol}://${req.get('host')}`;

const parsePhotos = (value) => {
  if (Array.isArray(value)) return value.filter(Boolean);
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return [];
  }
};

const serializePhotos = (value) =>
  JSON.stringify(Array.isArray(value) ? value.filter(Boolean) : []);

const displayUrl = (req, value) =>
  typeof value === 'string' &&
  (value.startsWith('/uploads/') || value.startsWith('/api/inventory/'))
    ? `${baseUrl(req)}${value}`
    : value;

const storeUrl = (value) => {
  if (!value || typeof value !== 'string') return null;
  if (value.startsWith('/uploads/')) return value;
  if (value.startsWith('http')) {
    try {
      const parsed = new URL(value);
      if (parsed.pathname.startsWith('/uploads/')) return parsed.pathname;
    } catch {
      // Keep external URLs as-is.
    }
  }
  return value;
};

const uploadPath = (value) => {
  if (!value || typeof value !== 'string') return null;
  if (value.startsWith('/uploads/')) return value;
  try {
    const parsed = new URL(value);
    return parsed.pathname.startsWith('/uploads/') ? parsed.pathname : null;
  } catch {
    return null;
  }
};

const removeUpload = (value) => {
  const upload = uploadPath(value);
  if (!upload) return;
  const fullPath = path.resolve(UPLOAD_DIR, path.basename(upload));
  if (!fullPath.startsWith(UPLOAD_DIR + path.sep)) return;
  try {
    fs.rmSync(fullPath, { force: true });
  } catch {
    // Ignore a file that is already gone.
  }
};

const parsePhotoList = (value) => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return [];
  }
};

const itemOut = (req, row) => {
  if (!row) return null;
  const photos = parsePhotoList(row.photoUris).map((uri) => displayUrl(req, uri));
  let specifics = {};
  if (row.specifics) {
    try {
      specifics = JSON.parse(row.specifics) || {};
    } catch {
      specifics = {};
    }
  }
  return {
    ...row,
    quantity: row.quantity ?? 1,
    condition: row.condition || 'New',
    listingStatus: row.listingStatus || 'not_listed',
    facebookListed: Boolean(row.facebookListed),
    specifics,
    imageUri: row.imageUri ? displayUrl(req, row.imageUri) : photos[0] || null,
    photos,
  };
};

const purchaseOut = (req, row) =>
  row
    ? {
        ...row,
        cost: Number(row.cost) || 0,
        quantity: row.quantity ?? null,
        distanceDriven: row.distanceDriven ?? null,
        shipped: Boolean(row.shipped),
        shippingCost: row.shippingCost ?? null,
        trackingNumber: row.trackingNumber ?? null,
        photoUris: parsePhotos(row.photoUris).map((value) => displayUrl(req, value)),
      }
    : null;

backfillFacebookPurchaseLinks();

const validBoxId = (value) =>
  value && db.prepare('SELECT 1 AS found FROM boxes WHERE id = ?').get(value) ? value : null;

const validPurchaseId = (value) =>
  value && db.prepare('SELECT 1 AS found FROM purchases WHERE id = ?').get(value) ? value : null;

// The photo board is a browser page: it cannot send the key header, and its
// <img> tags cannot either. Those two routes are read-only and tailnet-only.
const PUBLIC_PREFIXES = [
  '/marketplace/photos',
  '/marketplace/image',
  '/facebook/review',
  '/facebook/photo',
];

const requireKey = (req, res, next) => {
  if (PUBLIC_PREFIXES.some((prefix) => req.path.startsWith(prefix))) {
    return next();
  }
  const key = req.get('x-inventory-key') || req.query.key;
  if (key !== INVENTORY_KEY) {
    return res.status(401).json({ error: 'Invalid server key' });
  }
  next();
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, callback) => callback(null, UPLOAD_DIR),
    filename: (req, file, callback) => {
      const extension = path.extname(file.originalname || '').toLowerCase();
      const safeExtension = ['.jpg', '.jpeg', '.png', '.webp'].includes(extension)
        ? extension
        : '.jpg';
      callback(null, `${now()}_${crypto.randomBytes(6).toString('hex')}${safeExtension}`);
    },
  }),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    if ((file.mimetype || '').startsWith('image/')) {
      callback(null, true);
    } else {
      callback(new Error('Only image uploads are allowed'));
    }
  },
});

export const createInventoryRouter = () => {
  const router = express.Router();
  router.use(requireKey);

  router.get('/health', (req, res) => {
    res.json({ ok: true, service: 'inventory' });
  });

  // ---- Boxes ----

  // ---- Mileage audit ----
  // Flags mileage that cannot reconcile: a negative figure with no same-day
  // trip to offset, a day that nets negative, or a trip with no miles at all.
  router.get('/mileage/check', (req, res) => {
    const rows = db
      .prepare(
        `SELECT id, name, distanceDriven, purchaseDate, pickupAddress, startAddress
         FROM purchases
         WHERE COALESCE(shipped, 0) = 0
         ORDER BY purchaseDate DESC`
      )
      .all();

    const issues = [];
    const byDay = new Map();

    for (const row of rows) {
      const date = row.purchaseDate ? new Date(Number(row.purchaseDate)) : null;
      const key = date ? date.toISOString().slice(0, 10) : 'undated';
      const entry = byDay.get(key) || { positive: 0, negative: 0, count: 0 };
      const miles = Number(row.distanceDriven) || 0;
      if (miles > 0) entry.positive += miles;
      if (miles < 0) entry.negative += miles;
      entry.count += 1;
      byDay.set(key, entry);

      if (miles < 0 && !(row.startAddress || row.pickupAddress)) {
        issues.push({
          severity: 'warning',
          purchaseId: row.id,
          message: `Negative mileage (${miles} mi) with no addresses recorded: ${row.name || 'purchase'}`,
        });
      }

      if ((row.startAddress || row.pickupAddress) && (!row.distanceDriven || miles === 0)) {
        issues.push({
          severity: 'info',
          purchaseId: row.id,
          message: `Trip addresses recorded but no miles: ${row.name || 'purchase'}`,
        });
      }
    }

    for (const [day, entry] of byDay) {
      if (entry.negative === 0) continue;
      if (entry.positive === 0) {
        issues.push({
          severity: 'warning',
          message: `${day}: negative mileage with no trip that day to offset it`,
        });
      } else if (entry.positive + entry.negative < -0.05) {
        issues.push({
          severity: 'warning',
          message: `${day}: mileage nets negative (${(entry.positive + entry.negative).toFixed(1)} mi)`,
        });
      }
    }

    const totalMiles = rows.reduce((sum, row) => sum + (Number(row.distanceDriven) || 0), 0);
    res.json({
      purchases: rows.length,
      totalMiles: Math.round(totalMiles * 10) / 10,
      negativeDays: [...byDay.values()].filter((entry) => entry.negative !== 0).length,
      issues,
    });
  });

  // ---- Mileage ----
  // Geocodes addresses (OpenStreetMap) and returns driving distance (OSRM).
  // Supports a multi-leg trip ending elsewhere, minus a baseline commute:
  //   from=A&to=B&end=C&subtract=true  ->  (A->B + B->C) - A->C
  const geocodeAddress = async (query) => {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1` +
        `&q=${encodeURIComponent(query)}`,
      { headers: { 'User-Agent': 'inventory-app/1.0 (personal use)' } }
    );
    if (!response.ok) return null;
    const data = await response.json();
    const hit = Array.isArray(data) ? data[0] : null;
    if (!hit) return null;
    const address = hit.address || {};
    const iso = String(address['ISO3166-2-lvl4'] || '');
    return {
      lat: Number(hit.lat),
      lon: Number(hit.lon),
      label: hit.display_name,
      city: address.city || address.town || address.village || address.hamlet || '',
      postcode: String(address.postcode || ''),
      stateCode: iso.startsWith('US-') ? iso.slice(3) : '',
    };
  };

  // Silently-wrong matches are the real hazard: compare what the user typed
  // (ZIP or state) against what actually matched.
  const inputState = (text) => {
    const match = text.match(/,\s*([A-Za-z]{2})\b/);
    return match ? match[1].toUpperCase() : '';
  };
  const inputZip = (text) => (text.match(/\b(\d{5})\b/) || [])[1] || '';

  const mismatchWarning = (typed, hit) => {
    if (!hit) return null;
    const zip = inputZip(typed);
    if (zip && hit.postcode && !hit.postcode.startsWith(zip.slice(0, 3))) {
      return `you entered ZIP ${zip} but it matched ${hit.city || ''} ${hit.postcode}`.trim();
    }
    const state = inputState(typed);
    if (!zip && state && hit.stateCode && state !== hit.stateCode) {
      return `you entered ${state} but it matched ${hit.city || ''} ${hit.stateCode}`.trim();
    }
    return null;
  };

  const drivingMiles = async (points) => {
    const path = points.map((point) => `${point.lon},${point.lat}`).join(';');
    const response = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${path}?overview=false`
    );
    const data = await response.json();
    if (data.code !== 'Ok' || !Array.isArray(data.routes) || data.routes.length === 0) {
      throw new Error('No driving route found');
    }
    return data.routes[0].distance / 1609.34;
  };

  router.get('/geo/route', async (req, res) => {
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();
    const end = String(req.query.end || '').trim();
    const roundTrip = req.query.roundtrip === 'true';
    const subtract = req.query.subtract === 'true';
    if (!from || !to) return res.status(400).json({ error: 'from and to are required' });

    try {
      // Sequential geocoding: Nominatim allows one request per second.
      const origin = await geocodeAddress(from);
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const pickup = await geocodeAddress(to);
      let finish = null;
      if (end) {
        await new Promise((resolve) => setTimeout(resolve, 1100));
        finish = await geocodeAddress(end);
      }

      if (!origin || !pickup || (end && !finish)) {
        return res.status(404).json({ error: 'Could not find one of the addresses' });
      }

      const warnings = [];
      for (const [field, typed, hit] of [
        ['start', from, origin],
        ['pickup', to, pickup],
        ['home', end, finish],
      ]) {
        const warning = mismatchWarning(typed, hit);
        if (warning) warnings.push({ field, message: warning });
      }

      const outbound = await drivingMiles([origin, pickup]);
      let miles = outbound;

      if (finish) {
        miles += await drivingMiles([pickup, finish]);
        if (subtract) {
          miles -= await drivingMiles([origin, finish]);
        }
      } else if (roundTrip) {
        miles *= 2;
      }

      // Signed on purpose: a stop that was on the way home yields a small
      // negative figure, which legitimately offsets the earlier purchase.
      const round1 = (value) => Math.round((Number(value) || 0) * 10) / 10;
      res.json({
        miles: round1(miles),
        oneWay: round1(outbound),
        roundTrip: round1(outbound * 2),
        from: origin.label,
        to: pickup.label,
        end: finish?.label || null,
        subtracted: subtract && finish ? round1(await drivingMiles([origin, finish])) : 0,
        warnings,
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // ---- Facebook purchase mining (one-off) ----
  const CANDIDATES_PATH = path.join(DATA_DIR, 'facebook-candidates.json');
  const readCandidates = () => {
    try {
      const list = JSON.parse(fs.readFileSync(CANDIDATES_PATH, 'utf8'));
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };
  const writeCandidates = (list) =>
    fs.writeFileSync(CANDIDATES_PATH, JSON.stringify(list, null, 2));

  router.post('/facebook/candidates', (req, res) => {
    const list = Array.isArray(req.body?.candidates) ? req.body.candidates : [];
    writeCandidates(
      list.map((entry) => ({
        ...entry,
        decision: entry.decision || null,
        imported: Boolean(entry.imported),
      }))
    );
    res.json({ ok: true, count: list.length });
  });

  router.get('/facebook/status', (req, res) => {
    const list = readCandidates();
    res.json({
      total: list.length,
      kept: list.filter((entry) => entry.decision === 'keep').length,
      skipped: list.filter((entry) => entry.decision === 'skip').length,
      pending: list.filter((entry) => !entry.decision).length,
      imported: list.filter((entry) => entry.imported).length,
    });
  });

  router.post('/facebook/decision', (req, res) => {
    const body = req.body || {};
    const list = readCandidates();
    const entry = list.find((candidate) => candidate.thread === body.thread);
    if (!entry) return res.status(404).json({ error: 'Unknown thread' });
    entry.decision =
      body.decision === 'keep' ? 'keep' : body.decision === 'skip' ? 'skip' : null;
    for (const field of ['price', 'address', 'date', 'counterparty', 'item']) {
      if (body[field] !== undefined) entry[field] = body[field];
    }
    writeCandidates(list);
    res.json({ ok: true, pending: list.filter((candidate) => !candidate.decision).length });
  });

  // Create one sale from a conversation (threads where you sold something).
  router.post('/facebook/create-sale', (req, res) => {
    const body = req.body || {};
    const list = readCandidates();
    const entry = list.find((candidate) => candidate.thread === String(body.thread || ''));
    if (!entry) return res.status(404).json({ error: 'Unknown thread' });

    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'amount must be greater than zero' });
    }
    const parsedDate = body.date ? new Date(String(body.date)) : null;
    const soldDate =
      parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.getTime() : now();
    const quantity = Math.max(1, Number(body.quantity) || 1);
    const shippingCost =
      body.shippingCost !== undefined &&
      body.shippingCost !== null &&
      String(body.shippingCost).trim() !== '' &&
      Number.isFinite(Number(body.shippingCost)) &&
      Number(body.shippingCost) >= 0
        ? Number(body.shippingCost)
        : 0;
    const timestamp = now();

    db.prepare(
      `INSERT INTO sales (id, itemId, itemName, channel, quantity, salePrice,
                          shippingCharged, fees, shippingCost, unitCost, costBasis, buyer,
                          notes, soldDate, createdAt, updatedAt)
       VALUES (?, NULL, ?, 'facebook', ?, ?, 0, 0, ?, 0, 0, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      String(body.name || entry.item || 'Facebook sale'),
      quantity,
      amount,
      shippingCost,
      entry.counterparty || null,
      entry.snippet || null,
      soldDate,
      timestamp,
      timestamp
    );

    entry.created = (Number(entry.created) || 0) + 1;
    entry.decision = 'keep';
    writeCandidates(list);
    res.json({ ok: true, created: entry.created });
  });

  // Create one purchase from a conversation, without closing the thread out:
  // a single chat can cover several separate buys.
  router.post('/facebook/create-purchase', (req, res) => {
    const body = req.body || {};
    const list = readCandidates();
    const entry = list.find((candidate) => candidate.thread === String(body.thread || ''));
    if (!entry) return res.status(404).json({ error: 'Unknown thread' });

    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'amount must be greater than zero' });
    }
    const parsedDate = body.date ? new Date(String(body.date)) : null;
    const purchaseDate =
      parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.getTime() : now();
    const timestamp = now();

    // The listing / thread header image becomes the purchase photo.
    const photoUris = entry.photo
      ? [
          `/api/inventory/facebook/photo/${encodeURIComponent(entry.thread)}/${encodeURIComponent(
            entry.photo
          )}`,
        ]
      : [];

    const shipped = body.shipped ? 1 : 0;
    const shippingCost =
      shipped && Number.isFinite(Number(body.shippingCost)) && body.shippingCost !== undefined && body.shippingCost !== null && String(body.shippingCost).trim() !== ''
        ? Number(body.shippingCost)
        : null;

    db.prepare(
      `INSERT INTO purchases
       (id, name, cost, quantity, distanceDriven, purchaseDate, supplier, notes, photoUris,
        pickupAddress, startAddress, facebookThread, shipped, shippingCost, trackingNumber,
        createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      String(body.name || entry.item || 'Facebook purchase'),
      amount,
      body.quantity ? Number(body.quantity) : null,
      null,
      purchaseDate,
      entry.counterparty || null,
      entry.snippet || null,
      serializePhotos(photoUris),
      body.address || entry.address || null,
      null,
      entry.thread,
      shipped,
      shippingCost,
      shipped && body.trackingNumber ? String(body.trackingNumber).trim() : null,
      timestamp,
      timestamp
    );

    entry.created = (Number(entry.created) || 0) + 1;
    entry.decision = 'keep';
    writeCandidates(list);
    res.json({ ok: true, created: entry.created });
  });

  // Take a thread out of the shortlist once you've made all its purchases.
  router.post('/facebook/archive', (req, res) => {
    const list = readCandidates();
    const entry = list.find((candidate) => candidate.thread === String(req.body?.thread || ''));
    if (!entry) return res.status(404).json({ error: 'Unknown thread' });
    entry.imported = Boolean(req.body?.imported !== false);
    writeCandidates(list);
    res.json({ ok: true, imported: entry.imported });
  });

  router.post('/facebook/import-kept', (req, res) => {
    const list = readCandidates();
    const timestamp = now();
    let created = 0;
    let skipped = 0;
    db.exec('BEGIN');
    try {
      const wanted = Array.isArray(req.body?.threads) ? new Set(req.body.threads.map(String)) : null;
      for (const entry of list) {
        if (entry.decision !== 'keep' || entry.imported) continue;
        if (wanted && !wanted.has(String(entry.thread))) continue;
        const cost = Number(entry.price);
        if (!Number.isFinite(cost) || cost <= 0) {
          skipped += 1;
          continue;
        }
        if (entry.role === 'sale') {
          const parsedSaleDate = entry.date ? new Date(entry.date) : null;
          db.prepare(
            `INSERT INTO sales (id, itemId, itemName, channel, quantity, salePrice,
                                shippingCharged, fees, shippingCost, unitCost, costBasis, buyer,
                                notes, soldDate, createdAt, updatedAt)
             VALUES (?, NULL, ?, 'facebook', 1, ?, 0, 0, 0, 0, 0, ?, ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            entry.item || 'Facebook sale',
            cost,
            entry.counterparty || null,
            entry.snippet || null,
            parsedSaleDate && !Number.isNaN(parsedSaleDate.getTime())
              ? parsedSaleDate.getTime()
              : timestamp,
            timestamp,
            timestamp
          );
          entry.imported = true;
          created += 1;
          continue;
        }
        const parsedDate = entry.date ? new Date(entry.date) : null;
        const purchaseDate =
          parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.getTime() : timestamp;
        db.prepare(
          `INSERT INTO purchases
           (id, name, cost, quantity, distanceDriven, purchaseDate, supplier, notes, photoUris,
            pickupAddress, startAddress, createdAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          `${entry.item || 'Purchase'}${entry.counterparty ? ` (${entry.counterparty})` : ''}`,
          cost,
          null,
          null,
          purchaseDate,
          entry.counterparty || null,
          entry.snippet || null,
          null,
          entry.address || null,
          null,
          timestamp,
          timestamp
        );
        entry.imported = true;
        created += 1;
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      return res.status(500).json({ error: error.message });
    }
    writeCandidates(list);
    res.json({ ok: true, created, skipped });
  });

  router.get('/facebook/photo/:thread/:file', (req, res) => {
    const file = path.basename(req.params.file);
    const dir = path.join(DATA_DIR, 'facebook-photos', path.basename(req.params.thread));
    // Chat attachments live in a shared folder; group photos in the thread folder.
    const candidates = [
      path.join(dir, file),
      path.join(DATA_DIR, 'facebook-photos', '_shared', file),
    ];
    const full = candidates.find((candidate) => fs.existsSync(candidate));
    if (!full) return res.status(404).send('Not found');
    res.set('Cache-Control', 'public, max-age=604800');
    res.sendFile(full);
  });

  router.get('/facebook/candidates', (req, res) => {
    const list = readCandidates();
    // Transcripts are fetched per-thread so the list stays small.
    res.json(
      list.map(({ transcript, ...rest }) => rest)
    );
  });

  router.get('/facebook/transcript/:thread', (req, res) => {
    const list = readCandidates();
    const entry = list.find((candidate) => candidate.thread === req.params.thread);
    if (!entry) return res.status(404).json({ error: 'Unknown thread' });
    res.json({ transcript: entry.transcript || [] });
  });

  router.get('/facebook/review', (req, res) => {
    const list = readCandidates();
    const include = String(req.query.include || '');
    const reviewedView = req.query.view === 'reviewed';
    const showSales = include === 'sales';

    const allowed = new Set(['purchase', 'likely']);
    if (include === 'maybe' || include === 'all') allowed.add('maybe');
    if (include === 'all') {
      allowed.add('unclassified');
      allowed.add('none');
      allowed.add('no_reply');
    }

    const undecided = list.filter(
      (entry) => !entry.decision && (showSales ? entry.role === 'sale' : entry.role !== 'sale')
    );
    const pending = showSales ? undecided : undecided.filter((entry) => allowed.has(entry.confidence));
    const reviewed = list.filter((entry) =>
      showSales ? entry.role === 'sale' : entry.role !== 'sale'
    ).filter((entry) => entry.decision);
    const kept = reviewed.filter((entry) => entry.decision === 'keep' && !entry.imported);

    const count = (confidence) =>
      list.filter(
        (entry) => !entry.decision && entry.role !== 'sale' && entry.confidence === confidence
      ).length;

    const esc = (value) =>
      String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const renderCard = (entry, index, mode) => {
      const transcript = (entry.transcript || [])
        .map(
          (message) =>
            `<p class="line"><span class="s">${esc(message.s)}</span>
              <span class="w">${esc(message.w)}</span><br>${esc(message.t)}</p>`
        )
        .join('');
      const actions =
        mode === 'reviewed'
          ? `<button class="undo" type="button">Undo (${esc(entry.decision)})</button>`
          : `<button class="keep" type="button">Keep</button>
             <button class="skip" type="button">Skip</button>`;
      return `<article class="card" data-thread="${esc(entry.thread)}">
        <div class="meta"><span class="idx">#${index + 1}</span>
          <span class="who">${esc(entry.counterparty || 'Unknown')}</span>
          <span class="when">${esc(entry.date || '')}</span>
          <span class="flag">${esc(entry.confidence || '')} · ${entry.messages || 0} msgs · ${
            entry.price ? 'price found' : 'no price'
          }</span></div>
        <h2>${esc(entry.item || 'Untitled listing')}</h2>
        <p class="why">why: ${esc(entry.confidence || '')} · ${
          entry.signals?.sold_notice ? 'sold notice, ' : ''
        }${entry.signals?.buyer_hints || 0} buyer signal(s), ${
          entry.signals?.address ? 'address, ' : ''
        }${entry.signals?.price ? 'price, ' : ''}${entry.messages || 0} messages</p>
        <details class="chat"><summary>Conversation</summary>${transcript || '<p>No messages</p>'}</details>
        <div class="fields">
          <label>Price <input class="price" type="text" inputmode="decimal" value="${esc(entry.price || '')}"></label>
          <label>Address <input class="address" type="text" value="${esc(entry.address || '')}"></label>
        </div>
        <div class="actions">${actions}</div>
      </article>`;
    };

    const rows = reviewedView ? reviewed : pending;
    const cards = rows.map((entry, index) => renderCard(entry, index, reviewedView ? 'reviewed' : 'pending')).join('');

    res.set('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Facebook purchases review</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 20px; background: #f6f7f9; color: #111; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  .bar { position: sticky; top: 0; background: #f6f7f9; padding: 10px 0 16px; z-index: 2; }
  .counts { color: #555; font-size: 13px; margin-bottom: 8px; display: flex; gap: 12px; flex-wrap: wrap; }
  .legend { color: #555; font-size: 12px; line-height: 17px; margin: 0 0 14px; max-width: 820px; }
  .import { background: #2e7d32; color: #fff; border: 0; border-radius: 8px; padding: 10px 14px; font-weight: 700; cursor: pointer; }
  .import:disabled { background: #bbb; cursor: default; }
  .card { background: #fff; border: 1px solid #ddd; border-radius: 12px; padding: 14px; margin-bottom: 12px; }
  .meta { display: flex; gap: 10px; font-size: 12px; color: #666; margin-bottom: 6px; }
  .idx { font-weight: 700; }
  .flag { margin-left: auto; color: #888; }
  .card h2 { font-size: 15px; margin: 0 0 6px; }
  .why { color: #777; font-size: 11px; margin: 0 0 8px; }
  .chat { margin: 0 0 10px; }
  .chat summary { cursor: pointer; font-size: 12px; color: #1877F2; font-weight: 600; }
  .chat { max-height: 260px; overflow: auto; }
  .line { font-size: 12px; color: #333; margin: 6px 0; }
  .line .s { font-weight: 700; }
  .line .w { color: #999; font-size: 11px; margin-left: 6px; }
  .fields { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
  .fields label { font-size: 12px; color: #555; display: flex; flex-direction: column; gap: 4px; }
  .fields input { padding: 8px; border: 1px solid #ccc; border-radius: 6px; font-size: 14px; min-width: 160px; }
  .actions { display: flex; gap: 10px; }
  button { font-size: 14px; padding: 10px 16px; border-radius: 8px; border: 1px solid #ccc; background: #fff; cursor: pointer; font-weight: 600; }
  .keep { background: #1877F2; border-color: #1877F2; color: #fff; }
  .skip { color: #b00020; }
  .undo { color: #444; }
</style></head>
<body>
  <h1>Facebook purchases review</h1>
  <div class="bar">
    <div class="counts" id="counts">
      ${pending.length} to review · ${reviewed.length} reviewed · ${kept.length} kept, ready to import ·
      <a href="/api/inventory/facebook/review">strong + likely</a>
      <a href="?include=maybe">+ maybe (${count('maybe')})</a>
      <a href="?include=all">+ unclassified (${count('unclassified')})</a>
      <a href="?include=all">+ no signals (${count('none')})</a>
      <a href="?include=all">+ no reply (${count('no_reply')})</a>
      <a href="?view=reviewed">reviewed (${reviewed.length})</a>
      <a href="?include=sales">sales (14)</a>
    </div>
    <button class="import" id="import" type="button" ${kept.length ? '' : 'disabled'}>
      Import ${kept.length} kept item(s)
    </button>
    <p class="legend">
      "sold" notices only mean the seller marked it sold. purchase = address sent or 2+ pickup
      signals from you; likely = one signal or a long thread with a sold notice. Open
      "Conversation" to read the thread before deciding. Undo lives under "reviewed".
    </p>
  </div>
  <div id="list">${cards || '<p>Nothing here.</p>'}</div>
  <script>
    const KEY = ${JSON.stringify(INVENTORY_KEY)};
    async function decide(card, decision) {
      const body = {
        thread: card.dataset.thread,
        decision,
        price: card.querySelector('.price').value,
        address: card.querySelector('.address').value,
      };
      const res = await fetch('/api/inventory/facebook/decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-inventory-key': KEY },
        body: JSON.stringify(body),
      });
      if (!res.ok) { alert('Could not save that decision.'); return; }
      card.remove();
    }
    document.querySelectorAll('.card').forEach((card) => {
      const keep = card.querySelector('.keep');
      const skip = card.querySelector('.skip');
      const undo = card.querySelector('.undo');
      if (keep) keep.addEventListener('click', () => decide(card, 'keep'));
      if (skip) skip.addEventListener('click', () => decide(card, 'skip'));
      if (undo) undo.addEventListener('click', () => decide(card, 'clear'));
    });
    const importButton = document.getElementById('import');
    importButton?.addEventListener('click', async (event) => {
      event.preventDefault();
      const res = await fetch('/api/inventory/facebook/import-kept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-inventory-key': KEY },
      });
      const data = await res.json().catch(() => ({}));
      alert(res.ok ? 'Imported ' + (data.created || 0) + ' item(s)' : 'Import failed');
      location.reload();
    });
  </script>
</body></html>`);
  });

  // ---- Facebook Marketplace photo board ----
  // A plain HTML page (best on the PC browser) grouping each in-stock item's
  // photos so they can be dragged straight into Facebook's uploader.
  router.get('/marketplace/image', async (req, res) => {
    const target = String(req.query.url || '');
    let isOwnUpload = false;
    try {
      isOwnUpload = new URL(target).pathname.startsWith('/uploads/');
    } catch {
      isOwnUpload = false;
    }
    if (!/^https:\/\/i\.ebayimg\.com\//i.test(target) && !isOwnUpload) {
      return res.status(400).send('Unsupported image host');
    }
    try {
      const response = await fetch(target);
      if (!response.ok) return res.status(response.status).send('Image fetch failed');
      const type = response.headers.get('content-type') || 'image/jpeg';
      res.set('Content-Type', type);
      res.set('Cache-Control', 'public, max-age=86400');
      const buffer = Buffer.from(await response.arrayBuffer());
      res.send(buffer);
    } catch (error) {
      res.status(500).send(error.message);
    }
  });

  router.get('/marketplace/photos', (req, res) => {
    const idsParam = String(req.query.ids || '').trim();
    const wanted = idsParam ? new Set(idsParam.split(',').filter(Boolean)) : null;

    let rows = db
      .prepare(
        `SELECT id, name, condition, imageUri, photoUris, ebayItemId, listedPrice
         FROM items
         WHERE COALESCE(status, 'in_stock') != 'sold'
         ORDER BY createdAt DESC`
      )
      .all();

    // Opened from the export screen with the boxes ticked there: show exactly
    // those listings, not everything in stock.
    if (wanted) rows = rows.filter((row) => wanted.has(row.id));

    const esc = (value) =>
      String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const cards = rows
      .map((row, index) => {
        // Same photo can be stored as "/uploads/x.jpg" and
        // "https://host/uploads/x.jpg" - keep one copy.
        const photoKey = (uri) => {
          try {
            return new URL(uri, 'http://board').pathname;
          } catch {
            return uri;
          }
        };
        const seen = new Set();
        const photos = [];
        for (const uri of [...parsePhotoList(row.photoUris), row.imageUri]) {
          if (!uri) continue;
          const key = photoKey(uri);
          if (seen.has(key)) continue;
          seen.add(key);
          photos.push(uri);
        }
        if (photos.length === 0) return '';
        const images = photos
          .map((uri) => {
            let src = uri;
            if (/^https?:\/\//i.test(uri)) {
              let sameHost = false;
              try {
                sameHost = new URL(uri).host === req.get('host');
              } catch {
                sameHost = false;
              }
              // Photos on this server are served straight from /uploads, so the
              // browser can load them without the image proxy.
              src = sameHost
                ? new URL(uri).pathname
                : `/api/inventory/marketplace/image?url=${encodeURIComponent(uri)}`;
            }
            return `<img src="${esc(src)}" draggable="true" loading="lazy" alt="" />`;
          })
          .join('');
        return `<section class="card">
          <div class="details">
            <h2><span class="pos">#${index + 1}</span> ${esc(row.name)}</h2>
            <p class="meta">${esc(row.condition || '')}${row.listedPrice ? ` · $${esc(row.listedPrice)}` : ''}${row.ebayItemId ? ` · eBay ${esc(row.ebayItemId)}` : ''}</p>
          </div>
          <div class="right">
            <div class="thumbs">${images}</div>
            <div class="links">
              <a class="comps" target="_blank" rel="noopener" href="https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(String(row.name || '').slice(0, 80))}&amp;LH_Sold=1&amp;LH_Complete=1&amp;_ipg=60&amp;_sop=13">Sold comps</a>
              ${row.ebayItemId ? `<a class="secondary" target="_blank" rel="noopener" href="https://www.ebay.com/itm/${encodeURIComponent(row.ebayItemId)}">eBay listing</a>` : ''}
            </div>
          </div>
        </section>`;
      })
      .join('');

    res.set('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Marketplace photo board</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 20px; background: #f6f7f9; color: #111; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .hint { color: #555; margin: 0 0 20px; }
  .card { background: #fff; border: 1px solid #ddd; border-radius: 10px; padding: 14px; margin-bottom: 14px; display: flex; gap: 16px; align-items: flex-start; }
  .details { flex: 1; min-width: 0; }
  .card h2 { font-size: 15px; margin: 0 0 4px; }
  .meta { color: #666; font-size: 12px; margin: 0 0 10px; }
  .right { flex: 0 0 320px; width: 320px; display: flex; flex-direction: column; gap: 10px; }
  .thumbs { display: flex; flex-wrap: wrap; gap: 8px; }
  .thumbs img { width: 150px; height: 150px; object-fit: cover; border-radius: 8px; border: 1px solid #eee; cursor: grab; background: #fafafa; }
  .pos { display: inline-block; min-width: 26px; color: #888; font-weight: 700; }
  .links { display: flex; gap: 12px; align-items: center; }
  .comps {
    display: inline-block; font-size: 15px; font-weight: 700; color: #fff;
    background: #1877F2; padding: 9px 16px; border-radius: 8px; text-decoration: none;
  }
  .comps:hover { background: #0f5fca; }
  .secondary { font-size: 13px; color: #1877F2; text-decoration: none; font-weight: 600; }
  .secondary:hover { text-decoration: underline; }
</style></head>
<body>
  <h1>Marketplace photo board</h1>
  <p class="hint">${rows.length} item(s)${wanted ? ' from your selection' : ''}. Drag a photo straight into the Facebook uploader, or right-click to save.</p>
  <div id="list">${cards || '<p>No in-stock items with photos.</p>'}</div>
</body></html>`);
  });

  router.get('/boxes', (req, res) => {
    res.json(db.prepare('SELECT * FROM boxes ORDER BY createdAt DESC').all());
  });

  router.post('/boxes', (req, res) => {
    const body = req.body || {};
    const id = body.id || crypto.randomUUID();
    const timestamp = now();
    db.prepare(
      'INSERT OR IGNORE INTO boxes (id, name, description, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)'
    ).run(
      id,
      body.name || 'Untitled Box',
      body.description || '',
      body.createdAt || timestamp,
      timestamp
    );
    res.status(201).json(db.prepare('SELECT * FROM boxes WHERE id = ?').get(id));
  });

  router.post('/boxes/move-items', (req, res) => {
    const { fromBoxId, toBoxId } = req.body || {};
    if (!fromBoxId || !toBoxId) {
      return res.status(400).json({ error: 'fromBoxId and toBoxId are required' });
    }
    db.prepare('UPDATE items SET boxId = ?, updatedAt = ? WHERE boxId = ?').run(
      toBoxId,
      now(),
      fromBoxId
    );
    res.json({ ok: true });
  });

  router.patch('/boxes/:id', (req, res) => {
    const existing = db.prepare('SELECT * FROM boxes WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Box not found' });

    const body = req.body || {};
    const fields = [];
    const values = [];
    if (body.name !== undefined) {
      const name = String(body.name || '').trim();
      if (name) {
        fields.push('name = ?');
        values.push(name);
      }
    }
    if (body.description !== undefined) {
      fields.push('description = ?');
      values.push(String(body.description || ''));
    }
    if (fields.length > 0) {
      fields.push('updatedAt = ?');
      values.push(now(), req.params.id);
      db.prepare(`UPDATE boxes SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    }
    res.json(db.prepare('SELECT * FROM boxes WHERE id = ?').get(req.params.id));
  });

  router.post('/boxes/:id/facebook-listed', (req, res) => {
    const listed = req.body?.listed ? 1 : 0;
    const timestamp = now();
    const result = db
      .prepare(
        `UPDATE items SET facebookListed = ?, facebookListedAt = ?, updatedAt = ?
         WHERE boxId = ?`
      )
      .run(listed, listed ? timestamp : null, timestamp, req.params.id);
    res.json({ ok: true, updated: Number(result.changes) || 0, listed: Boolean(listed) });
  });

  router.get('/boxes/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM boxes WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Box not found' });
    res.json(row);
  });

  // ---- Items ----

  router.get('/items/unassigned', (req, res) => {
    const rows = db
      .prepare(
        "SELECT * FROM items WHERE purchaseId IS NULL OR purchaseId = '' ORDER BY createdAt DESC"
      )
      .all();
    res.json(rows.map((row) => itemOut(req, row)));
  });

  router.post('/items/assign-purchase', (req, res) => {
    const { itemIds, purchaseId } = req.body || {};
    if (!Array.isArray(itemIds)) {
      return res.status(400).json({ error: 'itemIds must be an array' });
    }
    const timestamp = now();
    const targetPurchaseId = validPurchaseId(purchaseId);
    const itemExists = db.prepare('SELECT 1 AS found FROM items WHERE id = ?');
    const statement = db.prepare('UPDATE items SET purchaseId = ?, updatedAt = ? WHERE id = ?');
    db.exec('BEGIN');
    try {
      for (const itemId of itemIds) {
        if (!itemExists.get(itemId)) continue;
        statement.run(targetPurchaseId, timestamp, itemId);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    res.json({ ok: true });
  });

  router.get('/items', (req, res) => {
    const { boxId, shippingStatus, q } = req.query;
    const term = String(q || '').trim();
    let rows;
    if (term) {
      const like = `%${term}%`;
      rows = db
        .prepare(
          `SELECT * FROM items
           WHERE name LIKE ? OR description LIKE ? OR category LIKE ?
              OR barcode LIKE ? OR ebayItemId LIKE ? OR ebaySku LIKE ?
           ORDER BY updatedAt DESC
           LIMIT 200`
        )
        .all(like, like, like, like, like, like);
    } else if (boxId) {
      rows = db
        .prepare(
          `SELECT * FROM items WHERE boxId = ? AND COALESCE(status, 'in_stock') != 'sold'
           ORDER BY createdAt DESC`
        )
        .all(boxId);
    } else if (shippingStatus) {
      rows = db
        .prepare(
          `SELECT * FROM items WHERE shippingStatus = ? AND COALESCE(status, 'in_stock') != 'sold'
           ORDER BY createdAt DESC`
        )
        .all(shippingStatus);
    } else if (req.query.includeSold === 'true') {
      rows = db.prepare('SELECT * FROM items ORDER BY createdAt DESC').all();
    } else {
      rows = db
        .prepare(`SELECT * FROM items WHERE COALESCE(status, 'in_stock') != 'sold' ORDER BY createdAt DESC`)
        .all();
    }
    res.json(rows.map((row) => itemOut(req, row)));
  });

  router.post('/items', (req, res) => {
    const body = req.body || {};
    const id = body.id || crypto.randomUUID();
    const timestamp = now();
    db.prepare(
      `INSERT OR IGNORE INTO items
       (id, boxId, purchaseId, name, description, quantity, location, category, barcode, imageUri,
        shippingStatus, ebayItemId, ebaySku, condition, listingStatus, photoUris, specifics,
        originalName, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      validBoxId(body.boxId),
      validPurchaseId(body.purchaseId),
      body.name || '',
      body.description || '',
      body.quantity ?? 1,
      body.location || '',
      body.category || '',
      body.barcode || null,
      storeUrl(body.imageUri),
      body.shippingStatus || 'pending',
      body.ebayItemId || null,
      body.ebaySku || null,
      body.condition || 'New',
      body.listingStatus || 'not_listed',
      Array.isArray(body.photoUris) ? JSON.stringify(body.photoUris) : body.photoUris || null,
      body.specifics && typeof body.specifics === 'object' ? JSON.stringify(body.specifics) : body.specifics || null,
      body.originalName || null,
      body.createdAt || timestamp,
      timestamp
    );
    res.status(201).json(itemOut(req, db.prepare('SELECT * FROM items WHERE id = ?').get(id)));
  });

  router.get('/items/:id/purchase', (req, res) => {
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
    if (!item) return res.status(404).json({ error: 'Item not found' });
    if (!item.purchaseId) return res.json(null);
    const purchase = db.prepare('SELECT * FROM purchases WHERE id = ?').get(item.purchaseId);
    res.json(purchase ? purchaseOut(req, purchase) : null);
  });

  const ITEM_FIELDS = [
    'boxId',
    'purchaseId',
    'name',
    'description',
    'quantity',
    'location',
    'category',
    'barcode',
    'imageUri',
    'shippingStatus',
    'ebayItemId',
    'ebaySku',
    'status',
    'soldAt',
    'facebookListed',
    'facebookListedAt',
    'condition',
    'listingStatus',
    'photoUris',
    'specifics',
    'originalName',
    'listedPrice',
    'listedAt',
  ];

  router.patch('/items/:id', (req, res) => {
    const existing = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Item not found' });

    const body = req.body || {};
    const fields = [];
    const values = [];
    for (const key of ITEM_FIELDS) {
      if (body[key] !== undefined) {
        fields.push(`${key} = ?`);
        if (key === 'imageUri') {
          values.push(storeUrl(body[key]));
        } else if (key === 'boxId') {
          values.push(validBoxId(body[key]));
        } else if (key === 'purchaseId') {
          values.push(validPurchaseId(body[key]));
        } else if (key === 'photoUris') {
          values.push(Array.isArray(body[key]) ? JSON.stringify(body[key]) : body[key] || null);
        } else if (key === 'specifics') {
          values.push(
            body[key] && typeof body[key] === 'object' ? JSON.stringify(body[key]) : body[key] || null
          );
        } else {
          values.push(body[key]);
        }
      }
    }
    if (fields.length > 0) {
      fields.push('updatedAt = ?');
      values.push(now(), req.params.id);
      db.prepare(`UPDATE items SET ${fields.join(', ')} WHERE id = ?`).run(...values);
      if (body.imageUri !== undefined) {
        const nextImage = storeUrl(body.imageUri);
        if (existing.imageUri && existing.imageUri !== nextImage) {
          removeUpload(existing.imageUri);
        }
      }
    }
    res.json(itemOut(req, db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id)));
  });

  router.post('/items/facebook-listed', (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const listed = req.body?.listed ? 1 : 0;
    if (ids.length === 0) return res.json({ ok: true, updated: 0, listed: Boolean(listed) });

    const timestamp = now();
    const statement = db.prepare(
      'UPDATE items SET facebookListed = ?, facebookListedAt = ?, updatedAt = ? WHERE id = ?'
    );
    let updated = 0;
    db.exec('BEGIN');
    try {
      for (const id of ids) {
        const result = statement.run(listed, listed ? timestamp : null, timestamp, id);
        updated += Number(result.changes) || 0;
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      return res.status(500).json({ error: error.message });
    }
    res.json({ ok: true, updated, listed: Boolean(listed) });
  });

  router.delete('/items/:id', (req, res) => {
    const existing = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Item not found' });
    db.prepare('DELETE FROM items WHERE id = ?').run(req.params.id);
    removeUpload(existing.imageUri);
    res.json({ ok: true });
  });

  router.get('/items/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Item not found' });
    res.json(itemOut(req, row));
  });

  // ---- Sales ----

  router.get('/sales', (req, res) => {
    const { itemId } = req.query;
    const rows = itemId
      ? db.prepare('SELECT * FROM sales WHERE itemId = ? ORDER BY soldDate DESC').all(itemId)
      : db.prepare('SELECT * FROM sales ORDER BY soldDate DESC').all();
    res.json(rows.map((row) => ({ ...row, itemName: row.itemName || '' })));
  });

  router.post('/sales', (req, res) => {
    const body = req.body || {};
    const item = body.itemId
      ? db.prepare('SELECT * FROM items WHERE id = ?').get(body.itemId)
      : null;
    if (body.itemId && !item) return res.status(404).json({ error: 'Item not found' });

    const requested = Math.max(1, Number(body.quantity) || 1);
    // Never sell more units than the item has (when it is linked to an item).
    const quantity = item ? Math.min(requested, Math.max(1, Number(item.quantity) || 1)) : requested;
    const ebayOrderId = body.ebayOrderId ? String(body.ebayOrderId) : null;
    const ebayTransactionId = body.ebayTransactionId ? String(body.ebayTransactionId) : null;

    // eBay sync can run repeatedly: never record the same order line twice.
    if (ebayOrderId) {
      const existing = ebayTransactionId
        ? db
            .prepare('SELECT * FROM sales WHERE ebayOrderId = ? AND ebayTransactionId = ?')
            .get(ebayOrderId, ebayTransactionId)
        : db.prepare('SELECT * FROM sales WHERE ebayOrderId = ?').get(ebayOrderId);
      if (existing) {
        // Re-sync fills in figures earlier runs did not know: buyer shipping,
        // the real eBay fee, the label cost, and the gross sale amount.
        const updates = {};
        const shipping = Number(body.shippingCharged) || 0;
        if (shipping > 0 && Number(existing.shippingCharged || 0) !== shipping) {
          updates.shippingCharged = shipping;
        }
        const feesProvided =
          body.fees !== undefined && body.fees !== null && String(body.fees).trim() !== '';
        const fees = Number(body.fees) || 0;
        if (feesProvided && Number(existing.fees || 0) !== fees) {
          updates.fees = fees;
          updates.feesEstimated = 0;
        }
        const labelCost = Number(body.shippingCost);
        if (Number.isFinite(labelCost) && labelCost >= 0 && Number(existing.shippingCost || 0) !== labelCost) {
          updates.shippingCost = labelCost;
        }
        const gross = Number(body.salePrice);
        if (Number.isFinite(gross) && gross > 0 && Number(existing.salePrice || 0) !== gross) {
          updates.salePrice = gross;
        }

        const keys = Object.keys(updates);
        if (keys.length > 0) {
          db.prepare(
            `UPDATE sales SET ${keys.map((key) => `${key} = ?`).join(', ')}, updatedAt = ? WHERE id = ?`
          ).run(...keys.map((key) => updates[key]), now(), existing.id);
          Object.assign(existing, updates);
        }
        return res.json({
          sale: existing,
          item: item ? itemOut(req, item) : null,
          skipped: true,
        });
      }
    }
    const unitCost = unitCostForItem(item);
    const costBasis = unitCost * quantity;
    const number = (value) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const channel = ['ebay', 'reverb', 'other', 'local'].includes(body.channel) ? body.channel : 'local';
    const salePriceValue = number(body.salePrice);
    const feesProvided =
      body.fees !== undefined && body.fees !== null && String(body.fees).trim() !== '';
    let feesValue = number(body.fees);
    let feesEstimated = body.feesEstimated ? 1 : 0;
    // Only estimate when the caller had no fee data at all (eBay's order feed
    // has none; the Finances API provides the real figure).
    if (channel === 'ebay' && !feesProvided) {
      feesValue = Math.round((salePriceValue * 0.1325 + 0.3) * 100) / 100;
      feesEstimated = 1;
    }
    const id = crypto.randomUUID();
    const timestamp = now();
    const soldDate = body.soldDate ? Number(body.soldDate) : timestamp;

    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO sales (id, itemId, itemName, channel, quantity, salePrice, shippingCharged,
                            fees, shippingCost, unitCost, costBasis, buyer, notes, soldDate,
                            ebayOrderId, ebayTransactionId, feesEstimated, photoUri,
                            createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        item?.id ?? null,
        item?.name ?? String(body.itemName || ''),
        channel,
        quantity,
        salePriceValue,
        number(body.shippingCharged),
        feesValue,
        number(body.shippingCost),
        unitCost,
        costBasis,
        body.buyer ? String(body.buyer) : null,
        body.notes ? String(body.notes) : null,
        soldDate,
        ebayOrderId,
        ebayTransactionId,
        feesEstimated,
        body.photoUri ? String(body.photoUri) : null,
        timestamp,
        timestamp
      );

      let updated = null;
      if (item) {
        const remaining = Math.max(0, (Number(item.quantity) || 0) - quantity);
        const status = remaining > 0 ? item.status || 'in_stock' : 'sold';
        db.prepare(
          'UPDATE items SET quantity = ?, status = ?, soldAt = ?, updatedAt = ? WHERE id = ?'
        ).run(remaining, status, remaining > 0 ? null : soldDate, timestamp, item.id);
        updated = db.prepare('SELECT * FROM items WHERE id = ?').get(item.id);
      }
      db.exec('COMMIT');

      res.status(201).json({
        sale: db.prepare('SELECT * FROM sales WHERE id = ?').get(id),
        item: itemOut(req, updated),
      });
    } catch (error) {
      db.exec('ROLLBACK');
      res.status(500).json({ error: error.message });
    }
  });

  // ---- Purchases ----

  router.get('/purchases', (req, res) => {
    const rows = db
      .prepare(
        `SELECT p.*,
                COUNT(i.id) AS itemCount,
                COALESCE(SUM(i.quantity), 0) AS totalUnits
         FROM purchases p
         LEFT JOIN items i ON i.purchaseId = p.id
         GROUP BY p.id
         ORDER BY p.purchaseDate DESC, p.createdAt DESC`
      )
      .all();
    res.json(rows.map((row) => purchaseOut(req, row)));
  });

  router.post('/purchases', (req, res) => {
    const body = req.body || {};
    const id = body.id || crypto.randomUUID();
    const timestamp = now();
    const photos = Array.isArray(body.photoUris)
      ? body.photoUris.map((value) => storeUrl(value)).filter(Boolean)
      : [];
    db.prepare(
      `INSERT OR IGNORE INTO purchases
       (id, name, cost, quantity, distanceDriven, purchaseDate, supplier, notes, photoUris,
        pickupAddress, startAddress, facebookThread, shipped, shippingCost, trackingNumber,
        createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      body.name || '',
      body.cost ?? 0,
      body.quantity ?? null,
      body.distanceDriven ?? null,
      body.purchaseDate || timestamp,
      body.supplier || null,
      body.notes || null,
      serializePhotos(photos),
      body.pickupAddress || null,
      body.startAddress || null,
      body.facebookThread || null,
      body.shipped ? 1 : 0,
      body.shippingCost ?? null,
      body.trackingNumber || null,
      timestamp,
      timestamp
    );
    const row = db.prepare('SELECT * FROM purchases WHERE id = ?').get(id);
    res.status(201).json(purchaseOut(req, row));
  });

  const PURCHASE_FIELDS = [
    'name',
    'cost',
    'quantity',
    'distanceDriven',
    'purchaseDate',
    'supplier',
    'notes',
    'photoUris',
    'pickupAddress',
    'startAddress',
    'facebookThread',
    'shipped',
    'shippingCost',
    'trackingNumber',
  ];

  router.patch('/purchases/:id', (req, res) => {
    const existing = db.prepare('SELECT * FROM purchases WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Purchase not found' });

    const body = req.body || {};
    const fields = [];
    const values = [];
    let nextPhotos = null;
    for (const key of PURCHASE_FIELDS) {
      if (body[key] !== undefined) {
        fields.push(`${key} = ?`);
        if (key === 'photoUris') {
          const stored = Array.isArray(body.photoUris)
            ? body.photoUris.map((value) => storeUrl(value)).filter(Boolean)
            : [];
          nextPhotos = stored;
          values.push(serializePhotos(stored));
        } else {
          values.push(body[key]);
        }
      }
    }
    if (fields.length > 0) {
      fields.push('updatedAt = ?');
      values.push(now(), req.params.id);
      db.prepare(`UPDATE purchases SET ${fields.join(', ')} WHERE id = ?`).run(...values);
      if (nextPhotos) {
        const previous = parsePhotos(existing.photoUris);
        for (const photo of previous) {
          if (!nextPhotos.includes(photo)) removeUpload(photo);
        }
      }
    }
    const row = db
      .prepare(
        `SELECT p.*,
                COUNT(i.id) AS itemCount,
                COALESCE(SUM(i.quantity), 0) AS totalUnits
         FROM purchases p
         LEFT JOIN items i ON i.purchaseId = p.id
         WHERE p.id = ?
         GROUP BY p.id`
      )
      .get(req.params.id);
    res.json(purchaseOut(req, row));
  });

  router.delete('/purchases/:id', (req, res) => {
    const existing = db.prepare('SELECT * FROM purchases WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Purchase not found' });
    db.prepare('UPDATE items SET purchaseId = NULL, updatedAt = ? WHERE purchaseId = ?').run(
      now(),
      req.params.id
    );
    db.prepare('DELETE FROM purchases WHERE id = ?').run(req.params.id);
    for (const photo of parsePhotos(existing.photoUris)) {
      removeUpload(photo);
    }
    res.json({ ok: true });
  });

  router.get('/purchases/:id/items', (req, res) => {
    const rows = db
      .prepare('SELECT * FROM items WHERE purchaseId = ? ORDER BY createdAt DESC')
      .all(req.params.id);
    res.json(rows.map((row) => itemOut(req, row)));
  });

  router.get('/purchases/:id', (req, res) => {
    const row = db
      .prepare(
        `SELECT p.*,
                COUNT(i.id) AS itemCount,
                COALESCE(SUM(i.quantity), 0) AS totalUnits
         FROM purchases p
         LEFT JOIN items i ON i.purchaseId = p.id
         WHERE p.id = ?
         GROUP BY p.id`
      )
      .get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Purchase not found' });
    res.json(purchaseOut(req, row));
  });

  // ---- Uploads ----

  router.post('/uploads', upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    res.status(201).json({ url: `${baseUrl(req)}/uploads/${req.file.filename}` });
  });

  router.post('/uploads/delete', (req, res) => {
    removeUpload((req.body || {}).url);
    res.json({ ok: true });
  });

  router.use((error, req, res, next) => {
    if (!error) return next();
    console.error('[inventory]', error.message);
    res.status(400).json({ error: error.message || 'Request failed' });
  });

  return router;
};
