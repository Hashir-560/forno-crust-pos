# Forno & Crust POS — Windows Desktop Edition

A complete, offline-first **Pizza & Restaurant Point of Sale (POS)** desktop application built with **React, TypeScript, Electron, Vite, Tailwind CSS, SQLite, and PDFKit**.

No cloud database, no paid subscriptions, and no external AI APIs are required.

---

## Key Features

- **Independent Computer Environments:** Each Windows installation stores its own SQLite database (`%APPDATA%\forno-crust-pos\data\fornopos.sqlite` by default, or `POS_DATA_DIR`), credentials, products, deals, orders, reports, printer settings, and backups. Computers never automatically sync with each other.
- **Local Authentication & Account Management:** First-launch administrator setup, secure `scrypt` password hashing, remember-me local session token, session lock/unlock, change email (invalidating old email), change password, and account ownership transfer — all without erasing restaurant records.
- **Vertically Stacked Home Workspace:** Fast ordering workspace with global search across products & deals, stacked main categories (`Pizza`, `Zinger Burgers`, `Rolls`, `Normal Items`, `Deals & Combos`), and quick access to Active Order, WhatsApp Orders, and Orders & Reports.
- **Normal Products & Deals Management:** Add, edit (prepopulated), archive/restore products and multi-item deals with live cost, estimated profit, margin %, native image picker, and Cashier Mode toggle to hide internal cost/profit. No stock tracking.
- **Slide-In Order Drawer:** Separate **Place Order** (saves as pending/awaiting print) and **Print Order** (submits to real Windows printer driver) actions. Failed prints never delete orders or mark sales as completed.
- **Manual WhatsApp Orders:** Dedicated manual entry form (no WhatsApp API) sharing the exact same SQLite database and printer service.
- **Real Windows Printer Integration:** Discovers installed Windows printers via Electron + PowerShell `Get-Printer`, formats crisp `58mm` / `80mm` thermal receipts (never showing cost or profit), supports Windows Driver silent printing, optional Network ESC/POS TCP/IP printing, Test Print, Retry, Reprint (without creating duplicate sales), and full print attempt history with honest spooler confirmation notices.
- **Consolidated Orders & Reports + Offline PDF Export:** Filter by Today, Yesterday, This Week, This Month, Custom Date Range, Order Type, Print Status, and Search. Preview and export full Sales & Profit PDF reports generated locally using PDFKit.
- **Local Backup & Restore:** Rolling 10-minute automatic backups, manual snapshot creation, backup file export, validated restore (with automatic pre-restore safety backup), and SQLite integrity health diagnostics.
- **Monochrome Dark & Light Themes:** Smooth transitions, rounded buttons (8–10px), subtle hover states, Inter + Spline Sans Mono bundled locally for full offline typography, and `prefers-reduced-motion` support.

---

## Development & Production Commands

```bash
# 1. Install dependencies
npm install

# 2. Launch in development mode (Vite + Electron desktop app)
npm run dev

# 3. Type-check frontend and Electron main process
npm run typecheck

# 4. Build production renderer & Electron bundles
npm run build

# 5. Package Windows NSIS installer (.exe) into /release
npm run dist
```

---

## Project Structure

```text
├── electron/
│   ├── main.ts                    # Window lifecycle, single-instance lock, IPC handlers
│   ├── preload.ts                 # Secure contextBridge (window.posAPI)
│   ├── shared/types.ts            # Shared TypeScript interfaces
│   ├── db/database.ts             # SQLite (node:sqlite) WAL connection, migrations, sample menu
│   └── services/
│       ├── authService.ts         # Local scrypt auth, sessions, email/password/ownership transfer
│       ├── productService.ts      # Product CRUD & archive
│       ├── dealService.ts         # Deal CRUD, included items & archive
│       ├── orderService.ts        # Transactional order creation & historical snapshots
│       ├── printerService.ts      # Windows printer discovery, silent HTML print, ESC/POS, retry/reprint
│       ├── reportService.ts       # Sales & profit aggregations (completed orders only)
│       ├── pdfService.ts          # Offline PDFKit report generator
│       ├── backupService.ts       # SQLite checkpoint, backup, validated restore & health check
│       └── settingsService.ts     # Business profile, theme & local image picker
├── src/
│   ├── App.tsx                    # Shell, routing, theme sync, order drawer orchestration
│   ├── index.css                  # Monochrome design tokens, transitions & reduced-motion rules
│   ├── lib/
│   │   ├── posApi.ts              # Typed Electron IPC wrapper
│   │   └── format.ts              # Currency, date/time & status helpers
│   └── components/
│       ├── AuthScreen.tsx         # First-launch setup, login & session lock
│       ├── Sidebar.tsx            # Fixed navigation + truthful printer status
│       ├── HomeView.tsx           # Stacked category ordering hub + global search
│       ├── ProductsView.tsx       # Product catalogue & management table/modal
│       ├── DealsView.tsx          # Deals catalogue & combo management modal
│       ├── OrderDrawer.tsx        # Right-side billing drawer (Place vs Print)
│       ├── WhatsAppView.tsx       # Manual WhatsApp order entry
│       ├── ReportsView.tsx        # Orders, filters, print history & PDF preview/export
│       ├── SettingsView.tsx       # Printer, Business, Account, Appearance & Backup
│       └── ToastHost.tsx          # Non-blocking operational notifications
├── public/images/                 # Bundled local food & category images
└── scripts/dev.mjs                # Starts Vite, waits ready, launches Electron
```

---

## Web / Vercel Deployment Note

The primary production target is the **Electron Windows desktop application**. A browser deployment (such as Vercel) cannot freely access arbitrary local SQLite files or silently print to installed Windows USB thermal printers without a separately installed local printing companion. When opened in a standard web browser outside Electron, the app clearly informs the user to run the Electron desktop edition.
