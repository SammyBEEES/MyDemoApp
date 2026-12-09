// Links used for checking prices and viewing an item on eBay.

export const ebayListingUrl = (itemId) =>
  itemId ? `https://www.ebay.com/itm/${encodeURIComponent(String(itemId))}` : null;

// Sold + completed listings for a title. eBay strips punctuation itself, so
// only collapse whitespace and cap the length.
export const ebayCompsUrl = (title) => {
  const keywords = String(title || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const query = encodeURIComponent(keywords);
  return `https://www.ebay.com/sch/i.html?_nkw=${query}&LH_Sold=1&LH_Complete=1&_ipg=60&_sop=13`;
};

// Active listings only (asking prices rather than actual sales).
export const ebayActiveSearchUrl = (title) => {
  const keywords = String(title || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(keywords)}&_ipg=60&_sop=15`;
};
