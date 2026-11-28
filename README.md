# RKM Smart Library

A responsive digital library application with a Node.js/Express API and SQLite
database, including Google sign-in, book/rack photos, and optional AI reading
recommendations.

## Requirements

- Node.js 22.5 or newer
- npm

## First-time setup (PowerShell)

From the project directory:

```powershell
npm install

$env:RKM_ADMIN_ID = "library-admin"
$env:RKM_ADMIN_NAME = "Library Administrator"
$env:RKM_ADMIN_EMAIL = "admin@example.com"
# Optional password for local ID/password sign-in:
$env:RKM_ADMIN_PASSWORD = Read-Host "Choose an admin password (12+ characters)"
npm run create-admin

$env:RKM_SESSION_SECRET = [guid]::NewGuid().ToString() + [guid]::NewGuid().ToString()
npm start
```

Open [http://localhost:8080](http://localhost:8080). Keep the same
`RKM_SESSION_SECRET` in the terminal for subsequent server starts. Database
records are stored in `data/library.sqlite` by default; set `RKM_DB_PATH` to
use a different location.

## Google sign-in

Create a Google OAuth client for a web application. Add the callback URL below
to its authorized redirect URIs, and configure the app's authorized origin:

```text
http://localhost:8080/auth/google/callback
http://localhost:8080
```

Set the client values before starting the server:

```powershell
$env:GOOGLE_CLIENT_ID = "your-client-id"
$env:GOOGLE_CLIENT_SECRET = "your-client-secret"
# Optional when the app is hosted somewhere other than localhost:
$env:GOOGLE_CALLBACK_URL = "https://your-domain.example/auth/google/callback"
npm start
```

New Google accounts become student accounts and receive a library ID. Existing
accounts with the same verified email are linked to Google; this allows the
bootstrapped administrator and librarian accounts to sign in with their
provisioned Google addresses. Administrators can add librarians from the
**Librarians** page. No email invitation or notification is sent by this app.

## Catalogue import

The repeatable Excel importer reads book sheets and the workbook's rack mapping
sheet. Preview the changes first, then omit `--dry-run` to import:

```powershell
npm run import-books -- "C:\path\to\Final_updated.xlsx" --dry-run
npm run import-books -- "C:\path\to\Final_updated.xlsx"
```

Existing barcodes are skipped on subsequent imports. Rows without a barcode or
title are skipped; rows without an author are imported as "Unknown author".
When the workbook has no shelf value, the importer records the shelf as
`UNSPECIFIED` rather than guessing. Books without a cover use a locally
generated, subject-themed illustration; Google Books covers can be looked up
when configured, or staff can upload a cover from the book catalogue. Rack
photos can be uploaded from **Racks & shelves**. Uploads are limited to 5 MB
and JPG, PNG, or WebP.

## Deploy on Render

The repository includes a Render Blueprint in `render.yaml`. In Render, choose
**New → Blueprint**, connect the GitHub repository
`vaikundaperumala2027-csc/RKM-Smart-Librarary-Managemt-System`, and apply the
Blueprint. It creates a Node web service and mounts a persistent disk at
`/var/data` for the SQLite database and uploaded images. A paid web-service
plan is required for the persistent disk; keep this SQLite-backed service at
one instance.

After the first deploy:

1. Copy the service's public `https://…onrender.com` URL.
2. In the Render service's **Environment**, set `GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` to
   `https://<your-service>.onrender.com/auth/google/callback`. Add that URL as
   an authorized redirect URI in Google Cloud, and add
   `https://<your-service>.onrender.com` as an authorized origin.
3. If using the AI assistant, add `GEMINI_API_KEY` in Render's Environment.
   Never put API keys in the repository or browser code.
4. To create the first administrator, set `RKM_ADMIN_ID`, `RKM_ADMIN_NAME`,
   and `RKM_ADMIN_EMAIL` in Render's Environment. In the service's Shell, run
   `npm run create-admin` once. The admin email must be the Google account
   used to sign in. Set `RKM_ADMIN_PASSWORD` only if password sign-in is
   needed; it must be at least 12 characters.

`RKM_SESSION_SECRET`, `RKM_DB_PATH`, and `RKM_UPLOAD_DIR` are configured by the
Blueprint. The workbook and local SQLite database are intentionally excluded
from GitHub, so a new deployment starts with an empty catalogue. To import the
workbook, first securely transfer it to the service's persistent disk, then
run `npm run import-books -- /var/data/Final_updated.xlsx` in the service Shell.
Run this import once; do not upload the database, workbook, API keys, or cover
images to a public GitHub repository.

The catalogue also offers Management, Government Grand Commission, Diploma in
Mechanical Engineering, Diploma in Automobile Engineering, Diploma in Computer
Engineering, Moral, Ethics, and Magazine sections. These sections are matched
from each book's title, department, category, and source; they can overlap.
The workbook does not identify diploma level separately, so the diploma
sections group books by subject. A section with no matching catalogue records
shows a count of zero.

The catalogue supports live search across titles, authors, ISBNs, and subject
metadata, plus availability filtering, title/author/stock sorting, and
progressive pagination. Choose 24, 48, or 96 books per batch, then select
**Load more books** to reveal the rest of a large section without fetching the
entire collection at once.

## RKM Library AI chatbot

AI recommendations are optional. Set a Gemini API key on the server; do not
put API keys in the browser or commit them:

```powershell
$env:GEMINI_API_KEY = "your-gemini-api-key"
# Optional; defaults to gemini-3.5-flash-lite:
$env:GEMINI_MODEL = "gemini-3.5-flash-lite"
npm start
```

The floating RKM Library AI chat sends the current message, up to eight recent
chat messages, and available book metadata to Gemini. It does not send account
details or credentials. Replies may include recommendations only for available
catalogue books, with their shelf locations.

Google Books covers are optional too. Set `GOOGLE_BOOKS_API_KEY` on the server
to enable title/author or ISBN lookups; without it, subject-themed cover art
and staff-uploaded covers are still available.

## First-use workflow

1. Sign in as the bootstrapped administrator using Google (or the optional
   password).
2. Add librarians from **Librarians**. They sign in with the provisioned
   Google email address.
3. Create racks, then shelves under each rack.
4. Add books and select their shelf. Each created copy receives a unique
   barcode in the form `RKM-000001-001`. Upload a book cover or rack photo as
   needed.
5. Students can create accounts with Google. Librarians can also register
   students with a library ID and temporary password.
6. Issue a copy using the student's library ID and copy barcode. Loans have a
   14-day due date; use **Record return** to check a copy back in.
7. Students can browse the catalogue, view book and rack photos, open the
   floating **RKM Library AI** chat for optional book suggestions, and see
   their loan history.

## Development and security

Run the API test suite with `npm test`; use `npm run dev` for automatic server
restarts. Passwords are stored as bcrypt hashes; session cookies are HTTP-only
and same-site, and sign-in, cover lookup, and recommendation requests are
rate-limited.

Do not use the development server as a public production deployment without
HTTPS, backups, operational monitoring, and a reviewed deployment setup.
Reservations, fines, barcode/RFID hardware, reports, and production deployment
are not connected yet.
