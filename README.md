# kiran book center config

# V0.1.18
- "I've paid" needs the UTR: 12 digits for UPI (orders and quotes), 12 to 22 letters and numbers for bank transfers; spaces are ignored, and a missing or wrong UTR is refused with a clear message
- Order and request numbers start from 1 (KBC-000001, REQ-000001) once database/13_numbers_from_one.sql is run

# V0.1.17
- Waits for a sleeping database to wake up (Azure SQL auto-pause) for up to about a minute instead of failing the first request
- Reads are tried again after a dropped connection; writes are never sent twice

# V0.1.16
- New GET /suggest for the search bar: up to 8 products, best match first
- Delivery is free when every product in the order has free shipping, otherwise the area's charge is added once. "Free above an amount" is no longer used
- Products, bag, checkout and quotes return FreeShipping, and the MRP and discount of quoted lines
- Needs database script 12_shipping_and_quote_discount.sql

# V0.1.15
- Order details return EtaDays: the usual delivery days of the order's zone

# V0.1.14
- Order details return PaidOnlineNote: how an online order was paid (UPI, card, net banking)

# V0.1.13
- Online payments with Razorpay for orders and accepted quotes: POST /api/payments/razorpay/start, /verify and /check, and /webhook for messages from Razorpay
- A payment counts only after its signature is checked and Razorpay confirms it; the same payment is recorded once, however often it is reported
- Unpaid online orders are cancelled after the holding time and their stock returned; a payment that arrives after that, or twice, is refunded automatically
- New .env lines: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, RAZORPAY_HOLD_MINUTES (see .env.example)
- Starting the API while it is already running now says so instead of "running"

# V0.1.12
- New: POST /api/orders/:orderNo/payment-sent (optional reference): the customer says they've paid a UPI order. Kept in the order history and audit log; the shop still confirms the payment
- Order details return PaymentSentOn and PaymentSentRef

# V0.1.11
- Security update of an indirect package (cross-spawn)

# V0.1.10
- Order details: a product the shop has deleted since keeps its line on the order but has no link to open

# V0.1.9
- New: GET /api/account/activity (signed in) returns a stamp that changes whenever one of the customer's orders or requests changes, for live updates

# V0.1.8
- Quote payment options follow admin Settings → Payments: UPI needs Pay later via UPI on and a UPI ID; Pay at the shop needs Cash on delivery / pay at shop on (pickup only); bank transfer needs the bank details
- Request detail returns QuoteGstTotal and QuotePricesExclGst; request list returns QuoteValidUntil
- Needs database script 10_quote_gst.sql

# V0.1.7
- New: POST /api/requests/:requestNo/payment-method (UPI, BANK or SHOP) and POST /api/requests/:requestNo/payment-sent (optional reference), both recorded in the request history and audit log
- A request's payment options (PayOptions) are worked out on the server: UPI and bank only when filled in under Settings, pay at the shop only for pickup
- GET /api/orders now also lists the customer's paid quotes (Kind REQUEST), dated by when they were paid
- Needs database script 09_request_payment_choice.sql

# V0.1.6
- /home now returns the owner's shelves with their products and a matching "See all" shop link; empty shelves are left out
- Works before the database script 08_home_shelves.sql is run (returns the two rows the home page always had)

# V0.1.5
- New GET /content-version: the content version numbers (catalogue, home, settings) that open website pages check every 30 seconds
- Works before the database script 07_content_version.sql is run (returns nothing to compare, so no refresh)

# V0.1.4
- Home page now also returns the owner's hero picks, each with the chosen photo (hidden products are skipped)
- Home page keeps working before the hero database script (06_home_hero.sql) is run

# V0.1.3
- kiran book center config (customer API) created
- Catalogue: categories, product search and filters, product page, home page

# V0.1.2
- Customer accounts: sign up, sign in, profile, password change, saved addresses
- Bag and wishlist saved on the customer's account
- Checkout: prices and stock always taken from the database, delivery charge by zone, cash on delivery or pay later via UPI, free store pickup

# V0.1.1
- First order creates the customer's account automatically
- Orders: order history, order details, cancel before packing, GST invoice
- Public order tracking by order number and mobile number
- Book requests and school/college enquiries with book-list uploads (JPG, PNG, PDF), accept quote, cancel

# V0.1.0
- Security: hashed passwords, sign-in lockout, uploaded files checked by their real content
- Code structure: index, handler, service, DA and sql files for every module
