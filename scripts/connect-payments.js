// Validate the deployed site and live catalog. Only --register creates a webhook.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getPricingConfig } = require('../src/monetization');

async function connect({ register = false, request = fetch } = {}) {
  const env = process.env;
  const pricing = getPricingConfig();
  if (!pricing.liveLemonSqueezy) {
    throw new Error('Missing HTTPS SITE_ORIGIN, live Lemon Squeezy key, store ID, variant ID or webhook secret.');
  }
  const site = new URL(env.SITE_ORIGIN).origin;
  const endpoint = site + '/api/webhooks/lemonsqueezy';
  const store = env.LEMONSQUEEZY_STORE_ID;
  const variant = env.LEMONSQUEEZY_VARIANT_ID;
  const events = ['order_created', 'order_refunded'];

  async function getJson(url, options = {}) {
    const resp = await request(url, { redirect: 'error', signal: AbortSignal.timeout(12000), ...options });
    if (!resp.ok) throw new Error('HTTP ' + resp.status + ' when checking ' + new URL(url).pathname);
    return resp.json();
  }
  function api(resource, payload) {
    return getJson('https://api.lemonsqueezy.com/v1/' + resource, {
      method: payload ? 'POST' : 'GET',
      headers: { Accept: 'application/vnd.api+json', 'Content-Type': 'application/vnd.api+json',
        Authorization: 'Bearer ' + env.LEMONSQUEEZY_API_KEY },
      body: payload ? JSON.stringify(payload) : undefined
    });
  }
  const health = await getJson(site + '/api/health');
  if (health.service !== 'CitePulse AEO' || health.checkout !== 'configured') {
    throw new Error('Public CitePulse checkout is not configured.');
  }
  const body = JSON.stringify({meta: {event_name: 'connection_check'}, data: {}});
  const signature = crypto.createHmac('sha256', env.LEMONSQUEEZY_WEBHOOK_SECRET).update(body).digest('hex');
  const probe = await getJson(endpoint, {
    method: 'POST', body, headers: { 'Content-Type': 'application/json', 'X-Signature': signature }
  });
  if (probe.ignored !== true) throw new Error('Webhook verification probe failed.');
  const shop = (await api('stores/' + store)).data.attributes;
  const sku = (await api('variants/' + variant)).data.attributes;
  if (shop.currency !== 'USD' || sku.test_mode !== false || sku.is_subscription !== false ||
      sku.price !== pricing.priceUsdCents || sku.pay_what_you_want || !/^\d+$/.test(sku.product_id)) {
    throw new Error('Use a live, fixed-price USD single payment variant matching UNLOCK_PRICE_USD.');
  }
  const product = (await api('products/' + sku.product_id)).data.attributes;
  if (String(product.store_id) !== store || product.status !== 'published' || product.test_mode !== false) {
    throw new Error('Product is not published in this live store.');
  }
  const hooks = await api('webhooks?filter[store_id]=' + store + '&page[size]=100');
  if (hooks.links?.next) throw new Error('Review additional webhook pages before registering.');
  let hook = hooks.data.find(h => h.attributes.url === endpoint && !h.attributes.test_mode);
  if (!hook && register) {
    hook = (await api('webhooks', { data: {
      type: 'webhooks',
      attributes: { url: endpoint, events, secret: env.LEMONSQUEEZY_WEBHOOK_SECRET, test_mode: false },
      relationships: { store: { data: { type: 'stores', id: store } } }
    }})).data;
  }
  if (!hook) throw new Error('No live webhook found. Run again with --register to create it.');
  const config = hook.attributes;
  if (String(config.store_id) !== store || config.test_mode !== false || config.url !== endpoint ||
      !events.every(e => config.events.includes(e))) {
    throw new Error('Check the existing live webhook store, URL and event selection.');
  }
  return 'Site, signing probe, catalog and webhook settings checked. No order or payout was created.';
}

if (require.main === module) {
  const config = path.resolve(__dirname, '../.env');
  if (fs.existsSync(config)) process.loadEnvFile(config);
  connect({register: process.argv.includes('--register')}).then(console.log).catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
module.exports = { connect };
