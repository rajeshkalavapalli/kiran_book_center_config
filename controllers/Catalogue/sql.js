// SQL for the public catalogue.
// Query text only: each entry returns the SQL string, and catalogueDA.js runs it (sql.NAME()).

// Shared pieces used by several product queries below.
// Only active products in active categories are visible on the shop website.
const PRODUCT_COLUMNS = `
                p.ProductId,
                p.ProductType,
                p.CategoryId,
                p.Title,
                p.Slug,
                p.Author,
                p.Publisher,
                p.Isbn,
                p.Edition,
                p.PublishYear,
                p.Language,
                p.ClassLevel,
                p.Board,
                p.Subject,
                p.Mrp,
                p.PricingMode,
                p.DiscountPercent,
                p.NetPrice,
                p.SellingPrice,
                p.GstPercent,
                p.StockQty,
                p.FreeShipping,
                p.IsFeatured,
                p.CreatedOn,
                (SELECT TOP 1 StorageKey FROM dbo.ProductImages i WHERE i.ProductId = p.ProductId ORDER BY i.IsPrimary DESC, i.SortOrder) AS ImageKey`;

const PRODUCT_FROM = `
            FROM dbo.Products p
            JOIN dbo.Categories c ON c.CategoryId = p.CategoryId
            LEFT JOIN dbo.Categories pc ON pc.CategoryId = c.ParentCategoryId`;

const VISIBLE = `p.IsActive = 1 AND c.IsActive = 1 AND (pc.CategoryId IS NULL OR pc.IsActive = 1)`;

module.exports = {
    GET_CATEGORIES: () => {
        return `
            SELECT
                c.CategoryId,
                c.ParentCategoryId,
                c.Name,
                c.Slug,
                c.Description,
                c.SortOrder,
                (SELECT COUNT(*)
                 FROM dbo.Products p
                 JOIN dbo.Categories pcat ON pcat.CategoryId = p.CategoryId
                 WHERE p.IsActive = 1
                   AND (p.CategoryId = c.CategoryId OR pcat.ParentCategoryId = c.CategoryId)) AS ProductCount
            FROM dbo.Categories c
            LEFT JOIN dbo.Categories parent ON parent.CategoryId = c.ParentCategoryId
            WHERE c.IsActive = 1
              AND (parent.CategoryId IS NULL OR parent.IsActive = 1)
            ORDER BY c.SortOrder, c.Name
        `;
    },

    // All filters optional (NULL = any). @Types is a comma list like ',BOOK,KIT,'.
    // `orderBy` is one of the fixed sort expressions in catalogueService (never user text).
    GET_PRODUCTS: (orderBy) => {
        return `
            WITH F AS (
                SELECT ${PRODUCT_COLUMNS}
                ${PRODUCT_FROM}
                WHERE ${VISIBLE}
                  AND (@CategoryId IS NULL OR p.CategoryId = @CategoryId OR c.ParentCategoryId = @CategoryId)
                  AND (@Q IS NULL OR p.Title LIKE @Q OR p.Author LIKE @Q OR p.Publisher LIKE @Q OR p.Isbn LIKE @Q OR p.Subject LIKE @Q OR p.ClassLevel LIKE @Q)
                  AND (@Types IS NULL OR CHARINDEX(',' + p.ProductType + ',', @Types) > 0)
                  AND (@ClassLevel IS NULL OR p.ClassLevel = @ClassLevel)
                  AND (@Board IS NULL OR p.Board = @Board)
                  AND (@InStock = 0 OR p.StockQty > 0)
                  AND (@NetOnly = 0 OR p.PricingMode = 'NET')
                  AND (@MinPrice IS NULL OR p.SellingPrice >= @MinPrice)
                  AND (@MaxPrice IS NULL OR p.SellingPrice <= @MaxPrice)
            )
            SELECT
                *,
                COUNT(*) OVER () AS TotalCount
            FROM F
            ORDER BY ${orderBy}
            OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        `;
    },

    // The list under the search bar while the customer types. Best match first: titles that start with the letters,
    // then words in the title, the author, the publisher, the class or subject, and last anywhere in the title.
    // @Start = 'me%', @Word = '% me%' (a word further in), @Any = '%me%' or NULL when only a letter or two are typed.
    GET_SUGGESTIONS: () => {
        return `
            WITH M AS (
                SELECT ${PRODUCT_COLUMNS},
                    CASE
                        WHEN p.Title LIKE @Start THEN 1
                        WHEN p.Title LIKE @Word THEN 2
                        WHEN p.Author LIKE @Start OR p.Author LIKE @Word THEN 3
                        WHEN p.Publisher LIKE @Start OR p.Publisher LIKE @Word THEN 4
                        WHEN p.ClassLevel LIKE @Start OR p.Subject LIKE @Start OR p.Subject LIKE @Word OR p.Isbn LIKE @Start THEN 5
                        WHEN p.Title LIKE @Any THEN 6
                    END AS MatchRank
                ${PRODUCT_FROM}
                WHERE ${VISIBLE}
            )
            SELECT TOP (@Top)
                ProductId,
                ProductType,
                Title,
                Slug,
                Author,
                Publisher,
                Edition,
                ClassLevel,
                Mrp,
                PricingMode,
                DiscountPercent,
                SellingPrice,
                StockQty,
                ImageKey
            FROM M
            WHERE MatchRank IS NOT NULL
            ORDER BY MatchRank, CASE WHEN StockQty > 0 THEN 0 ELSE 1 END, Title
        `;
    },

    // Two result sets: class levels and boards on offer, then the price range.
    GET_FACETS: () => {
        return `
            SELECT DISTINCT
                p.ClassLevel AS Value,
                'class' AS Kind
            ${PRODUCT_FROM}
            WHERE ${VISIBLE}
              AND p.ClassLevel IS NOT NULL
            UNION ALL
            SELECT DISTINCT
                p.Board,
                'board'
            ${PRODUCT_FROM}
            WHERE ${VISIBLE}
              AND p.Board IS NOT NULL;

            SELECT
                ISNULL(FLOOR(MIN(p.SellingPrice)), 0) AS MinPrice,
                ISNULL(CEILING(MAX(p.SellingPrice)), 0) AS MaxPrice
            ${PRODUCT_FROM}
            WHERE ${VISIBLE};
        `;
    },

    GET_PRODUCT_BY_SLUG: () => {
        return `
            SELECT ${PRODUCT_COLUMNS},
                p.Description,
                p.WeightGrams
            ${PRODUCT_FROM}
            WHERE ${VISIBLE}
              AND p.Slug = @Slug
        `;
    },

    GET_PRODUCT_IMAGES: () => {
        return `
            SELECT
                StorageKey
            FROM dbo.ProductImages
            WHERE ProductId = @Id
            ORDER BY IsPrimary DESC, SortOrder
        `;
    },

    // Up to 4 items from the same category first, then its parent category.
    GET_RELATED_PRODUCTS: () => {
        return `
            SELECT TOP 4 ${PRODUCT_COLUMNS}
            ${PRODUCT_FROM}
            WHERE ${VISIBLE}
              AND p.ProductId <> @Id
              AND (p.CategoryId = @CategoryId OR c.ParentCategoryId = @ParentId OR c.CategoryId = @ParentId)
            ORDER BY
                CASE WHEN p.CategoryId = @CategoryId THEN 0 ELSE 1 END,
                CASE WHEN p.StockQty > 0 THEN 0 ELSE 1 END,
                p.IsFeatured DESC,
                p.CreatedOn DESC
        `;
    },

    // Three result sets: featured, competitive exams, new arrivals.
    GET_HOME_PAGE: () => {
        return `
            SELECT TOP 8 ${PRODUCT_COLUMNS}
            ${PRODUCT_FROM}
            WHERE ${VISIBLE}
              AND p.IsFeatured = 1
              AND p.StockQty > 0
            ORDER BY p.UpdatedOn DESC;

            SELECT TOP 10 ${PRODUCT_COLUMNS}
            ${PRODUCT_FROM}
            WHERE ${VISIBLE}
              AND (c.Slug = 'competitive-exams' OR pc.Slug = 'competitive-exams')
            ORDER BY
                CASE WHEN p.StockQty > 0 THEN 0 ELSE 1 END,
                p.IsFeatured DESC,
                p.CreatedOn DESC;

            SELECT TOP 10 ${PRODUCT_COLUMNS}
            ${PRODUCT_FROM}
            WHERE ${VISIBLE}
            ORDER BY p.CreatedOn DESC;
        `;
    },

    // The owner's hero picks (admin → Home page), visible products only, in slot order.
    // HeroImageKey is the chosen photo while it still belongs to the product; otherwise NULL (= main photo).
    GET_HOME_HERO: () => {
        return `
            SELECT ${PRODUCT_COLUMNS},
                h.SlotNumber,
                CASE
                    WHEN h.ImageKey IS NOT NULL
                     AND EXISTS (SELECT 1 FROM dbo.ProductImages x WHERE x.ProductId = p.ProductId AND x.StorageKey = h.ImageKey)
                    THEN h.ImageKey
                END AS HeroImageKey
            FROM dbo.HomeHeroSlots h
            JOIN dbo.Products p ON p.ProductId = h.ProductId
            JOIN dbo.Categories c ON c.CategoryId = p.CategoryId
            LEFT JOIN dbo.Categories pc ON pc.CategoryId = c.ParentCategoryId
            WHERE ${VISIBLE}
            ORDER BY h.SlotNumber
        `;
    },

    // The owner's shelves that are switched on (admin → Home page → Shelves), in order (database/08_home_shelves.sql).
    // CategorySlug / CategoryVisible are NULL when the shelf has no category.
    GET_HOME_SHELVES: () => {
        return `
            SELECT
                s.ShelfId,
                s.Kicker,
                s.Title,
                s.Source,
                s.CategoryId,
                c.Slug AS CategorySlug,
                CASE WHEN c.CategoryId IS NULL THEN NULL
                     WHEN c.IsActive = 1 AND (pc.CategoryId IS NULL OR pc.IsActive = 1) THEN 1 ELSE 0 END AS CategoryVisible,
                s.MaxPrice,
                s.SortBy,
                s.ItemCount,
                s.ShowOutOfStock
            FROM dbo.HomeShelves s
            LEFT JOIN dbo.Categories c ON c.CategoryId = s.CategoryId
            LEFT JOIN dbo.Categories pc ON pc.CategoryId = c.ParentCategoryId
            WHERE s.IsActive = 1
            ORDER BY s.SortOrder, s.Title
        `;
    },

    // The products of one shelf: visible products only, in-stock first.
    // `orderBy` is one of the fixed sort expressions in catalogueService; `withSales` adds last-30-days sales (bestsellers).
    GET_SHELF_PRODUCTS: (orderBy, withSales) => {
        return `
            SELECT TOP (@Top) ${PRODUCT_COLUMNS}
            ${PRODUCT_FROM}
            ${withSales ? `CROSS APPLY (
                SELECT SUM(oi.Qty) AS Sold
                FROM dbo.OrderItems oi
                JOIN dbo.Orders o ON o.OrderId = oi.OrderId
                WHERE oi.ProductId = p.ProductId
                  AND o.Status <> 'CANCELLED'
                  AND o.PlacedOn >= DATEADD(DAY, -30, SYSUTCDATETIME())
            ) s` : ''}
            WHERE ${VISIBLE}
              AND (@CategoryId IS NULL OR p.CategoryId = @CategoryId OR c.ParentCategoryId = @CategoryId)
              AND (@FeaturedOnly = 0 OR p.IsFeatured = 1)
              AND (@OfferOnly = 0 OR p.Mrp > p.SellingPrice)
              AND (@MaxPrice IS NULL OR p.SellingPrice <= @MaxPrice)
              AND (@InStockOnly = 0 OR p.StockQty > 0)
              ${withSales ? 'AND s.Sold > 0' : ''}
            ORDER BY
                CASE WHEN p.StockQty > 0 THEN 0 ELSE 1 END,
                ${orderBy}
        `;
    },

    // One number per area; it goes up each time the owner saves a change (database/07_content_version.sql).
    GET_CONTENT_VERSIONS: () => {
        return `
            SELECT
                Area,
                Version
            FROM dbo.ContentVersions
        `;
    },

    GET_SHIPPING_ZONES: () => {
        return `
            SELECT
                Code,
                Name,
                Charge,
                EtaDays
            FROM dbo.ShippingZones
            WHERE IsActive = 1
            ORDER BY CASE Code WHEN 'LOCAL' THEN 1 WHEN 'STATE' THEN 2 ELSE 3 END
        `;
    },
};
