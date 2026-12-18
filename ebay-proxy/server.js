import './env.js';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import axios from 'axios';
import { parseStringPromise, Builder } from 'xml2js';
import { createInventoryRouter, UPLOAD_DIR, DATA_DIR, markItemListed } from './inventory.js';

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
app.use(express.json({ limit: '10mb' }));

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

// Sell Fulfillment REST Order API (replaces the deprecated GetOrders call).
// Only paid, completed orders are returned, matching what the old GetOrders
// request asked for (OrderStatus = Completed).
const fetchOrdersWithRest = async () => {
  const token = await getAccessToken();
  const orders = [];
  const requestTime = Date.now();
  const to = new Date(requestTime - 2 * 60 * 1000).toISOString();
  const from = new Date(requestTime - 89 * 24 * 60 * 60 * 1000).toISOString();
  const filter = `creationdate:[${from}..${to}]`;
  const limit = 100;
  const marketplaceId =
    { 0: 'EBAY_US', 2: 'EBAY_CA', 3: 'EBAY_GB', 77: 'EBAY_DE', 15: 'EBAY_AU' }[
      String(SITE_ID)
    ] || 'EBAY_US';

  let offset = 0;
  for (let page = 0; page < 20; page += 1) {
    const resp = await axios.get(`${fulfillmentBase()}/order`, {
      params: { filter, limit, offset },
      headers: {
        Authorization: `Bearer ${token}`,
        'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
        Accept: 'application/json',
      },
    });
    const pageOrders = Array.isArray(resp.data?.orders) ? resp.data.orders : [];
    for (const order of pageOrders) {
      if (order.cancelStatus?.cancelState === 'CANCELED') continue;
      const paymentStatus = order.orderPaymentStatus;
      if (
        paymentStatus &&
        paymentStatus !== 'PAID' &&
        paymentStatus !== 'PARTIALLY_REFUNDED'
      ) {
        continue;
      }
      const fulfillmentStatus = order.orderFulfillmentStatus;
      if (fulfillmentStatus && fulfillmentStatus !== 'FULFILLED') continue;

      const shippingCharge =
        Number(
          order.pricingSummary?.deliveryCost?.value ??
            order.pricingSummary?.deliveryCost?.amount ??
            0
        ) || 0;
      const orderTotal =
        Number(
          order.pricingSummary?.total?.value ??
            order.pricingSummary?.total?.amount ??
            order.total?.value ??
            0
        ) || 0;
      const buyer = order.buyer?.username || null;
      const lineItems = Array.isArray(order.lineItems) ? order.lineItems : [];
      for (const lineItem of lineItems) {
        const quantity = Math.max(1, Number(lineItem.quantity) || 1);
        const costObj = lineItem.lineItemCost || lineItem.total || {};
        const lineTotal = Number(costObj.value ?? costObj.amount);
        const unitPrice = Number.isFinite(lineTotal) ? lineTotal / quantity : NaN;
        orders.push({
          orderId: order.orderId || null,
          transactionId: lineItem.lineItemId || null,
          itemId: lineItem.legacyItemId || lineItem.itemId || null,
          title: lineItem.title || null,
          sku: lineItem.sku || null,
          quantity,
          price: Number.isFinite(unitPrice) ? Number(unitPrice.toFixed(2)) : null,
          currency: costObj.currency || null,
          buyer,
          createdDate: order.creationDate || null,
          shippingStatus: 'Shipped',
          picture: null,
          shippingCharged: shippingCharge,
          orderTotal,
        });
      }
    }
    if (pageOrders.length < limit) break;
    offset += limit;
  }

  orders.sort((a, b) => new Date(b.createdDate || 0) - new Date(a.createdDate || 0));
  return orders;
};

// Legacy Trading API GetOrders. Kept only as a fallback while the REST
// migration is being verified - eBay retires GetOrders on 30 Jun 2027.
const fetchOrdersWithTrading = async () => {
  if (!TOKEN) {
    throw new Error('Missing EBAY_AUTH_TOKEN');
  }
    const orders = [];
    const requestTime = Date.now();
    // Legacy Trading API fallback: rejects CreateTimeFrom older than 90 days.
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
        const shippingCost = order.ShippingServiceSelected?.ShippingServiceCost;
        const orderTotal = order.Total;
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
            shippingCharged: Number(shippingCost?._ || shippingCost || 0) || 0,
            orderTotal: Number(orderTotal?._ || orderTotal || 0) || 0,
          });
        }
      }

      hasMoreOrders = String(ordersResp.HasMoreOrders).toLowerCase() === 'true';
      pageNumber++;
    }

    orders.sort((a, b) => new Date(b.createdDate || 0) - new Date(a.createdDate || 0));
  return orders;
};

app.get('/api/ebay/orders', async (req, res) => {
  try {
    let orders;
    try {
      orders = await fetchOrdersWithRest();
    } catch (restError) {
      const detail = restError.response?.data;
      const message =
        detail?.errors?.[0]?.message || JSON.stringify(detail) || restError.message;
      console.warn('[ebay] Sell Fulfillment Order API failed, falling back to GetOrders:', message);
      orders = await fetchOrdersWithTrading();
    }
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


// ---- Listing ----
// Selling is fixed price (GTC) with inline shipping, matching how this account
// already lists on ebay.com. No business policies are involved.

const LISTING_LOCATION = process.env.EBAY_LOCATION || 'Auburn, Massachusetts';
const LISTING_POSTAL = process.env.EBAY_POSTAL_CODE || '01501';
const LISTING_SHIPPING_COST = Number(process.env.EBAY_SHIPPING_COST || 8.95);
const CONDITION_IDS = { New: '1000', Used: '3000', 'For parts': '7000' };

const buildItemSpecificsXML = (specifics) => {
  const entries = Object.entries(specifics || {}).filter(([, value]) => String(value || '').trim());
  if (entries.length === 0) return '';
  const rows = entries
    .map(
      ([name, value]) =>
        `<NameValueList><Name>${escapeXml(name)}</Name><Value>${escapeXml(String(value))}</Value></NameValueList>`
    )
    .join('');
  return `<ItemSpecifics>${rows}</ItemSpecifics>`;
};

const buildShippingXML = (shipping) => {
  // Calculated is the default: it mirrors how this account already lists.
  const type = shipping?.type === 'flat' ? 'Flat' : 'Calculated';
  if (type === 'Flat') {
    const cost = Number(shipping?.cost ?? LISTING_SHIPPING_COST) || LISTING_SHIPPING_COST;
    return `<ShippingDetails>
      <ShippingType>Flat</ShippingType>
      <ShippingServiceOptions>
        <ShippingService>USPSPriority</ShippingService>
        <ShippingServiceCost currencyID="USD">${cost.toFixed(2)}</ShippingServiceCost>
        <ShippingServicePriority>1</ShippingServicePriority>
      </ShippingServiceOptions>
    </ShippingDetails>`;
  }

  const weightMajor = Math.max(0, Number(shipping?.weightMajor ?? 1) || 0);
  const weightMinor = Math.max(0, Number(shipping?.weightMinor ?? 0) || 0);
  const length = Number(shipping?.length ?? 10) || 10;
  const width = Number(shipping?.width ?? 8) || 8;
  const depth = Number(shipping?.depth ?? 4) || 4;
  const variant = shipping?.variant || 'B';

  const calcB = `<CalculatedShippingRate>
      <WeightMajor unit="lbs">${weightMajor}</WeightMajor>
      <WeightMinor unit="oz">${weightMinor}</WeightMinor>
      <ShippingPackage>PackageThickEnvelope</ShippingPackage>
      <PackageLength unit="in">${length}</PackageLength>
      <PackageWidth unit="in">${width}</PackageWidth>
      <PackageDepth unit="in">${depth}</PackageDepth>
    </CalculatedShippingRate>`;

  const calcD = `<CalculatedShippingRate>
      <WeightMajor>${weightMajor}</WeightMajor>
      <WeightMinor>${weightMinor}</WeightMinor>
      <ShippingPackage>PackageThickEnvelope</ShippingPackage>
      <PackageLength>${length}</PackageLength>
      <PackageWidth>${width}</PackageWidth>
      <PackageDepth>${depth}</PackageDepth>
    </CalculatedShippingRate>`;

  const calc = variant === 'D' ? calcD : calcB;
  const postal =
    variant === 'C' ? `<OriginatingPostalCode>${escapeXml(LISTING_POSTAL)}</OriginatingPostalCode>` : '';

  return `<ShippingDetails>
    <ShippingType>Calculated</ShippingType>
    ${postal}
    ${calc}
    <ShippingServiceOptions>
      <ShippingService>USPSParcel</ShippingService>
      <ShippingServicePriority>1</ShippingServicePriority>
    </ShippingServiceOptions>
  </ShippingDetails>`;
};

const buildListingItemXML = (body) => {
  const conditionId = CONDITION_IDS[body.condition] || CONDITION_IDS.New;
  const pictures = (Array.isArray(body.pictures) ? body.pictures : []).filter(Boolean);
  const pictureXml =
    pictures.length > 0
      ? `<PictureDetails>${pictures
          .map((url) => `<PictureURL>${escapeXml(url)}</PictureURL>`)
          .join('')}</PictureDetails>`
      : '';
  // Inside CDATA, so escape only the terminator, not the text.
  const description = `<div>${String(body.description || body.title || '')
    .split('\n')
    .join('<br/>')
    .replace(/\]\]>/g, ']]&gt;')}</div>`;

  return `<Item>
    <Title>${escapeXml(String(body.title || '').slice(0, 80))}</Title>
    <Description><![CDATA[${description}]]></Description>
    <PrimaryCategory><CategoryID>${escapeXml(String(body.categoryId || '261068'))}</CategoryID></PrimaryCategory>
    <StartPrice currencyID="USD">${Number(body.price || 0).toFixed(2)}</StartPrice>
    <ConditionID>${conditionId}</ConditionID>
    <Quantity>${Math.max(1, Number(body.quantity) || 1)}</Quantity>
    <ListingType>FixedPriceItem</ListingType>
    <ListingDuration>GTC</ListingDuration>
    <Country>US</Country>
    <Currency>USD</Currency>
    <Location>${escapeXml(LISTING_LOCATION)}</Location>
    <PostalCode>${escapeXml(LISTING_POSTAL)}</PostalCode>
    <DispatchTimeMax>3</DispatchTimeMax>
    ${buildShippingXML(body.shipping)}
    <ReturnPolicy><ReturnsAcceptedOption>ReturnsNotAccepted</ReturnsAcceptedOption></ReturnPolicy>
    ${pictureXml}
    ${buildItemSpecificsXML(body.specifics)}
  </Item>`;
};

const uploadPictureToEbay = async (filePath) => {
  const data = fs.readFileSync(filePath);
  const boundary = `MIMEBoundary${Date.now()}${Math.random().toString(16).slice(2)}`;
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<UploadSiteHostedPicturesRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <RequesterCredentials>
    <eBayAuthToken>${escapeXml(TOKEN)}</eBayAuthToken>
  </RequesterCredentials>
  <PictureName>inventory</PictureName>
</UploadSiteHostedPicturesRequest>`;

  const head =
    `--${boundary}\r\n` +
    'Content-Type: application/xop+xml; charset=UTF-8; type="text/xml"\r\n' +
    'Content-Transfer-Encoding: binary\r\n' +
    'Content-ID: <0.0@ebay.com>\r\n\r\n';
  const mid =
    `\r\n--${boundary}\r\n` +
    'Content-Type: image/jpeg\r\n' +
    'Content-Transfer-Encoding: binary\r\n' +
    'Content-ID: <image@ebay.com>\r\n\r\n';
  const tail = `\r\n--${boundary}--\r\n`;

  const payload = Buffer.concat([Buffer.from(head + xml + mid, 'utf8'), data, Buffer.from(tail, 'utf8')]);

  const resp = await axios.post(getEndpoint(), payload, {
    headers: {
      ...buildHeaders('UploadSiteHostedPictures'),
      'Content-Type': `multipart/related; boundary="${boundary}"`,
    },
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
  });
  const parsed = await parseStringPromise(resp.data, { explicitArray: false, ignoreAttrs: true });
  const response = parsed?.UploadSiteHostedPicturesResponse;
  if (!response || response.Ack === 'Failure') {
    throw new Error(response?.Errors?.LongMessage || 'eBay rejected the picture upload');
  }
  return response?.SiteHostedPictureDetails?.FullURL || null;
};

const runListingCall = (callName) => async (req, res) => {
  try {
    if (!TOKEN) return res.status(400).json({ error: 'Missing EBAY_AUTH_TOKEN' });
    const body = req.body || {};
    if (!body.title || !body.price) {
      return res.status(400).json({ error: 'title and price are required' });
    }

    const pictures = [];
    for (const picture of Array.isArray(body.pictures) ? body.pictures : []) {
      if (!picture) continue;
      if (/^https?:\/\//i.test(picture)) {
        pictures.push(picture);
        continue;
      }
      const name = path.basename(String(picture));
      const filePath = path.join(UPLOAD_DIR, name);
      if (!fs.existsSync(filePath)) continue;
      const hosted = await uploadPictureToEbay(filePath);
      if (hosted) pictures.push(hosted);
    }

    const xml = `<?xml version="1.0" encoding="utf-8"?>
<${callName}Request xmlns="urn:ebay:apis:eBLBaseComponents">
  <RequesterCredentials>
    <eBayAuthToken>${escapeXml(TOKEN)}</eBayAuthToken>
  </RequesterCredentials>
  ${buildListingItemXML({ ...body, pictures })}
  <Version>967</Version>
</${callName}Request>`;

    const resp = await axios.post(getEndpoint(), xml, { headers: buildHeaders(callName) });
    const parsed = await parseStringPromise(resp.data, { explicitArray: false, ignoreAttrs: true });
    const response = parsed?.[`${callName}Response`];
    const errors = response?.Errors
      ? Array.isArray(response.Errors)
        ? response.Errors
        : [response.Errors]
      : [];

    if (callName === 'AddFixedPriceItem' && body.itemId && response?.ItemID) {
      markItemListed(body.itemId, response.ItemID, body.price);
    }

    res.status(response?.Ack === 'Failure' ? 400 : 200).json({
      ack: response?.Ack || null,
      itemId: response?.ItemID || null,
      fees: response?.Fees || null,
      errors: errors.map((error) => ({
        code: error.ErrorCode,
        severity: error.SeverityCode,
        message: error.LongMessage || error.ShortMessage,
      })),
      pictures,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};


// ---- eBay OAuth (Sell Finances: real fees) ----
const CLIENT_ID = process.env.EBAY_CLIENT_ID || '';
const CLIENT_SECRET = process.env.EBAY_CLIENT_SECRET || '';
const RUNAME = process.env.EBAY_RUNAME || '';
const OAUTH_SCOPES =
  'https://api.ebay.com/oauth/api_scope/sell.finances ' +
  'https://api.ebay.com/oauth/api_scope/sell.fulfillment';
const OAUTH_PATH = path.join(DATA_DIR, 'ebay-oauth.json');

const readOauth = () => {
  try {
    return JSON.parse(fs.readFileSync(OAUTH_PATH, 'utf8')) || {};
  } catch {
    return {};
  }
};
const writeOauth = (data) => {
  fs.writeFileSync(OAUTH_PATH, JSON.stringify(data, null, 2), { mode: 0o600 });
};
const isSandbox = () => ENV === 'sandbox';
const authEndpoint = () =>
  isSandbox() ? 'https://auth.sandbox.ebay.com/oauth2/authorize' : 'https://auth.ebay.com/oauth2/authorize';
const tokenEndpoint = () =>
  isSandbox()
    ? 'https://api.sandbox.ebay.com/identity/v1/oauth2/token'
    : 'https://api.ebay.com/identity/v1/oauth2/token';
const financesBase = () =>
  isSandbox() ? 'https://apiz.sandbox.ebay.com/sell/finances/v1' : 'https://apiz.ebay.com/sell/finances/v1';
const fulfillmentBase = () =>
  isSandbox()
    ? 'https://api.sandbox.ebay.com/sell/fulfillment/v1'
    : 'https://api.ebay.com/sell/fulfillment/v1';

const getAccessToken = async () => {
  const data = readOauth();
  if (data.access_token && data.expires_at && Date.now() < data.expires_at - 60000) {
    return data.access_token;
  }
  if (!data.refresh_token) {
    throw new Error('eBay Finances is not connected. Open /api/ebay/oauth/start first.');
  }
  const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: data.refresh_token,
  }).toString();
  const resp = await axios.post(tokenEndpoint(), body, {
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  const next = {
    ...data,
    access_token: resp.data.access_token,
    expires_at: Date.now() + (Number(resp.data.expires_in) || 7200) * 1000,
    refresh_token: resp.data.refresh_token || data.refresh_token,
  };
  writeOauth(next);
  return next.access_token;
};

app.get('/api/ebay/oauth/status', (req, res) => {
  const data = readOauth();
  res.json({
    configured: Boolean(CLIENT_ID && CLIENT_SECRET && RUNAME),
    connected: Boolean(data.refresh_token),
    expiresAt: data.expires_at || null,
  });
});

app.get('/api/ebay/oauth/start', (req, res) => {
  if (!CLIENT_ID || !RUNAME) {
    return res.status(400).json({
      error: 'Set EBAY_CLIENT_ID, EBAY_CLIENT_SECRET and EBAY_RUNAME in /opt/inventory/.env',
    });
  }
  const url =
    `${authEndpoint()}?client_id=${encodeURIComponent(CLIENT_ID)}` +
    `&response_type=code&redirect_uri=${encodeURIComponent(RUNAME)}` +
    `&scope=${encodeURIComponent(OAUTH_SCOPES)}`;
  res.json({ url });
});

app.get('/api/ebay/oauth/callback', async (req, res) => {
  try {
    const code = String(req.query.code || '');
    if (!code) return res.status(400).send('Missing code');
    const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: RUNAME,
    }).toString();
    const resp = await axios.post(tokenEndpoint(), body, {
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    writeOauth({
      refresh_token: resp.data.refresh_token,
      access_token: resp.data.access_token,
      expires_at: Date.now() + (Number(resp.data.expires_in) || 7200) * 1000,
    });
    res.send('<h1>eBay connected</h1><p>You can close this tab.</p>');
  } catch (error) {
    const detail = error.response?.data || error.message;
    res.status(500).send(`<h1>eBay connection failed</h1><pre>${escapeXml(JSON.stringify(detail))}</pre>`);
  }
});


// ---- eBay catalog lookup (Browse API, app token) ----
// Mirrors what eBay's own listing flow does: a barcode or keywords resolve to
// catalog/listing data with titles and images. No user consent needed.
const appTokenCache = { token: null, expiresAt: 0 };

const getAppToken = async () => {
  if (appTokenCache.token && Date.now() < appTokenCache.expiresAt - 60000) {
    return appTokenCache.token;
  }
  if (!CLIENT_ID || !CLIENT_SECRET) {
    throw new Error('eBay app credentials are not configured');
  }
  const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    scope: 'https://api.ebay.com/oauth/api_scope',
  }).toString();
  const resp = await axios.post(tokenEndpoint(), body, {
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  appTokenCache.token = resp.data.access_token;
  appTokenCache.expiresAt = Date.now() + (Number(resp.data.expires_in) || 7200) * 1000;
  return appTokenCache.token;
};

const browseBase = () =>
  isSandbox()
    ? 'https://api.sandbox.ebay.com/buy/browse/v1'
    : 'https://api.ebay.com/buy/browse/v1';

app.get('/api/ebay/catalog', async (req, res) => {
  try {
    const gtin = String(req.query.gtin || '').trim();
    const q = String(req.query.q || '').trim();
    if (!gtin && !q) return res.status(400).json({ error: 'gtin or q required' });

    const token = await getAppToken();
    const params = gtin
      ? { gtin, limit: 5 }
      : { q, limit: 5 };
    const resp = await axios.get(`${browseBase()}/item_summary/search`, {
      params,
      headers: { Authorization: `Bearer ${token}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' },
    });

    const items = resp.data?.itemSummaries || [];
    res.json({
      match: items.length > 0,
      results: items.map((item) => ({
        itemId: item.itemId,
        name: item.title,
        imageUrl: item.image?.imageUrl || null,
        category: item.categories?.[0]?.categoryName || null,
        price: item.price?.value ? Number(item.price.value) : null,
        currency: item.price?.currency || null,
      })),
    });
  } catch (error) {
    const detail = error.response?.data || error.message;
    res.status(error.response?.status || 500).json({ error: detail });
  }
});

app.get('/api/ebay/fulfillment/orders', async (req, res) => {
  try {
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    if (!from || !to) return res.status(400).json({ error: 'from and to required' });
    const token = await getAccessToken();
    const resp = await axios.get(`${fulfillmentBase()}/order`, {
      params: {
        filter: `creationdate:[${from}..${to}]`,
        limit: Number(req.query.limit) || 200,
        offset: Number(req.query.offset) || 0,
      },
      headers: { Authorization: `Bearer ${token}` },
    });
    res.json(resp.data);
  } catch (error) {
    const detail = error.response?.data || error.message;
    res.status(error.response?.status || 500).json({ error: detail });
  }
});

app.get('/api/ebay/finances/transaction', async (req, res) => {
  try {
    const orderId = String(req.query.orderId || '');
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    let filter = '';
    if (orderId) filter = `orderId:{${orderId}}`;
    else if (from && to) filter = `transactionDate:[${from}..${to}]`;
    if (!filter) return res.status(400).json({ error: 'orderId or from/to required' });
    const token = await getAccessToken();
    const resp = await axios.get(`${financesBase()}/transaction`, {
      params: { filter, limit: Number(req.query.limit) || 100, offset: Number(req.query.offset) || 0 },
      headers: { Authorization: `Bearer ${token}` },
    });
    res.json(resp.data);
  } catch (error) {
    const detail = error.response?.data || error.message;
    res.status(error.response?.status || 500).json({ error: detail });
  }
});

app.post('/api/ebay/verify-list', runListingCall('VerifyAddFixedPriceItem'));
app.post('/api/ebay/list', runListingCall('AddFixedPriceItem'));

app.listen(PORT, HOST, () => {
  console.log(`eBay proxy running on http://${HOST}:${PORT}`);
});
