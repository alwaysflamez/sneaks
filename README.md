# 👟 SnEAKs Vault Ghana — Backend API

Modern RESTful API and backend server for **SnEAKs Vault**, Ghana's exclusive sneaker drops and custom kicks store. Built with Node.js and Express.js, featuring real-time product discovery, catalog management, order processing, and Mobile Money (MoMo) integration.

---

## 🚀 Features

- **Product Catalog API**: Real-time SQLite product listing, category lookup, keyword search, price range filters, and multi-mode sorting (`price-low`, `price-high`, `name-az`, `featured`).
- **Inventory Stock Control**: Real-time size-level inventory decrementing upon order placement and restock upon cancellation.
- **Live Order Tracking**: Customer lookup via a high-entropy `#SNK-` reference code with a 4-step delivery progress stepper (`Order Placed` ➔ `Vault Confirmed` ➔ `Dispatched` ➔ `Delivered`).
- **Order Management API**: Submit Cash on Delivery orders with atomic stock reservation, compute server-authoritative totals and free express dispatch thresholds (GH₵ 800+), and generate cryptographically random `#SNK-` order references.
- **Dispatch & WhatsApp Receipts**: Pre-formatted WhatsApp order dispatch links (`wa.me/233501019565`) and official MoMo info endpoint (`0256514988`).
- **Persistent Data Store**: Native SQLite database (`src/data/sneaks.db`) with zero external binary dependencies via Node.js `node:sqlite`, with public catalog fallback synchronization (`src/data/products.json`).
- **Apple Design & Mobile Optimization**: iOS-inspired Bottom Sheet modal system, responsive 2-column mobile sneaker grid, swipeable horizontal category filter rail, safe-area inset adaptation, and a floating mobile bottom navigation bar.
- **Static Frontend Serving**: Serves the `index.html` storefront directly at `http://localhost:5000`.
- **CORS Restricted**: Configure allowed storefront origins with `CORS_ORIGINS`.

---

## 📁 Directory Structure

```text
Sneaks/
├── server.js                      # Express/Native server entry point & static host
├── package.json                   # Dependencies, scripts (start, dev, db:init)
├── .env                           # Environment variables (local, git-ignored)
├── .env.example                   # Environment configuration template
├── .gitignore                     # Git ignore rules (includes db-wal/shm)
├── README.md                      # Documentation & API reference
├── index.html                     # Responsive, Apple-grade frontend storefront
├── start-server.bat               # Windows batch server launcher
├── start-server.ps1               # Windows PowerShell server launcher
├── .agents/                       # Agent & UI/UX design intelligence skills
│   └── skills/
│       ├── anti-ai-slop-ui/       # Human craft & anti-slop guidelines
│       ├── apple-design-fluid/    # Apple fluid motion & micro-interactions
│       ├── apple-design-hig/      # Apple HIG patterns & Bottom Sheet design
│       ├── ui-ux-pro-max/         # UI/UX design intelligence database
│       └── unslop/                # Comprehensive redesign & redline passes
└── src/
    ├── data/
    │   ├── sneaks.db              # Local SQLite database (ignored by Git)
    │   ├── products.json          # Product catalog seed data
    │   └── orders.json            # Optional local order seed data (ignored by Git)
    ├── db/
    │   └── database.js            # Native SQLite layer (node:sqlite) & migrations
    ├── services/
    │   ├── productService.js      # Product query, search, and SQLite CRUD logic
    │   └── orderService.js        # Order validation, ref generator, & SQLite persistence
    ├── controllers/
    │   ├── productController.js   # Product request handlers
    │   ├── orderController.js     # Order request handlers
    │   └── paymentController.js   # MoMo payment verification handlers
    └── routes/
        ├── productRoutes.js       # Product endpoints
        ├── orderRoutes.js         # Order endpoints
        └── paymentRoutes.js       # Payment endpoints
```

---

## 🛠️ Quick Start

### 1. Prerequisite: Node.js
If you don't have Node.js installed, install it via:
* **Option A (Windows winget)**:
  ```powershell
  winget install OpenJS.NodeJS.LTS
  ```
* **Option B**: Download directly from [nodejs.org](https://nodejs.org).

### 2. Install Dependencies
Open your terminal in the `Sneaks` directory and run:
```bash
npm install
```

### 3. Configure Environment (Optional)
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```

### 4. Start the Server
* **Production mode**:
  ```bash
  npm start
  ```
* **Development mode (auto-reload)**:
  ```bash
  npm run dev
  ```
* **Initialize/Seed SQLite Database manually (optional - runs automatically on server start)**:
  ```bash
  npm run db:init
  ```

Server binds to **`127.0.0.1:5000`** by default. Configure `HOST` and `PORT` as described in [Production deployment](#production-deployment) before deploying.

### Production deployment

- Terminate public traffic at a managed HTTPS load balancer or reverse proxy. Do not expose the app directly over public HTTP.
- The default `HOST=127.0.0.1` is suitable when a reverse proxy on the same machine forwards traffic to the app. If your hosting platform requires an externally reachable process, set `HOST=0.0.0.0` and restrict access to the platform ingress/firewall.
- Set `CORS_ORIGINS` to a comma-separated list of exact storefront origins, including the scheme (for example, `https://shop.example.com`). Do not use `*`.
- Use private, persistent storage for the SQLite database and backups. Do not include production customer/order data in source control or public deployment artifacts.
- Treat order references as bearer secrets: share them only with the customer who placed the order. The public tracking API no longer accepts legacy short numeric references.

---

## 📡 API Reference

### 1. System Health
* **`GET /api/health`**
  * Returns backend status, supported payment methods, and API routes.

---

### 2. Products

* **`GET /api/products`**
  * Query parameters:
    * `category`: Filter by category (e.g. `Lifestyle`, `Streetwear`, `Low Tops`, `High Tops`, `Chunky`, `Performance`, `Court`, `Runners`, `Casual`).
    * `search`: Search sneaker name, category, or tag (e.g. `?search=jordan`).
    * `sort`: `price-low`, `price-high`, `name-az`, or `featured`.
    * `minPrice` / `maxPrice`: Numerical price boundaries.
* **`GET /api/products/categories`**
  * Returns list of all available categories.
* **`GET /api/products/:id`**
  * Returns product details for a specific sneaker ID.
* **Disabled Admin Mutation Routes (`404 Route not available.`):**
  * `POST /api/products`, `PUT /api/products/:id`, `PATCH /api/products/:id/inventory`, and `DELETE /api/products/:id` are currently disabled on public routes.

---

### 3. Orders

* **`POST /api/orders`**
  * Submit a new Cash on Delivery customer order. Server validates available stock atomically, recalculates prices from SQLite, and caps item quantity (`1–10`).
  * Request Body:
    ```json
    {
      "customer": {
        "name": "Kwame Mensah",
        "phone": "0244123456",
        "email": "kwame@example.com",
        "address": "House No. 14, East Legon",
        "region": "Accra - East Legon / Airport / Cantonments"
      },
      "paymentMethod": "cod",
      "items": [
        {
          "id": 7,
          "size": "EU 42",
          "color": "Bred",
          "quantity": 1
        }
      ]
    }
    ```
  * Response (`201 Created`):
    ```json
    {
      "success": true,
      "message": "Order placed successfully.",
      "data": {
        "orderRef": "#SNK-0123456789ABCDEF0123456789ABCDEF",
        "status": "pending_dispatch",
        "subtotal": 500.00,
        "totalAmount": 500.00,
        "whatsappDispatchUrl": "https://wa.me/233501019565?text=...",
        ...
      }
    }
    ```
* **`GET /api/orders/:ref`**
  * Retrieve privacy-redacted public tracking details by full 32-hex reference (e.g. `/api/orders/%23SNK-0123456789ABCDEF0123456789ABCDEF`). Returns `orderRef`, `status`, timestamps, `delivery`, `totalAmount`, and `payment.status`.
* **Disabled Admin Order Routes (`404 Route not available.`):**
  * `GET /api/orders` and `PATCH /api/orders/:ref/status` are disabled on public routes.

---

### 4. Payments

* **`GET /api/payments/momo/info`**
  * Official MoMo account line and instructions (storefront checkout currently defaults to Cash on Delivery).
* **`POST /api/payments/momo/verify`**
  * Disabled (`503 Service Unavailable` — payment is confirmed by the dispatch desk only).

---

## 🔒 Security & Best Practices

- Input sanitization on all client payloads.
- Cryptographically random order references and atomic inventory reservation during order creation.
- CORS allows only explicitly configured origins.
- Production deployment requires HTTPS termination, explicit host/firewall configuration, and private persistent data storage.

