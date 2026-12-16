// Business rules for the public catalogue: filters, sorting, paging, caching and the shape the website expects.
// No SQL and no req/res here: the database goes through catalogueDA.js, the HTTP side is catalogueHandler.js.
// Each exported function: try → do the work → return the result; catch → log unexpected errors → throw to the handler.
const { fail, text } = require('../../utils/access');
const { publicSettings } = require('../../utils/shop');
const catalogueDA = require('./catalogueDA');
const { isOnlineOn } = require('../Payments/paymentService');

const TYPES = ['BOOK', 'STATIONERY', 'NOTEBOOK', 'KIT'];
// Fixed ORDER BY expressions; the query string only picks a key, so no user text reaches the SQL.
const SORTS = {
    relevance: 'IsFeatured DESC, CASE WHEN StockQty > 0 THEN 0 ELSE 1 END, CreatedOn DESC',
    newest: 'CreatedOn DESC',
    priceLow: 'SellingPrice ASC, Title',
    priceHigh: 'SellingPrice DESC, Title',
    discount: '(Mrp - SellingPrice) / NULLIF(Mrp, 0) DESC, Title',
};
const CATEGORY_CACHE_MS = 60000;
const SUGGESTIONS = 8;

/* ---------------- helpers ---------------- */

// Product rows as the website expects them: Images is a list of storage keys (main photo first).
const shape = ({ ImageKey, TotalCount, ...p }) => ({ ...p, Images: ImageKey ? [ImageKey] : [] });

const numberOrNull = (v) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// Categories change rarely: keep them for 60 seconds.
let categoryCache = { at: 0, rows: [] };
const loadCategories = async () => {
    if (Date.now() - categoryCache.at > CATEGORY_CACHE_MS) categoryCache = { at: Date.now(), rows: await catalogueDA.getCategories() };
    return categoryCache.rows;
};

/* ---------------- service functions (called by catalogueHandler.js) ---------------- */

// Public shop details (address, phones, payment switches...) and the delivery zones.
exports.getShopSettings = async () => {
    try {
        const [settings, zones] = await Promise.all([publicSettings(), catalogueDA.getShippingZones()]);
        // Online payment shows on the website only when it is switched on and its keys are set up.
        return { settings: { ...settings, 'payment.razorpayEnabled': String(isOnlineOn(settings)) }, zones };
    } catch (err) {
        if (!err.status) console.log('error in catalogueService.getShopSettings', err);
        throw err;
    }
};

exports.getCategories = async () => {
    try {
        const result = await loadCategories();
        return result;
    } catch (err) {
        if (!err.status) console.log('error in catalogueService.getCategories', err);
        throw err;
    }
};

// Shop listing with optional filters: category, q, type, class, board, stock=1, net=1, min, max, sort, page, pageSize.
exports.getProducts = async (filters) => {
    try {
        const q = filters || {};
        const cat = q.category ? (await loadCategories()).find((c) => c.Slug === String(q.category)) || null : null;
        if (q.category && !cat) return { items: [], total: 0, page: 1, pageSize: 0 };
        const types = [].concat(q.type || []).filter((t) => TYPES.includes(t));
        const term = text(q.q, 100);
        const page = Math.max(1, Math.trunc(Number(q.page) || 1));
        const pageSize = Math.min(60, Math.max(1, Math.trunc(Number(q.pageSize) || 48)));
        const rows = await catalogueDA.getProducts(SORTS[q.sort] || SORTS.relevance, {
            CategoryId: cat?.CategoryId || null,
            Q: term ? `%${term.replace(/[%_[]/g, '[$&]')}%` : null,
            Types: types.length ? `,${types.join(',')},` : null,
            ClassLevel: text(q.class, 40),
            Board: text(q.board, 40),
            InStock: q.stock === '1' ? 1 : 0,
            NetOnly: q.net === '1' ? 1 : 0,
            MinPrice: numberOrNull(q.min),
            MaxPrice: numberOrNull(q.max),
            Offset: (page - 1) * pageSize,
            PageSize: pageSize,
        });
        return { items: rows.map(shape), total: rows[0]?.TotalCount || 0, page, pageSize };
    } catch (err) {
        if (!err.status) console.log('error in catalogueService.getProducts', err);
        throw err;
    }
};

// Up to 8 products for what is typed so far in the search bar (from the first letter).
exports.getSuggestions = async (typed) => {
    try {
        const term = text(typed, 60);
        if (!term) return [];
        const t = term.replace(/[%_[]/g, '[$&]');
        const rows = await catalogueDA.getSuggestions({ start: `${t}%`, word: `% ${t}%`, any: term.length > 2 ? `%${t}%` : null, top: SUGGESTIONS });
        return rows.map(shape);
    } catch (err) {
        if (!err.status) console.log('error in catalogueService.getSuggestions', err);
        throw err;
    }
};

// Values for the shop filters, taken from the visible products.
exports.getFacets = async () => {
    try {
        const { values, range } = await catalogueDA.getFacets();
        const pick = (kind) => [...new Set(values.filter((v) => v.Kind === kind).map((v) => v.Value))].sort();
        return { classLevels: pick('class'), boards: pick('board'), minPrice: Number(range.MinPrice), maxPrice: Number(range.MaxPrice) };
    } catch (err) {
        if (!err.status) console.log('error in catalogueService.getFacets', err);
        throw err;
    }
};

// One product page: the product, all its photos, its category and up to 4 related items.
exports.getProductBySlug = async (slug) => {
    try {
        const p = await catalogueDA.getProductBySlug(String(slug || '').slice(0, 280));
        if (!p) throw fail(404, "We couldn't find that item.");
        const category = (await loadCategories()).find((c) => c.CategoryId === p.CategoryId) || null;
        const [images, related] = await Promise.all([
            catalogueDA.getProductImages(p.ProductId),
            catalogueDA.getRelatedProducts({ productId: p.ProductId, categoryId: p.CategoryId, parentId: category?.ParentCategoryId || p.CategoryId }),
        ]);
        return { product: { ...shape(p), Images: images.map((i) => i.StorageKey) }, category, related: related.map(shape) };
    } catch (err) {
        if (!err.status) console.log('error in catalogueService.getProductBySlug', err);
        throw err;
    }
};

// Home page: hero picks, the owner's shelves, the automatic rails (used to fill empty hero slots) and product counts per top category.
// The owner's hero picks, each with the photo to show (HeroImage). Until database/06_home_hero.sql has been run
// the table doesn't exist: the home page then just uses the automatic picks instead of failing.
const loadHomeHero = async () => {
    try {
        const rows = await catalogueDA.getHomeHero();
        return rows.map(({ SlotNumber, HeroImageKey, ...p }) => {
            const product = shape(p);
            return { ...product, SlotNumber, HeroImage: HeroImageKey || product.Images[0] || null };
        });
    } catch (err) {
        if (/Invalid object name 'dbo\.HomeHeroSlots'/i.test(String(err.message))) return [];
        throw err;
    }
};

// The owner's shelves (admin → Home page → Shelves), each with its products and a "See all" link to the matching
// shop page. Shelves with nothing to show are left out, so the website never shows an empty row.
// Until database/08_home_shelves.sql has been run, the two rows the home page always had are used instead.
const SHELF_SORTS = {
    featured: 'p.IsFeatured DESC, p.CreatedOn DESC',
    newest: 'p.CreatedOn DESC',
    priceLow: 'p.SellingPrice ASC, p.Title',
    discount: '(p.Mrp - p.SellingPrice) / NULLIF(p.Mrp, 0) DESC, p.Title',
    bestsellers: 's.Sold DESC, p.Title',
};
const FIXED_SORT = { BESTSELLERS: 'bestsellers', NEW: 'newest', OFFER: 'discount', FEATURED: 'newest' };
// Shop page sort for "See all" (the shop's own sort keys).
const SHOP_SORT = { featured: null, newest: 'newest', priceLow: 'priceLow', discount: 'discount' };

const shelfSeeAll = (s) => {
    const q = new URLSearchParams();
    if (s.Source === 'CATEGORY') q.set('category', s.CategorySlug);
    if (s.Source === 'PRICE') q.set('max', String(Number(s.MaxPrice)));
    const sort = s.Source === 'NEW' ? 'newest' : s.Source === 'OFFER' ? 'discount' : SHOP_SORT[s.SortBy] || null;
    if (sort) q.set('sort', sort);
    const qs = q.toString();
    return qs ? `/shop?${qs}` : '/shop';
};

const loadHomeShelves = async (legacy) => {
    let rows;
    try {
        rows = await catalogueDA.getHomeShelves();
    } catch (err) {
        if (!/Invalid object name 'dbo\.HomeShelves'/i.test(String(err.message))) throw err;
        return [
            { ShelfId: 'exams', Kicker: 'Exam season', Title: 'Top picks for competitive exams', SeeAll: '/shop?category=competitive-exams', Products: legacy.examDesk },
            { ShelfId: 'new', Kicker: 'Just arrived', Title: 'New in store', SeeAll: '/shop?sort=newest', Products: legacy.newArrivals },
        ].filter((s) => s.Products.length);
    }
    const shelves = await Promise.all(
        rows.map(async (s) => {
            if (s.Source === 'CATEGORY' && !s.CategoryVisible) return null; // no category, or it is hidden
            const products = await catalogueDA.getShelfProducts({
                orderBy: SHELF_SORTS[FIXED_SORT[s.Source] || s.SortBy || 'featured'],
                withSales: s.Source === 'BESTSELLERS',
                top: s.ItemCount,
                categoryId: s.Source === 'CATEGORY' ? s.CategoryId : null,
                featuredOnly: s.Source === 'FEATURED',
                offerOnly: s.Source === 'OFFER',
                maxPrice: s.Source === 'PRICE' ? s.MaxPrice : null,
                inStockOnly: !s.ShowOutOfStock,
            });
            if (!products.length) return null;
            return { ShelfId: s.ShelfId, Kicker: s.Kicker, Title: s.Title, SeeAll: shelfSeeAll(s), Products: products.map(shape) };
        })
    );
    return shelves.filter(Boolean);
};

exports.getHomePage = async () => {
    try {
        const [home, hero] = await Promise.all([catalogueDA.getHomePage(), loadHomeHero()]);
        const featured = home.featured.map(shape);
        const examDesk = home.examDesk.map(shape);
        const newArrivals = home.newArrivals.map(shape);
        const shelves = await loadHomeShelves({ examDesk, newArrivals });
        const cats = await loadCategories();
        const counts = Object.fromEntries(cats.filter((c) => !c.ParentCategoryId).map((c) => [c.Slug, c.ProductCount]));
        return { hero, shelves, featured, examDesk, newArrivals, counts };
    } catch (err) {
        if (!err.status) console.log('error in catalogueService.getHomePage', err);
        throw err;
    }
};

// { catalogue, home, settings }: open website pages compare these every 30 seconds and reload what changed.
// Until database/07_content_version.sql has been run there is nothing to compare: an empty object is returned.
exports.getContentVersion = async () => {
    try {
        const rows = await catalogueDA.getContentVersions();
        const result = Object.fromEntries(rows.map((r) => [r.Area, Number(r.Version)]));
        return result;
    } catch (err) {
        if (/Invalid object name 'dbo\.ContentVersions'/i.test(String(err.message))) return {};
        if (!err.status) console.log('error in catalogueService.getContentVersion', err);
        throw err;
    }
};
