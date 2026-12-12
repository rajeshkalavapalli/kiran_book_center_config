# kiran book center config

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
