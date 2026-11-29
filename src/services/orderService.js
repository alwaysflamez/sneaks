const { randomBytes } = require('crypto');
const { getDb, syncBackups } = require('../db/database');
const productService = require('./productService');

const DISPATCH_WHATSAPP = process.env.WHATSAPP_SUPPORT_PHONE || '233501019565';
const FREE_DELIVERY_THRESHOLD = 800.00;

function generateOrderRef() {
    return `#SNK-${randomBytes(16).toString('hex').toUpperCase()}`;
}

function parseOrderRow(row) {
    if (!row) return null;
    return {
        orderRef: row.orderRef,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        customer: typeof row.customer === 'string' ? JSON.parse(row.customer) : (row.customer || {}),
        payment: typeof row.payment === 'string' ? JSON.parse(row.payment) : (row.payment || {}),
        delivery: typeof row.delivery === 'string' ? JSON.parse(row.delivery) : (row.delivery || {}),
        items: typeof row.items === 'string' ? JSON.parse(row.items) : (row.items || []),
        subtotal: Number(row.subtotal),
        totalAmount: Number(row.totalAmount),
        whatsappDispatchUrl: row.whatsappDispatchUrl
    };
}

const orderService = {
    getAll({ status, search, limit = 50, page = 1 } = {}) {
        const db = getDb();
        const conditions = [];
        const params = [];

        if (status) {
            conditions.push('LOWER(status) = LOWER(?)');
            params.push(status);
        }

        if (search && search.trim() !== '') {
            const q = `%${search.trim().toLowerCase()}%`;
            conditions.push('(LOWER(orderRef) LIKE ? OR LOWER(customer) LIKE ?)');
            params.push(q, q);
        }

        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
        const countRow = db.prepare(`SELECT COUNT(*) as total FROM orders ${whereClause}`).get(...params);
        const total = countRow ? countRow.total : 0;

        const offset = (Number(page) - 1) * Number(limit);
        const sql = `SELECT * FROM orders ${whereClause} ORDER BY createdAt DESC LIMIT ? OFFSET ?`;
        const rows = db.prepare(sql).all(...params, Number(limit), offset);

        return {
            total,
            page: Number(page),
            limit: Number(limit),
            orders: rows.map(parseOrderRow)
        };
    },

    getByRef(orderRef) {
        if (!orderRef) return null;
        const cleanRef = orderRef.trim().toUpperCase();
        const db = getDb();
        const row = db.prepare('SELECT * FROM orders WHERE UPPER(orderRef) = ?').get(cleanRef);
        return parseOrderRow(row);
    },

    getPublicTracking(orderRef) {
        if (typeof orderRef !== 'string' || !/^#SNK-[A-F0-9]{32}$/i.test(orderRef.trim())) {
            return null;
        }
        const order = this.getByRef(orderRef);
        if (!order) return null;
        return {
            orderRef: order.orderRef,
            status: order.status,
            createdAt: order.createdAt,
            updatedAt: order.updatedAt,
            delivery: order.delivery,
            totalAmount: order.totalAmount,
            payment: {
                status: order.payment.status
            }
        };
    },

    create(payload) {
        const { customer, items, paymentMethod } = payload;

        // Validation
        if (!customer || !customer.name || !customer.phone || !customer.address) {
            throw new Error('Customer full name, phone number, and delivery address are required.');
        }

        if (!Array.isArray(items) || items.length === 0) {
            throw new Error('Order must include at least one sneaker item.');
        }

        // Default strictly to cash on delivery (cod)
        const paymentLabel = 'Cash on Delivery (Pay rider upon arrival)';

        const db = getDb();
        let orderData;
        db.exec('BEGIN IMMEDIATE');
        try {
            const products = new Map();
            const sanitizedItems = items.map(item => {
                let product = products.get(Number(item.id));
                if (!product) {
                    product = productService.getById(item.id);
                    if (!product) {
                        throw new Error(`Sneaker ${item.id || ''} no longer exists.`);
                    }
                    products.set(product.id, product);
                }

                const qty = parseInt(item.quantity, 10);
                if (!Number.isInteger(qty) || qty < 1 || qty > 10) {
                    throw new Error('Item quantity must be a whole number from 1 to 10.');
                }

                return {
                    id: product.id,
                    name: product.name,
                    size: item.size || 'EU 42',
                    color: typeof item.color === 'string' && item.color.trim() ? item.color.trim().slice(0, 50) : 'As shown',
                    price: product.price,
                    quantity: qty,
                    total: product.price * qty
                };
            });

            const requestedStock = new Map();
            sanitizedItems.forEach(item => {
                const key = `${item.id}:${item.size}`;
                const request = requestedStock.get(key) || { id: item.id, size: item.size, quantity: 0 };
                request.quantity += item.quantity;
                requestedStock.set(key, request);
            });

            requestedStock.forEach(({ id, size, quantity }) => {
                const product = products.get(id);
                const available = Number(product.inventory[size] || 0);
                if (available < quantity) {
                    throw new Error(`Only ${available} units are available for size ${size}.`);
                }
                product.inventory[size] = available - quantity;
            });

            const subtotal = sanitizedItems.reduce((sum, item) => sum + item.total, 0);
            const qualifiesFreeExpress = subtotal >= FREE_DELIVERY_THRESHOLD;
            const deliveryFee = 0.00;
            const totalAmount = subtotal + deliveryFee;
            const orderRef = generateOrderRef();

            let waMsg = `*NEW SNEAKER ORDER ${orderRef}*\n\n` +
                `👤 *Name:* ${customer.name}\n` +
                `📞 *Phone:* ${customer.phone}\n` +
                `📍 *Dropoff Address:* ${customer.address} (${customer.region || 'Accra'})\n` +
                `💳 *Payment Method:* ${paymentLabel}\n\n` +
                `*Items Ordered:*\n`;

            sanitizedItems.forEach((item, index) => {
                waMsg += `${index + 1}. ${item.name} x${item.quantity} [${item.size}, ${item.color}] - GH₵ ${item.total.toFixed(2)}\n`;
            });

            waMsg += `\n💰 *Total Due on Delivery:* GH₵ ${totalAmount.toFixed(2)}\n\n` +
                `Please confirm my order and dispatch timeline. I will pay in cash upon doorstep delivery. Thank you!`;

            const whatsappUrl = `https://wa.me/${DISPATCH_WHATSAPP}?text=${encodeURIComponent(waMsg)}`;
            const now = new Date().toISOString();
            orderData = {
                orderRef,
                status: 'pending_dispatch',
                createdAt: now,
                updatedAt: now,
                customer: {
                    name: customer.name.trim(),
                    phone: customer.phone.trim(),
                    email: customer.email ? customer.email.trim() : null,
                    address: customer.address.trim(),
                    region: customer.region || 'Accra'
                },
                payment: {
                    method: 'cod',
                    label: paymentLabel,
                    status: 'payable_on_delivery'
                },
                delivery: {
                    tier: qualifiesFreeExpress ? 'Free Express Dispatch' : 'Standard Delivery',
                    fee: deliveryFee
                },
                items: sanitizedItems,
                subtotal: parseFloat(subtotal.toFixed(2)),
                totalAmount: parseFloat(totalAmount.toFixed(2)),
                whatsappDispatchUrl: whatsappUrl
            };

            const insertOrder = db.prepare(`
                INSERT INTO orders (orderRef, status, createdAt, updatedAt, customer, payment, delivery, items, subtotal, totalAmount, whatsappDispatchUrl)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            insertOrder.run(
                orderData.orderRef,
                orderData.status,
                orderData.createdAt,
                orderData.updatedAt,
                JSON.stringify(orderData.customer),
                JSON.stringify(orderData.payment),
                JSON.stringify(orderData.delivery),
                JSON.stringify(orderData.items),
                orderData.subtotal,
                orderData.totalAmount,
                orderData.whatsappDispatchUrl
            );

            const updateProduct = db.prepare('UPDATE products SET inventory = ?, updatedAt = ? WHERE id = ?');
            products.forEach(product => {
                updateProduct.run(JSON.stringify(product.inventory), now, product.id);
            });
            db.exec('COMMIT');
        } catch (err) {
            db.exec('ROLLBACK');
            throw err;
        }

        syncBackups();
        return orderData;
    },

    updateStatus(orderRef, newStatus) {
        const allowedStatuses = [
            'pending_payment',
            'payment_verified',
            'pending_dispatch',
            'dispatched',
            'delivered',
            'cancelled'
        ];

        if (!allowedStatuses.includes(newStatus)) {
            throw new Error(`Invalid status "${newStatus}". Allowed: ${allowedStatuses.join(', ')}.`);
        }

        const existing = this.getByRef(orderRef);
        if (!existing) return null;

        const previousStatus = existing.status;
        const now = new Date().toISOString();
        const updatedPayment = { ...existing.payment };
        if (newStatus === 'payment_verified') {
            updatedPayment.status = 'verified';
        }

        const db = getDb();
        db.prepare('UPDATE orders SET status = ?, payment = ?, updatedAt = ? WHERE UPPER(orderRef) = ?')
            .run(newStatus, JSON.stringify(updatedPayment), now, orderRef.trim().toUpperCase());

        // If order was cancelled and wasn't already cancelled, restock sneaker inventory
        if (newStatus === 'cancelled' && previousStatus !== 'cancelled') {
            try {
                (existing.items || []).forEach(item => {
                    if (item.id) {
                        productService.incrementStock(item.id, item.size, item.quantity);
                    }
                });
            } catch (restockErr) {
                console.error('Inventory restock warning:', restockErr);
            }
        }

        syncBackups();
        return this.getByRef(orderRef);
    },

};

module.exports = orderService;
