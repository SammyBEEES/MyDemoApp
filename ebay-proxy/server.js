import './env.js';
import express from 'express';
import cors from 'cors';
import axios from 'axios';
import { parseStringPromise, Builder } from 'xml2js';
import { createInventoryRouter, UPLOAD_DIR } from './inventory.js';

const app = express();
// Behind `tailscale serve` (a loopback proxy) the TLS-terminated request arrives
// over plain HTTP, but X-Forwarded-Proto says https. Trust only loopback so
// photo URLs are generated as https and don't get blocked as mixed content.
app.set('trust proxy', 'loopback');
const allowedOrigins = (
  process.env.PROXY_ALLOWED_ORIGINS || 'http://localhost:8081,http://localhost:19006'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({ origin: allowedOrigins }));
app.use(express.json());

app.get('/', (req, res) => {
  res
    .type('text/plain')
    .send('Inventory server is running. Use the inventory app, or /health for status.');
});

app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'inventory' });
});

app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '1d' }));
app.use('/api/inventory', createInventoryRouter());

const escapeXml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const TOKEN = process.env.EBAY_AUTH_TOKEN || '';
const SITE_ID = process.env.EBAY_SITE_ID || '0';
const ENV = process.env.EBAY_ENV || 'production';
const APP_ID = process.env.EBAY_APP_ID || '';
const DEV_ID = process.env.EBAY_DEV_ID || '';
const CERT_ID = process.env.EBAY_CERT_ID || '';

const getEndpoint = () => {
  if (ENV === 'sandbox') {
    return 'https://api.sandbox.ebay.com/ws/api.dll';
  }
  return 'https://api.ebay.com/ws/api.dll';
};

const upscalePicture = (url) => {
  if (!url) return null;
  return String(url).replace(/\/s-l\d+\./, '/s-l500.');
};

const buildHeaders = (callName) => {
  const headers = {
    'X-EBAY-API-COMPATIBILITY-LEVEL': '967',
    'X-EBAY-API-CALL-NAME': callName,
    'X-EBAY-API-SITEID': SITE_ID,
    'Content-Type': 'text/xml',
  };
  if (DEV_ID) headers['X-EBAY-API-DEV-NAME'] = DEV_ID;
  if (APP_ID) headers['X-EBAY-API-APP-NAME'] = APP_ID;
  if (CERT_ID) headers['X-EBAY-API-CERT-NAME'] = CERT_ID;
  return headers;
};

app.get('/api/debug', async (req, res) => {
  try {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<GeteBayOfficialTimeRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <RequesterCredentials>
    <eBayAuthToken>${escapeXml(TOKEN)}</eBayAuthToken>
  </RequesterCredentials>
  <Version>967</Version>
</GeteBayOfficialTimeRequest>`;
    const resp = await axios.post(getEndpoint(), xml, { headers: buildHeaders('GeteBayOfficialTime') });
    const parsed = await parseStringPromise(resp.data, { explicitArray: false, ignoreAttrs: true });
    res.json({ ok: parsed?.GeteBayOfficialTimeResponse?.Ack, time: parsed?.GeteBayOfficialTimeResponse?.Timestamp });
  } catch (e) {
    res.status(500).json({ error: e.message, details: e.response?.data?.substring(0, 200) });
  }
});

app.get('/api/debug/policies', async (req, res) => {
  try {
    if (!TOKEN) return res.status(400).json({ error: 'Missing EBAY_AUTH_TOKEN' });
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<GetUserPreferencesRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <RequesterCredentials>
    <eBayAuthToken>${escapeXml(TOKEN)}</eBayAuthToken>
  </RequesterCredentials>
  <ShowSellerProfilePreferences>true</ShowSellerProfilePreferences>
  <Version>967</Version>
</GetUserPreferencesRequest>`;
    const resp = await axios.post(getEndpoint(), xml, { headers: buildHeaders('GetUserPreferences') });
    const parsed = await parseStringPromise(resp.data, { explicitArray: false, ignoreAttrs: true });
    const response = parsed?.GetUserPreferencesResponse;
    if (response?.Ack === 'Failure') {
      return res.status(400).json({ error: response?.Errors?.LongMessage || 'eBay rejected the request' });
    }
    const details = response?.SellerProfilePreferences?.SupportedSellerProfiles?.SupportedSellerProfile;
    const list = details ? (Array.isArray(details) ? details : [details]) : [];
    const prefs = response?.SellerProfilePreferences;
    res.json({
      optedIn: String(prefs?.SellerProfileOptedIn) === 'true',
      profiles: list.map((profile) => ({
        type: profile.ProfileType,
        name: profile.ProfileName,
        id: profile.ProfileID,
        categoryGroup: profile.CategoryGroup?.CategoryName || null,
        isDefault: String(profile.ProfileDefault) === 'true',
      })),
      // Only included when nothing was parsed, so we can see the real shape.
      raw: list.length === 0 ? prefs || response?.Errors || null : undefined,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/debug/myeBay', async (req, res) => {
  try {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<GetMyeBaySellingRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <RequesterCredentials>
    <eBayAuthToken>${escapeXml(TOKEN)}</eBayAuthToken>
  </RequesterCredentials>
  <ActiveList>
    <Include>true</Include>
    <Pagination>
      <EntriesPerPage>200</EntriesPerPage>
      <PageNumber>1</PageNumber>
    </Pagination>
  </ActiveList>
  <Version>967</Version>
</GetMyeBaySellingRequest>`;
    const resp = await axios.post(getEndpoint(), xml, { headers: buildHeaders('GetMyeBaySelling') });
    const parsed = await parseStringPromise(resp.data, { explicitArray: false, ignoreAttrs: true });
    res.json({ raw: parsed?.GetMyeBaySellingResponse });
  } catch (e) {
    res.status(500).json({ error: e.message, details: e.response?.data?.substring(0, 300) });
  }
});

app.get('/api/ebay/listings', async (req, res) => {
  try {
    if (!TOKEN) {
      return res.status(400).json({ error: 'Missing EBAY_AUTH_TOKEN' });
    }
    // active | sold | unsold — all three are valid seeds for a new listing.
    const kind = ['active', 'sold', 'unsold'].includes(req.query.kind) ? req.query.kind : 'active';
    const listTag = { active: 'ActiveList', sold: 'SoldList', unsold: 'UnsoldList' }[kind];
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<GetMyeBaySellingRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <RequesterCredentials>
    <eBayAuthToken>${escapeXml(TOKEN)}</eBayAuthToken>
  </RequesterCredentials>
  <${listTag}>
    <Include>true</Include>
    <Pagination>
      <EntriesPerPage>200</EntriesPerPage>
      <PageNumber>1</PageNumber>
    </Pagination>
  </${listTag}>
  <Version>967</Version>
</GetMyeBaySellingRequest>`;
    const resp = await axios.post(getEndpoint(), xml, { headers: buildHeaders('GetMyeBaySelling') });
    const parsed = await parseStringPromise(resp.data, { explicitArray: false, ignoreAttrs: true });
    const items = parsed?.GetMyeBaySellingResponse?.[listTag]?.ItemArray?.Item;
    if (!items) return res.json({ kind, listings: [] });
    const list = Array.isArray(items) ? items : [items];
    const result = list.map((it) => ({
      itemId: it.ItemID,
      title: it.Title,
      sku: it.SKU || null,
      quantity: Number(it.Quantity) || 0,
      price: it.SellingStatus?.CurrentPrice?._ || it.SellingStatus?.CurrentPrice,
      picture: upscalePicture(it.PictureDetails?.GalleryURL),
      endedAt: it.SellingStatus?.EndTime || null,
      status: kind,
    }));
    res.json({ kind, listings: result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const buildGetItemXML = (itemId) => `<?xml version="1.0" encoding="utf-8"?>
<GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <RequesterCredentials>
    <eBayAuthToken>${escapeXml(TOKEN)}</eBayAuthToken>
  </RequesterCredentials>
  <ItemID>${escapeXml(itemId)}</ItemID>
  <DetailLevel>ReturnAll</DetailLevel>
  <Version>967</Version>
</GetItemRequest>`;

app.get('/api/ebay/item/:itemId', async (req, res) => {
  try {
    if (!TOKEN) return res.status(400).json({ error: 'Missing EBAY_AUTH_TOKEN' });
    const xml = buildGetItemXML(req.params.itemId);
    const resp = await axios.post(getEndpoint(), xml, { headers: buildHeaders('GetItem') });
    const parsed = await parseStringPromise(resp.data, { explicitArray: false, ignoreAttrs: true });
    const response = parsed?.GetItemResponse;
    if (!response || response.Ack === 'Failure' || !response.Item) {
      return res.status(400).json({
        error: response?.Errors?.LongMessage || 'GetItem returned no item',
        ack: response?.Ack || null,
        errors: response?.Errors || null,
      });
    }
    res.json({ item: response.Item });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/ebay/orders', async (req, res) => {
  try {
    if (!TOKEN) {
      return res.status(400).json({ error: 'Missing EBAY_AUTH_TOKEN' });
    }
    const orders = [];
    const requestTime = Date.now();
    // eBay's GetOrders API rejects CreateTimeFrom older than 90 days, so this
    // is the maximum history available through this endpoint.
    const createTimeTo = new Date(requestTime - 2 * 60 * 1000).toISOString();
    const createTimeFrom = new Date(requestTime - 89 * 24 * 60 * 60 * 1000).toISOString();
    let pageNumber = 1;
    let hasMoreOrders = true;

    while (hasMoreOrders && pageNumber <= 10) {
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<GetOrdersRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <RequesterCredentials>
    <eBayAuthToken>${escapeXml(TOKEN)}</eBayAuthToken>
  </RequesterCredentials>
  <CreateTimeFrom>${createTimeFrom}</CreateTimeFrom>
  <CreateTimeTo>${createTimeTo}</CreateTimeTo>
  <OrderRole>Seller</OrderRole>
  <OrderStatus>Completed</OrderStatus>
  <SortingOrder>Descending</SortingOrder>
  <Pagination>
    <EntriesPerPage>200</EntriesPerPage>
    <PageNumber>${pageNumber}</PageNumber>
  </Pagination>
  <Version>967</Version>
</GetOrdersRequest>`;
      const resp = await axios.post(getEndpoint(), xml, { headers: buildHeaders('GetOrders') });
      const parsed = await parseStringPromise(resp.data, { explicitArray: false });
      const ordersResp = parsed?.GetOrdersResponse;

      if (!ordersResp || ordersResp.Ack === 'Failure') {
        const apiErrors = ordersResp?.Errors;
        const errors = Array.isArray(apiErrors) ? apiErrors : apiErrors ? [apiErrors] : [];
        const message = errors
          .map((error) => error.LongMessage || error.ShortMessage)
          .filter(Boolean)
          .join('; ');
        throw new Error(message || `eBay order request failed (${ordersResp?.Ack || 'no response'})`);
      }

      const orderArray = ordersResp.OrderArray?.Order;
      const pageOrders = orderArray ? (Array.isArray(orderArray) ? orderArray : [orderArray]) : [];
      for (const order of pageOrders) {
        const txArray = order.TransactionArray?.Transaction;
        const transactions = txArray ? (Array.isArray(txArray) ? txArray : [txArray]) : [];
        for (const tx of transactions) {
          const transactionPrice = tx.TransactionPrice;
          orders.push({
            orderId: order.OrderID,
            transactionId: tx.TransactionID,
            itemId: tx.Item?.ItemID,
            title: tx.Item?.Title,
            sku: tx.Item?.SKU || null,
            quantity: Number(tx.QuantityPurchased) || 1,
            price: transactionPrice?._ || transactionPrice || null,
            currency: transactionPrice?.$?.currencyID || null,
            buyer: order.Buyer?.UserID || tx.Buyer?.UserID || null,
            createdDate: order.CreatedTime || tx.CreatedTime || null,
            shippingStatus: order.ShippedTime
              ? 'Shipped'
              : order.PaidTime
                ? 'Paid'
                : 'Awaiting payment',
            picture: upscalePicture(tx.Item?.PictureDetails?.GalleryURL),
          });
        }
      }

      hasMoreOrders = String(ordersResp.HasMoreOrders).toLowerCase() === 'true';
      pageNumber++;
    }

    orders.sort((a, b) => new Date(b.createdDate || 0) - new Date(a.createdDate || 0));
    res.json({ orders });
  } catch (e) {
    res.status(502).json({ error: e.message || 'Failed to fetch eBay orders' });
  }
});

const buildReviseInventoryStatusXML = (itemId, quantity) => {
  const builder = new Builder({ headless: true, rootName: 'ReviseInventoryStatusRequest' });
  const obj = {
    $: { xmlns: 'urn:ebay:apis:eBLBaseComponents' },
    RequesterCredentials: {
      eBayAuthToken: TOKEN,
    },
    InventoryStatus: {
      ItemID: itemId,
      Quantity: quantity,
    },
    Version: '967',
  };
  return builder.buildObject(obj);
};

app.post('/api/ebay/revise', async (req, res) => {
  try {
    if (!TOKEN) return res.status(400).json({ error: 'Missing EBAY_AUTH_TOKEN' });
    const { itemId, quantity } = req.body;
    const xml = buildReviseInventoryStatusXML(itemId, quantity);
    const resp = await axios.post(getEndpoint(), xml, { headers: buildHeaders('ReviseInventoryStatus') });
    const parsed = await parseStringPromise(resp.data, { explicitArray: false, ignoreAttrs: true });
    res.json({ result: parsed?.ReviseInventoryStatusResponse });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const PORT = process.env.PORT || 4000;
const HOST = process.env.PROXY_HOST || '0.0.0.0';

app.listen(PORT, HOST, () => {
  console.log(`eBay proxy running on http://${HOST}:${PORT}`);
});
