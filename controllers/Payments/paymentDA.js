// Data access for online payments: runs the queries in sql.js. kind is 'ORDER' or 'REQUEST'.
const { customQuery, inTransaction } = require('../../utils/dbFunctions');
const sql = require('./sql');

exports.withTransaction = inTransaction;

exports.getPayable = async (kind, no) => {
    const [row] = await customQuery(sql.GET_PAYABLE(kind), { No: no });
    return row || null;
};

exports.lockPayable = async (tx, kind, no) => {
    const [row] = await tx.run(sql.LOCK_PAYABLE(kind), { No: no });
    return row || null;
};

exports.getPaymentRows = async (tx, kind, id) => {
    return await tx.run(sql.GET_PAYMENT_ROWS(kind), { Id: id });
};

exports.insertPayment = async (tx, kind, id, { direction, amount, reference, note }) => {
    return await tx.run(sql.INSERT_PAYMENT(kind), { Id: id, Direction: direction, Amount: amount, Reference: reference, Note: note });
};

exports.markPaid = async (tx, kind, id) => {
    return await tx.run(sql.MARK_PAID(kind), { Id: id });
};

// customerId null = done by the system.
exports.insertHistory = async (tx, kind, id, { status, note = null, customerId = null }) => {
    return await tx.run(sql.INSERT_HISTORY(kind), { Id: id, Status: status, Note: note, By: customerId ? 'CUSTOMER' : 'SYSTEM', CustomerId: customerId });
};

exports.getUnpaidOnlineOrders = async (minutes) => {
    return (await customQuery(sql.GET_UNPAID_ONLINE_ORDERS(), { Minutes: minutes })).map((r) => r.OrderNo);
};
