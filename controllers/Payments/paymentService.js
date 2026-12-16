// Business rules for online payments (Razorpay), for shop orders (KBC-...) and accepted quotes (REQ-...).
//   1. startPayment    makes a Razorpay order for the exact amount; the website opens Razorpay's window with it
//   2. verifyPayment   the website reports the payment; handleWebhook: Razorpay reports the same one to the server
//   3. settlePayment   the only place that marks something paid. It asks Razorpay for the payment, never trusts the browser,
//                      and records each payment once, however many times it is reported
//   4. releaseUnpaidOrders   every few minutes: unpaid online orders are cancelled and their stock returned
const { fail, money } = require('../../utils/access');
const { allSettings, moveStock, audit } = require('../../utils/shop');
const razorpay = require('../../utils/razorpay');
const orderDA = require('../Orders/orderDA');
const paymentDA = require('./paymentDA');

const RELEASE_EVERY_MS = 5 * 60 * 1000;
const METHOD_LABEL = { upi: 'UPI', card: 'card', netbanking: 'net banking', wallet: 'wallet', emi: 'EMI', paylater: 'pay later' };

/* ---------------- helpers ---------------- */

const cleanNo = (no) => String(no || '').trim().toUpperCase();
const kindOf = (no) => (/^KBC-\d+$/.test(no) ? 'ORDER' : /^REQ-\d+$/.test(no) ? 'REQUEST' : null);
const paise = (rupees) => Math.round(Number(rupees) * 100);
const sameId = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const received = (rows) => money(rows.reduce((n, r) => n + (r.Direction === 'IN' ? 1 : -1) * Number(r.Amount), 0));

// Can money still be taken for it?
const isOpen = (p) => p.PaymentStatus === 'PENDING' && p.Accepted && (p.Kind === 'ORDER' ? p.Status !== 'CANCELLED' : p.Status === 'QUOTED');

// The customer's own order or quote.
const ownPayable = async (customer, no) => {
    const clean = cleanNo(no);
    const kind = kindOf(clean);
    const p = kind ? await paymentDA.getPayable(kind, clean) : null;
    if (!p || !sameId(p.CustomerId, customer.customerId)) throw fail(404, "We couldn't find that order on your account.");
    return p;
};

// Razorpay orders made earlier for this order or quote. The id in the notes must match too: numbers can repeat after test data is cleared.
const razorpayOrdersFor = async (p) => (await razorpay.findOrders(p.No)).filter((o) => sameId(o.notes?.id, p.Id));

// Settles any payment that went through but was never reported (browser closed, no webhook). Returns true when it is now paid.
const settleFound = async (p, rzOrders) => {
    for (const o of rzOrders.filter((x) => x.status !== 'created')) {
        const payments = await razorpay.getOrderPayments(o.id);
        for (const pay of payments.filter((x) => x.status === 'captured' || x.status === 'authorized')) await exports.settlePayment(pay.id);
    }
    return (await paymentDA.getPayable(p.Kind, p.No)).PaymentStatus === 'PAID';
};

// Sends back money that can't be used: the order was cancelled meanwhile, or it was already paid.
const refundUnusable = async (p, pay, amount) => {
    let refund = null;
    try {
        refund = await razorpay.refund(pay.id, `${p.No} was cancelled or already paid`);
    } catch {
        // logged in razorpay.js; the history tells the shop to refund by hand
    }
    await paymentDA.withTransaction(async (tx) => {
        if (refund) await paymentDA.insertPayment(tx, p.Kind, p.Id, { direction: 'REFUND', amount, reference: refund.id, note: 'Refunded automatically' });
        await paymentDA.insertHistory(tx, p.Kind, p.Id, {
            status: 'PAYMENT',
            note: refund ? `₹${amount} refunded automatically: it arrived after this was cancelled or already paid (${refund.id})` : `₹${amount} must be refunded in the Razorpay dashboard: it arrived after this was cancelled or already paid (${pay.id})`,
        });
    });
    await audit({ actorId: p.CustomerId, action: refund ? 'ONLINE_PAYMENT_REFUNDED' : 'ONLINE_REFUND_NEEDED', entityType: p.Kind === 'ORDER' ? 'Order' : 'Request', entityId: p.No, details: { paymentId: pay.id, amount } });
};

/* ---------------- service functions ---------------- */

// How long an unpaid online order keeps its stock.
exports.holdMinutes = () => Math.max(15, Number(process.env.RAZORPAY_HOLD_MINUTES) || 30);

// Online payment is offered when the owner has switched it on AND the keys are in this API's .env.
exports.isOnlineOn = (settings) => razorpay.isReady() && String(settings['payment.razorpayEnabled']).toLowerCase() === 'true';

// What the website needs to open Razorpay's payment window, or { paid: true } when it turns out to be paid already.
exports.startPayment = async (customer, no) => {
    try {
        const p = await ownPayable(customer, no);
        if (p.PaymentStatus === 'PAID') return { paid: true };
        if (!isOpen(p)) throw fail(409, p.Status === 'CANCELLED' ? 'This was cancelled, so it can no longer be paid.' : "This can't be paid right now.");
        if (p.PaymentMethod !== 'RAZORPAY') throw fail(409, "This order isn't paid online.");
        const s = await allSettings();
        if (!exports.isOnlineOn(s)) throw fail(409, 'Online payment is not available right now. Please contact the shop.');

        // Reuse the unpaid Razorpay order, so two open tabs can't pay twice.
        const earlier = await razorpayOrdersFor(p);
        if (await settleFound(p, earlier)) return { paid: true };
        const due = paise(p.Total);
        const order = earlier.find((o) => o.status !== 'paid' && Number(o.amount) === due) || (await razorpay.createOrder({ amount: due, currency: 'INR', receipt: p.No, notes: { id: p.Id, no: p.No } }));
        return {
            paid: false,
            keyId: razorpay.keyId(),
            orderId: order.id,
            amount: order.amount,
            currency: order.currency,
            name: s['shop.name'] || '',
            description: p.Kind === 'ORDER' ? `Order ${p.No}` : `Quote ${p.No}`,
            prefill: { name: customer.name || '', contact: customer.mobile ? `+91${customer.mobile}` : '', email: customer.email || '' },
        };
    } catch (err) {
        if (!err.status) console.log('error in paymentService.startPayment', err);
        throw err;
    }
};

// The website says the payment is done. The signature proves the message came from Razorpay.
exports.verifyPayment = async ({ orderId, paymentId, signature }) => {
    try {
        if (!razorpay.checkoutSignatureOk({ orderId, paymentId, signature })) throw fail(400, "This payment couldn't be verified. If money left your account, please contact the shop.");
        const result = await exports.settlePayment(paymentId);
        return result;
    } catch (err) {
        if (!err.status) console.log('error in paymentService.verifyPayment', err);
        throw err;
    }
};

// Asks Razorpay whether it has been paid (the customer closed the window, or came back later).
exports.checkPayment = async (customer, no) => {
    try {
        const p = await ownPayable(customer, no);
        if (p.PaymentStatus === 'PAID') return { paid: true };
        if (!razorpay.isReady() || p.PaymentMethod !== 'RAZORPAY') return { paid: false };
        return { paid: await settleFound(p, await razorpayOrdersFor(p)) };
    } catch (err) {
        if (!err.status) console.log('error in paymentService.checkPayment', err);
        throw err;
    }
};

// A message from Razorpay. rawBody is the exact text it signed.
exports.handleWebhook = async (rawBody, signature) => {
    if (!Buffer.isBuffer(rawBody) || !razorpay.webhookSignatureOk(rawBody, signature)) throw fail(400, 'Wrong signature.');
    const event = JSON.parse(rawBody.toString('utf8'));
    const payment = event?.payload?.payment?.entity;
    if (!['payment.captured', 'payment.authorized', 'order.paid'].includes(event.event) || !payment?.id || !payment.order_id) return;
    await exports.settlePayment(payment.id);
};

// Records one successful payment and marks the order or quote paid. Safe to call again for the same payment.
exports.settlePayment = async (paymentId) => {
    let pay = await razorpay.getPayment(paymentId);
    if (pay.status === 'authorized') {
        // The bank agreed but the money isn't taken yet. If Razorpay captured it meanwhile, the call fails and the new state is read.
        pay = await razorpay.capture(pay).catch(() => razorpay.getPayment(paymentId));
    }
    if (pay.status !== 'captured' && pay.status !== 'refunded') return { paid: false };
    const rzOrder = pay.order_id ? await razorpay.getOrder(pay.order_id) : null;
    const no = cleanNo(rzOrder?.notes?.no);
    const kind = kindOf(no);
    if (!kind || pay.currency !== 'INR') return { paid: false }; // not one of ours (e.g. a payment link)
    const amount = money(Number(pay.amount) / 100);

    const done = await paymentDA.withTransaction(async (tx) => {
        const p = await paymentDA.lockPayable(tx, kind, no);
        if (!p || !sameId(p.Id, rzOrder.notes.id)) return null;
        const rows = await paymentDA.getPaymentRows(tx, kind, p.Id);
        if (rows.some((r) => r.Method === 'RAZORPAY' && r.Reference === pay.id)) return { p, paid: p.PaymentStatus === 'PAID', repeat: true };
        if (pay.status === 'refunded') return { p, paid: p.PaymentStatus === 'PAID', repeat: true };

        const how = METHOD_LABEL[pay.method] || 'online';
        await paymentDA.insertPayment(tx, kind, p.Id, { direction: 'IN', amount, reference: pay.id, note: `Paid online by ${how}` });
        const usable = isOpen(p);
        const total = money(received(rows) + amount);
        const full = usable && total + 0.005 >= Number(p.Total);
        const rest = money(Number(p.Total) - total);
        await paymentDA.insertHistory(tx, kind, p.Id, { status: 'PAYMENT', note: `Paid online by ${how}: ₹${amount} · ${pay.id}${usable && !full ? ` (part, ₹${rest} still due)` : ''}`, customerId: p.CustomerId });
        if (full) {
            await paymentDA.markPaid(tx, kind, p.Id);
            if (kind === 'REQUEST') await paymentDA.insertHistory(tx, kind, p.Id, { status: 'PAID' });
        }
        return { p, paid: full || p.PaymentStatus === 'PAID', usable };
    });
    if (!done) return { paid: false };
    if (!done.repeat) {
        await audit({ actorId: done.p.CustomerId, action: 'ONLINE_PAYMENT', entityType: kind === 'ORDER' ? 'Order' : 'Request', entityId: no, details: { paymentId: pay.id, amount } });
        if (!done.usable) await refundUnusable(done.p, pay, amount);
    }
    return { paid: done.paid, no };
};

// Cancels online orders that weren't paid in time and puts the stock back. Asks Razorpay first, so a paid order is never cancelled.
exports.releaseUnpaidOrders = async () => {
    if (!razorpay.isReady()) return;
    for (const no of await paymentDA.getUnpaidOnlineOrders(exports.holdMinutes())) {
        try {
            const p = await paymentDA.getPayable('ORDER', no);
            if (await settleFound(p, await razorpayOrdersFor(p))) continue;
            await paymentDA.withTransaction(async (tx) => {
                const o = await paymentDA.lockPayable(tx, 'ORDER', no);
                if (o.Status !== 'PLACED' || o.PaymentStatus !== 'PENDING') return;
                for (const i of await orderDA.getOrderItems(tx, o.Id)) await moveStock(tx, { productId: i.ProductId, change: i.Qty, reason: 'CANCEL', refId: o.Id, note: no });
                await orderDA.markOrderCancelled(tx, o.Id, 'Not paid in time');
                await paymentDA.insertHistory(tx, 'ORDER', o.Id, { status: 'CANCELLED', note: 'Cancelled automatically: the online payment was not completed in time.' });
            });
        } catch (err) {
            console.log(`could not release the unpaid order ${no}:`, err.message); // tried again next time
        }
    }
};

// Started once by app.js.
exports.startReleasing = () => {
    const run = () => exports.releaseUnpaidOrders().catch((err) => console.log('error while releasing unpaid orders', err.message));
    setInterval(run, RELEASE_EVERY_MS).unref();
};
