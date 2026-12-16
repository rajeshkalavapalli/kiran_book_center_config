// Talks to Razorpay (online payments). The keys live only in this API's .env; the website gets the public Key ID.
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET   test keys (rzp_test_...) or live keys (rzp_live_...)
//   RAZORPAY_WEBHOOK_SECRET                the secret typed when adding the webhook in the Razorpay dashboard
const crypto = require('crypto');

const { fail } = require('./access');

const API = (process.env.RAZORPAY_API_URL || 'https://api.razorpay.com/v1').replace(/\/+$/, '');
const TIMEOUT_MS = 15000;
const NOT_REACHABLE = "The payment service can't be reached right now. Please try again in a moment.";

const env = (key) => String(process.env[key] || '').trim();
const keyId = () => env('RAZORPAY_KEY_ID');
const isReady = () => Boolean(keyId() && env('RAZORPAY_KEY_SECRET'));

// Calls Razorpay. The customer sees a general message; the real reason goes to the server log.
const call = async (method, path, body) => {
    let res;
    try {
        res = await fetch(`${API}${path}`, {
            method,
            headers: { Authorization: `Basic ${Buffer.from(`${keyId()}:${env('RAZORPAY_KEY_SECRET')}`).toString('base64')}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    } catch (err) {
        console.error(`Razorpay ${method} ${path.split('?')[0]} not reachable:`, err.message);
        throw fail(502, NOT_REACHABLE);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
        console.error(`Razorpay ${method} ${path.split('?')[0]} failed (${res.status}):`, data?.error?.description || 'no details');
        throw fail(502, NOT_REACHABLE);
    }
    return data;
};

// Same text signed with our secret? Compared in constant time.
const signatureMatches = (text, signature, secret) => {
    if (!secret || !signature) return false;
    const expected = Buffer.from(crypto.createHmac('sha256', secret).update(text).digest('hex'));
    const given = Buffer.from(String(signature));
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
};

module.exports = {
    keyId,
    isReady,
    createOrder: (order) => call('POST', '/orders', order),
    getOrder: (id) => call('GET', `/orders/${encodeURIComponent(id)}`),
    findOrders: async (receipt) => (await call('GET', `/orders?count=100&receipt=${encodeURIComponent(receipt)}`)).items || [],
    getOrderPayments: async (id) => (await call('GET', `/orders/${encodeURIComponent(id)}/payments`)).items || [],
    getPayment: (id) => call('GET', `/payments/${encodeURIComponent(id)}`),
    capture: (p) => call('POST', `/payments/${encodeURIComponent(p.id)}/capture`, { amount: p.amount, currency: p.currency }),
    refund: (paymentId, note) => call('POST', `/payments/${encodeURIComponent(paymentId)}/refund`, { notes: { reason: note } }),
    checkoutSignatureOk: ({ orderId, paymentId, signature }) => signatureMatches(`${orderId}|${paymentId}`, signature, env('RAZORPAY_KEY_SECRET')),
    webhookSignatureOk: (rawBody, signature) => signatureMatches(rawBody, signature, env('RAZORPAY_WEBHOOK_SECRET')),
};
