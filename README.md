<p align="center">
  <img src="public/assets/branding/polo-mart-logo.webp" alt="POLO mart logo" width="160">
</p>

<h1 align="center">POLO mart</h1>

<p align="center">
  A bilingual clothing storefront and store-management dashboard built with Node.js, Express, and SQLite.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white" alt="Node.js 18 or newer">
  <img src="https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white" alt="Express 5">
  <img src="https://img.shields.io/badge/Database-SQLite-07405e?logo=sqlite&logoColor=white" alt="SQLite">
</p>

## Overview

POLO mart is a responsive online store for polos, T-shirts, trousers, and accessories. Customers can browse the catalogue, choose sizes, add products or combos to a bag, place orders, and track them by order code and phone number.

The storefront starts in English and includes a Bangla language switch. Store staff can manage products, inventory, orders, payments, delivery settings, and website content from the admin dashboard.

### Storefront features

- Product catalogue with categories, search, sorting, size selection, and product details
- Combo deals, shopping bag, checkout, delivery options, and mobile-payment or cash-on-delivery support
- Order tracking using the order code and phone number
- Outlet address, contact details, and social links
- Inventory shown publicly as **In Stock** or **Sold Out**; exact stock counts are available to admins only

## Quick start

### Requirements

- Node.js 18 or newer
- npm

### Install and run

```bash
npm ci
npm start
```

Open the storefront at [http://localhost:3000](http://localhost:3000). The admin dashboard is at [http://localhost:3000/admin](http://localhost:3000/admin).

For local development with a new database, the default admin login is `admin` / `admin`. Change it before allowing access from outside your computer.

### Optional configuration

Copy `.env.example` to `.env` and update the values as needed. For example:

```bash
cp .env.example .env
```

In Windows PowerShell, use:

```powershell
Copy-Item .env.example .env
```

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | HTTP port | `3000` |
| `HOST` | Network interface to bind | `127.0.0.1` |
| `NODE_ENV` | Runtime mode | `development` |
| `ADMIN_PASSWORD` | Initial admin password for a new database | `admin` for local development |
| `DB_PATH` | SQLite database location | `data/stylife.db` |
| `UPLOAD_DIR` | Product and site image storage | `data/uploads` |
| `HOTLINE_PHONE` | Store phone number | See `.env.example` |
| `WHATSAPP_PHONE` | Store WhatsApp number | See `.env.example` |
| `SUPPORT_EMAIL` | Store contact email | See `.env.example` |
| `MOBILE_PAYMENT_NUMBER` | Initial mobile-payment account number | See `.env.example` |
| `DELIVERY_FEE_COXS_BAZAR` | Initial city delivery fee | `70` |
| `DELIVERY_FEE_OUTSIDE_COXS_BAZAR` | Initial courier delivery fee | `150` |

These values seed a new database. Once saved in the admin dashboard, website settings are stored in SQLite.

## Admin dashboard

| Page | What you can do |
| --- | --- |
| `/admin` | Review and search orders, update fulfilment and payment status, export orders to Excel, and download a JSON data backup |
| `/admin/products` | Manage products, categories, photos, descriptions, prices, sizes, and per-size stock |
| `/admin/website` | Update branding, contact information, announcements, Bangla and English copy, SEO, theme, section visibility, delivery areas, and payment methods |

On the local/Render app, changing mobile-payment settings requires the current admin password. On Cloudflare, the configured Cloudflare Access identity authorizes admin changes. Mobile payments are verified manually using the customer's order code and transaction ID. Orders retain snapshots of their items, prices, delivery fee, and payment details.

Uploaded images can be JPG, PNG, or WebP up to 5 MB on the local/Render app. Cloudflare uploads are limited to 1.5 MB per image because they are stored in D1. Product and site images can also use HTTPS image URLs.

## Data and deployment

- The default SQLite database is `data/stylife.db`; uploaded images are stored in `data/uploads`.
- Both locations are ignored by Git. Back up the database and upload directory together.
- Existing databases are migrated in place. Back up your data before upgrading.
- For a public deployment, use HTTPS, set a unique `ADMIN_PASSWORD` of at least 12 characters on a fresh install, and configure persistent storage for the database and uploads.
- On an existing install, change the default admin password in the dashboard before exposing the service publicly. Setting `ADMIN_PASSWORD` does not replace an existing account's password.
- With `NODE_ENV=production`, the app uses secure session cookies and must be served over HTTPS.

### Deploy to Render

The repository includes a Render Blueprint in `render.yaml`. It configures the Node service, binds it to Render's public interface, and stores the SQLite database and uploads on a persistent disk.

1. In the [Render Dashboard](https://dashboard.render.com), create a **Blueprint** and connect this repository's `main` branch.
2. Set `ADMIN_PASSWORD` when prompted. Use a unique password with at least 12 characters.
3. Review Render's current service and disk billing, then confirm deployment. Persistent disks require a paid web service.
4. After the first deployment, open the generated `onrender.com` URL and sign in at `/admin` with username `admin` and the password you configured.
5. Update the store's contact, payment, product, and delivery information in the admin dashboard before sharing the site.

The Render service starts with a fresh SQLite database; the local `data/` directory is not pushed to GitHub or uploaded automatically. The application seeds its starter catalogue on first run. If you need to migrate an existing store, back up and transfer its database and uploads separately and securely.

### Deploy to Cloudflare Workers (free-tier option)

The Cloudflare deployment uses Workers for the application, D1 for the database and admin-uploaded images, and Cloudflare Access for admin authentication. It is a separate backend from the local/Render Express app. Admin sign-in uses the allowed Cloudflare Access identity instead of the local password form. Cloudflare image uploads are limited to 1.5 MB per JPG, PNG, or WebP image to stay within D1's row-size limit; local/Render uploads remain limited to 5 MB.

Cloudflare Access requires an active domain in your Cloudflare account. If moving DNS from another provider, copy and verify all existing DNS records—including MX, SPF, DKIM, and DMARC records—before changing nameservers. Do not proceed with a nameserver change until the existing mail and website records are accounted for.

1. Add your domain to Cloudflare and complete its DNS setup. Keep the storefront hostname available for the Worker.
2. Install dependencies with `npm ci`, then authenticate Wrangler with `npx wrangler login`.
3. Create the database:

   ```bash
   npx wrangler d1 create polo-mart
   ```

4. Copy the D1 database ID from Wrangler's output into `wrangler.jsonc` as `database_id`.
5. Add the required Worker secrets:

   ```bash
   npx wrangler secret put ACCESS_TEAM_DOMAIN
   npx wrangler secret put ACCESS_AUD
   npx wrangler secret put ADMIN_EMAIL
   ```

   Use your Cloudflare Access team domain (for example, `your-team.cloudflareaccess.com`), the Access application's audience tag, and the exact email allowed to administer the store.
6. Apply the schema and starter catalogue, then deploy:

   ```bash
   npm run cf:db:remote
   npm run cf:deploy
   ```

7. In Cloudflare Zero Trust, create a self-hosted Access application for the admin paths `/admin*` and `/api/admin/*`. Add an Allow policy for the same administrator email configured in `ADMIN_EMAIL`; leave the storefront and public `/api/*` routes public.
8. Attach your storefront hostname to the Worker and verify the public site, checkout, admin pages, and image uploads.

The Worker starts with a fresh D1 database and starter catalogue. It does not import the local SQLite database, customer/order records, or existing uploaded files. Workers Free has a 10 ms CPU limit per request and daily usage quotas; review Cloudflare's [current limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 quotas](https://developers.cloudflare.com/d1/platform/pricing/) before relying on the free tier for production.

## API overview

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/products` | List active products and size availability |
| `GET` | `/api/products/:slug` | Get a product and its size availability |
| `GET` | `/api/settings` | Get public store settings |
| `POST` | `/api/checkout` | Validate and place an order |
| `POST` | `/api/orders/track` | Look up an order using its code and phone number |

Admin inventory endpoints require an authenticated admin session. Public product responses expose availability, not exact inventory counts.

## Development

```bash
npm test
```

The integration suite uses a temporary SQLite database and covers catalogue, checkout, inventory, and admin settings behavior.

## Project structure

```text
public/    Storefront, admin UI, styles, and static assets
server/    Express app, SQLite access, validation, and admin APIs
cloudflare/ Cloudflare Worker entry point and D1 migrations
tests/     Integration tests
data/      Runtime database and uploaded files (not committed)
wrangler.jsonc Cloudflare deployment configuration
```

## Payment artwork

Payment artwork sources:

- [bKash](https://www.bkash.com/en)
- [Bangladesh Post Office presentation](https://appu-bureau.org/wp-content/uploads/2025/07/Presentation-for-Postal-Financial-Services-Working-Group-Bangladesh.pdf#page=27)
- [Dutch-Bangla Bank financial literacy leaflet](https://www.dutchbanglabank.com/financial_literacy/Financialliteracyday_2024_Leaflet.pdf)
