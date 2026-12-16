// Routes for online payments (Razorpay). Routes only: the work is in paymentHandler.js.
const express = require('express');

const { requireCustomer } = require('../../utils/auth');
const paymentHandler = require('./paymentHandler');

const router = express.Router();

// Razorpay itself calls this one (no sign-in: the signature proves who sent it).
router.post('/payments/razorpay/webhook', paymentHandler.handleWebhook);

router.post('/payments/razorpay/start', requireCustomer, paymentHandler.startPayment);
router.post('/payments/razorpay/verify', requireCustomer, paymentHandler.verifyPayment);
router.post('/payments/razorpay/check', requireCustomer, paymentHandler.checkPayment);

module.exports = router;
