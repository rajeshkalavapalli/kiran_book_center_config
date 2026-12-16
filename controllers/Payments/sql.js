// SQL for online payments. Query text only: each entry returns the SQL string, and paymentDA.js runs it (sql.NAME()).
// An order (KBC-...) and an accepted quote (REQ-...) are read into the same shape: Kind, Id, No, CustomerId, Total, State...
const ORDER = `
    SELECT
        'ORDER' AS Kind,
        o.OrderId AS Id,
        o.OrderNo AS No,
        o.CustomerId,
        o.Status,
        o.PaymentMethod,
        o.PaymentStatus,
        o.GrandTotal AS Total,
        o.PlacedOn,
        CAST(1 AS BIT) AS Accepted`;
const REQUEST = `
    SELECT
        'REQUEST' AS Kind,
        r.RequestId AS Id,
        r.RequestNo AS No,
        r.CustomerId,
        r.Status,
        'RAZORPAY' AS PaymentMethod,
        r.PaymentStatus,
        r.QuoteTotal AS Total,
        r.CreatedOn AS PlacedOn,
        CAST(CASE WHEN r.AcceptedOn IS NULL THEN 0 ELSE 1 END AS BIT) AS Accepted`;

const ownerColumn = (kind) => (kind === 'ORDER' ? 'OrderId' : 'RequestId');

module.exports = {
    GET_PAYABLE: (kind) => {
        return kind === 'ORDER' ? `${ORDER} FROM dbo.Orders o WHERE o.OrderNo = @No` : `${REQUEST} FROM dbo.ProductRequests r WHERE r.RequestNo = @No`;
    },

    // Locks it for the rest of the transaction: the website and the webhook often report the same payment together.
    LOCK_PAYABLE: (kind) => {
        return kind === 'ORDER' ? `${ORDER} FROM dbo.Orders o WITH (UPDLOCK, ROWLOCK) WHERE o.OrderNo = @No` : `${REQUEST} FROM dbo.ProductRequests r WITH (UPDLOCK, ROWLOCK) WHERE r.RequestNo = @No`;
    },

    GET_PAYMENT_ROWS: (kind) => {
        return `
            SELECT
                Direction,
                Amount,
                Method,
                Reference
            FROM dbo.Payments
            WHERE ${ownerColumn(kind)} = @Id
        `;
    },

    INSERT_PAYMENT: (kind) => {
        return `
            INSERT INTO dbo.Payments (
                ${ownerColumn(kind)},
                Method,
                Direction,
                Amount,
                Reference,
                ReceivedOn,
                Note
            ) VALUES (
                @Id,
                'RAZORPAY',
                @Direction,
                @Amount,
                @Reference,
                SYSUTCDATETIME(),
                @Note
            )
        `;
    },

    MARK_PAID: (kind) => {
        return kind === 'ORDER'
            ? `UPDATE dbo.Orders SET PaymentStatus = 'PAID', UpdatedOn = SYSUTCDATETIME() WHERE OrderId = @Id`
            : `UPDATE dbo.ProductRequests SET Status = 'PAID', PaymentStatus = 'PAID', PaidOn = SYSUTCDATETIME(), UpdatedOn = SYSUTCDATETIME() WHERE RequestId = @Id`;
    },

    INSERT_HISTORY: (kind) => {
        return `
            INSERT INTO dbo.${kind === 'ORDER' ? 'OrderStatusHistory' : 'RequestStatusHistory'} (
                ${ownerColumn(kind)},
                Status,
                Note,
                ChangedByType,
                ChangedById
            ) VALUES (
                @Id,
                @Status,
                @Note,
                @By,
                @CustomerId
            )
        `;
    },

    // Online orders nobody paid for within the holding time. Their stock goes back on the shelf.
    GET_UNPAID_ONLINE_ORDERS: () => {
        return `
            SELECT TOP 50
                OrderNo
            FROM dbo.Orders
            WHERE PaymentMethod = 'RAZORPAY'
              AND PaymentStatus = 'PENDING'
              AND Status = 'PLACED'
              AND PlacedOn < DATEADD(MINUTE, -@Minutes, SYSUTCDATETIME())
            ORDER BY PlacedOn
        `;
    },
};
