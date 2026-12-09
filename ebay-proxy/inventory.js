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
ensureColumn('items', 'facebookListed', 'INTEGER DEFAULT 0');
ensureColumn('items', 'facebookListedAt', 'INTEGER');
ensureColumn('items', 'listedPrice', 'REAL');
ensureColumn('items', 'listedAt', 'INTEGER');
ensureColumn('sales', 'quantity', 'INTEGER DEFAULT 1');
ensureColumn('sales', 'unitCost', 'REAL DEFAULT 0');
ensureColumn('sales', 'costBasis', 'REAL DEFAULT 0');
ensureColumn('sales', 'ebayOrderId', 'TEXT');
ensureColumn('sales', 'ebayTransactionId', 'TEXT');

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
  typeof value === 'string' && value.startsWith('/uploads/') ? `${baseUrl(req)}${value}` : value;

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
        photoUris: parsePhotos(row.photoUris).map((value) => displayUrl(req, value)),
      }
    : null;

const validBoxId = (value) =>
  value && db.prepare('SELECT 1 AS found FROM boxes WHERE id = ?').get(value) ? value : null;

const validPurchaseId = (value) =>
  value && db.prepare('SELECT 1 AS found FROM purchases WHERE id = ?').get(value) ? value : null;

// The photo board is a browser page: it cannot send the key header, and its
// <img> tags cannot either. Those two routes are read-only and tailnet-only.
const PUBLIC_PREFIXES = ['/marketplace/photos', '/marketplace/image'];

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

  // ---- Facebook Marketplace photo board ----
  // A plain HTML page (best on the PC browser) grouping each in-stock item's
  // photos so they can be dragged straight into Facebook's uploader.
  router.get('/marketplace/image', async (req, res) => {
    const target = String(req.query.url || '');
    if (!/^https:\/\/i\.ebayimg\.com\//i.test(target)) {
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

  // Minimal ZIP writer (store, no compression): images are already compressed,
  // and this avoids adding a dependency for "download all photos".
  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  const crc32 = (buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buffer.length; i += 1) c = crcTable[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const buildZip = (files) => {
    const chunks = [];
    const central = [];
    let offset = 0;

    for (const file of files) {
      const name = Buffer.from(file.name, 'utf8');
      const data = file.data;
      const crc = crc32(data);

      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0, 6);
      local.writeUInt16LE(0, 8);
      local.writeUInt16LE(0, 10);
      local.writeUInt16LE(0, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(name.length, 26);
      local.writeUInt16LE(0, 28);
      chunks.push(local, name, data);

      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(0, 8);
      cd.writeUInt16LE(0, 10);
      cd.writeUInt16LE(0, 12);
      cd.writeUInt16LE(0, 14);
      cd.writeUInt32LE(crc, 16);
      cd.writeUInt32LE(data.length, 20);
      cd.writeUInt32LE(data.length, 24);
      cd.writeUInt16LE(name.length, 28);
      cd.writeUInt16LE(0, 30);
      cd.writeUInt16LE(0, 32);
      cd.writeUInt16LE(0, 34);
      cd.writeUInt16LE(0, 36);
      cd.writeUInt32LE(0, 38);
      cd.writeUInt32LE(offset, 42);
      central.push(cd, name);

      offset += local.length + name.length + data.length;
    }

    const centralBuffer = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralBuffer.length, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);

    return Buffer.concat([...chunks, centralBuffer, end]);
  };

  router.get('/marketplace/photos/:id.zip', async (req, res) => {
    const row = db.prepare('SELECT name, imageUri, photoUris FROM items WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).send('Item not found');

    const photos = [...new Set([...parsePhotoList(row.photoUris), row.imageUri].filter(Boolean))];
    const files = [];
    for (let index = 0; index < photos.length; index += 1) {
      const uri = photos[index];
      try {
        let buffer = null;
        if (/^https?:\/\//i.test(uri)) {
          const response = await fetch(uri);
          if (response.ok) buffer = Buffer.from(await response.arrayBuffer());
        } else {
          const filePath = path.join(UPLOAD_DIR, path.basename(uri));
          if (fs.existsSync(filePath)) buffer = fs.readFileSync(filePath);
        }
        if (buffer) {
          const extension = (uri.split('?')[0].match(/\.[a-z0-9]+$/i) || ['.jpg'])[0].toLowerCase();
          files.push({ name: `${String(index + 1).padStart(2, '0')}${extension}`, data: buffer });
        }
      } catch {
        // skip a photo that cannot be fetched
      }
    }

    if (files.length === 0) return res.status(404).send('No photos for this item');
    const safeName = String(row.name || 'item').replace(/[^a-z0-9]+/gi, '-').slice(0, 40);
    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', `attachment; filename="${safeName || 'item'}.zip"`);
    res.send(buildZip(files));
  });

  router.get('/marketplace/photos', (req, res) => {
    const rows = db
      .prepare(
        `SELECT id, name, condition, imageUri, photoUris, ebayItemId, listedPrice
         FROM items
         WHERE COALESCE(status, 'in_stock') != 'sold'
         ORDER BY updatedAt DESC`
      )
      .all();

    const esc = (value) =>
      String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const cards = rows
      .map((row) => {
        const photos = [...new Set([...(parsePhotoList(row.photoUris)), row.imageUri].filter(Boolean))];
        if (photos.length === 0) return '';
        const images = photos
          .map((uri) => {
            const src = /^https?:\/\//i.test(uri)
              ? `/api/inventory/marketplace/image?url=${encodeURIComponent(uri)}`
              : uri;
            return `<img src="${esc(src)}" draggable="true" loading="lazy" alt="" />`;
          })
          .join('');
        return `<section class="card">
          <h2>${esc(row.name)}</h2>
          <p class="meta">${esc(row.condition || '')}${row.listedPrice ? ` · $${esc(row.listedPrice)}` : ''}${row.ebayItemId ? ` · eBay ${esc(row.ebayItemId)}` : ''}</p>
          <div class="thumbs">${images}</div>
          <div class="links">
            <a class="zip" href="/api/inventory/marketplace/photos/${encodeURIComponent(row.id)}.zip">Download all photos (.zip)</a>
            ${row.ebayItemId ? `<a class="zip" target="_blank" rel="noopener" href="https://www.ebay.com/itm/${encodeURIComponent(row.ebayItemId)}">eBay listing</a>` : ''}
            <a class="zip" target="_blank" rel="noopener" href="https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(String(row.name || '').slice(0, 80))}&amp;LH_Sold=1&amp;LH_Complete=1&amp;_ipg=60">Sold comps</a>
          </div>
        </section>`;
      })
      .join('');

    res.type('html').send(`<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Marketplace photo board</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 20px; background: #f6f7f9; color: #111; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .hint { color: #555; margin: 0 0 20px; }
  .card { background: #fff; border: 1px solid #ddd; border-radius: 10px; padding: 14px; margin-bottom: 14px; }
  .card h2 { font-size: 15px; margin: 0 0 4px; }
  .meta { color: #666; font-size: 12px; margin: 0 0 10px; }
  .thumbs { display: flex; flex-wrap: wrap; gap: 8px; }
  .thumbs img { width: 150px; height: 150px; object-fit: cover; border-radius: 8px; border: 1px solid #eee; cursor: grab; background: #fafafa; }
  .links { margin-top: 10px; display: flex; gap: 14px; }
  .zip { display: inline-block; font-size: 12px; color: #1877F2; text-decoration: none; font-weight: 600; }
  .zip:hover { text-decoration: underline; }
</style></head>
<body>
  <h1>Marketplace photo board</h1>
  <p class="hint">${rows.length} item(s). Drag a photo straight into the Facebook uploader, or right-click to save.</p>
  ${cards || '<p>No in-stock items with photos.</p>'}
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
        createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
                            ebayOrderId, ebayTransactionId, feesEstimated, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
