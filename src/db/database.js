const path = require('path');
const fs = require('fs');
const os = require('os');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const PRODUCTS_JSON = path.join(DATA_DIR, 'products.json');
const ORDERS_JSON = path.join(DATA_DIR, 'orders.json');

function isDirectoryWritable(dirPath) {
    try {
        if (!fs.existsSync(dirPath)) {
            fs.mkdirSync(dirPath, { recursive: true });
        }
        fs.accessSync(dirPath, fs.constants.W_OK);
        return true;
    } catch (e) {
        return false;
    }
}

const IS_EPHEMERAL_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const CAN_WRITE_DATA_DIR = !IS_EPHEMERAL_SERVERLESS && isDirectoryWritable(DATA_DIR);
const DB_PATH = process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : (CAN_WRITE_DATA_DIR
        ? path.join(DATA_DIR, 'sneaks.db')
        : path.join(os.tmpdir(), 'sneaks.db'));

// Ensure the target database directory exists
const dbParentDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbParentDir)) {
    fs.mkdirSync(dbParentDir, { recursive: true });
}

let dbInstance = null;

function initDatabase() {
    if (dbInstance) return dbInstance;

    try {
        dbInstance = new DatabaseSync(DB_PATH);

        // Enable WAL mode for better concurrency and performance
        dbInstance.exec(`
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
        `);

        // Create Products Table
        dbInstance.exec(`
            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                price REAL NOT NULL,
                originalPrice REAL,
                tag TEXT,
                category TEXT NOT NULL,
                image TEXT NOT NULL,
                fallbackImage TEXT,
                description TEXT,
                inventory TEXT NOT NULL,
                createdAt TEXT DEFAULT (datetime('now')),
                updatedAt TEXT DEFAULT (datetime('now'))
            );
        `);

        // Create Orders Table
        dbInstance.exec(`
            CREATE TABLE IF NOT EXISTS orders (
                orderRef TEXT PRIMARY KEY,
                status TEXT NOT NULL,
                createdAt TEXT NOT NULL,
                updatedAt TEXT,
                customer TEXT NOT NULL,
                payment TEXT NOT NULL,
                delivery TEXT NOT NULL,
                items TEXT NOT NULL,
                subtotal REAL NOT NULL,
                totalAmount REAL NOT NULL,
                whatsappDispatchUrl TEXT
            );
        `);

        // Seed products from products.json if empty or missing items
        seedProductsIfNecessary(dbInstance);

        // Seed orders from orders.json if table is empty
        seedOrdersIfNecessary(dbInstance);

        console.log(`[SQLite] Database initialized successfully at ${DB_PATH}`);
        return dbInstance;
    } catch (err) {
        console.error('[SQLite] Database initialization error:', err);
        throw err;
    }
}

function loadProductsSeedData() {
    if (fs.existsSync(PRODUCTS_JSON)) {
        const fileData = fs.readFileSync(PRODUCTS_JSON, 'utf8');
        return JSON.parse(fileData || '[]');
    }
    try {
        // Explicit require ensures serverless bundlers (e.g. Vercel NFT) include products.json
        return require('../data/products.json');
    } catch (e) {
        return [];
    }
}

function seedProductsIfNecessary(db) {
    try {
        const jsonProducts = loadProductsSeedData();
        if (!Array.isArray(jsonProducts) || jsonProducts.length === 0) return;

        const insertOrReplace = db.prepare(`
            INSERT INTO products (id, name, price, originalPrice, tag, category, image, fallbackImage, description, inventory, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                price = excluded.price,
                originalPrice = excluded.originalPrice,
                updatedAt = excluded.updatedAt
            WHERE products.price IS NOT excluded.price
                OR products.originalPrice IS NOT excluded.originalPrice
        `);

        const now = new Date().toISOString();
        let updatedCount = 0;
        for (const p of jsonProducts) {
            const invStr = typeof p.inventory === 'object' ? JSON.stringify(p.inventory) : (p.inventory || '{}');
            const result = insertOrReplace.run(
                p.id,
                p.name,
                Number(p.price) || 0,
                Number(p.originalPrice) || Number(p.price) || 0,
                p.tag || 'New Drop',
                p.category || 'Casual',
                p.image,
                p.fallbackImage || 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=600',
                p.description || '',
                invStr,
                p.createdAt || now,
                now
            );
            updatedCount += Number(result.changes);
        }
        if (updatedCount > 0) {
            console.log(`[SQLite] Seeded or synchronized ${updatedCount} sneaker prices.`);
        }
    } catch (err) {
        console.error('[SQLite] Error seeding products:', err);
    }
}

function seedOrdersIfNecessary(db) {
    try {
        if (!fs.existsSync(ORDERS_JSON)) return;
        const fileData = fs.readFileSync(ORDERS_JSON, 'utf8');
        const jsonOrders = JSON.parse(fileData || '[]');
        if (!Array.isArray(jsonOrders) || jsonOrders.length === 0) return;

        const countRow = db.prepare('SELECT COUNT(*) as count FROM orders').get();
        const existingCount = countRow ? countRow.count : 0;

        if (existingCount === 0) {
            const insert = db.prepare(`
                INSERT OR IGNORE INTO orders (orderRef, status, createdAt, updatedAt, customer, payment, delivery, items, subtotal, totalAmount, whatsappDispatchUrl)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);

            for (const o of jsonOrders) {
                insert.run(
                    o.orderRef,
                    o.status || 'pending_dispatch',
                    o.createdAt || new Date().toISOString(),
                    o.updatedAt || new Date().toISOString(),
                    JSON.stringify(o.customer || {}),
                    JSON.stringify(o.payment || {}),
                    JSON.stringify(o.delivery || {}),
                    JSON.stringify(o.items || []),
                    Number(o.subtotal) || 0,
                    Number(o.totalAmount) || 0,
                    o.whatsappDispatchUrl || ''
                );
            }
            console.log(`[SQLite] Seeded ${jsonOrders.length} orders into SQLite orders table.`);
        }
    } catch (err) {
        console.error('[SQLite] Error seeding orders:', err);
    }
}

function getDb() {
    if (!dbInstance) {
        return initDatabase();
    }
    return dbInstance;
}

// Backup sync utility to keep JSON files updated for offline or standalone fallback
function syncBackups() {
    if (!CAN_WRITE_DATA_DIR) return;
    try {
        const db = getDb();
        const productsRaw = db.prepare('SELECT * FROM products ORDER BY id ASC').all();
        const products = productsRaw.map(r => ({
            ...r,
            inventory: JSON.parse(r.inventory || '{}')
        }));
        fs.writeFileSync(PRODUCTS_JSON, JSON.stringify(products, null, 2), 'utf8');

    } catch (err) {
        console.error('[SQLite] Error syncing backups to JSON:', err);
    }
}

module.exports = {
    getDb,
    initDatabase,
    syncBackups,
    DB_PATH
};
