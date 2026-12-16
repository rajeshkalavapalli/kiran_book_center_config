// HTTP side of online payments.
// Each handler: read what was sent → call ONE service function → send the result.
const paymentService = require('./paymentService');

exports.startPayment = async (req, res) => {
    try {
        const result = await paymentService.startPayment(req.customer, (req.body || {}).no);
        return res.status(200).json(result);
    } catch (err) {
        if (!err.status) console.log('error while starting the online payment', err);
        return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to start the payment.' });
    }
};

exports.verifyPayment = async (req, res) => {
    try {
        const { orderId, paymentId, signature } = req.body || {};
        const result = await paymentService.verifyPayment({ orderId, paymentId, signature });
        return res.status(200).json(result);
    } catch (err) {
        if (!err.status) console.log('error while checking the online payment', err);
        return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to check the payment.' });
    }
};

exports.checkPayment = async (req, res) => {
    try {
        const result = await paymentService.checkPayment(req.customer, (req.body || {}).no);
        return res.status(200).json(result);
    } catch (err) {
        if (!err.status) console.log('error while looking up the online payment', err);
        return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed to check the payment.' });
    }
};

// Anything but 200 makes Razorpay send the message again later.
exports.handleWebhook = async (req, res) => {
    try {
        await paymentService.handleWebhook(req.body, req.get('x-razorpay-signature'));
        return res.status(200).json({ ok: true });
    } catch (err) {
        console.log('error while handling a Razorpay webhook:', err.status ? err.message : err);
        return res.status(err.status || 500).json({ message: err.status ? err.message : 'Failed.' });
    }
};
