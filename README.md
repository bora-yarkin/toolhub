# ToolHub

A local-first workspace for PDF and image work. The editor runs in the browser. The Python server serves the app and relays encrypted messages for the optional presentation remote.

## Run

From this directory:

```sh
python3 scripts/install_office.py
python3 server.py
```

Open [http://127.0.0.1:8765/](http://127.0.0.1:8765/). A recent browser is required. If the chosen port is already in use, pass --port followed by a free port. Office conversion and password protection need a secure browser context, such as localhost or HTTPS.

The first command installs the pinned ONLYOFFICE 9.3 WebAssembly browser build. The download is about 680 MiB. Python serves the unpacked files as static assets. The browser loads the required editor and conversion assets when a file is opened or converted. Standard PDF and image tools run independently of the Office runtime. For other static hosts, see the headers and allowed editor query parameters in `server.py`.

On localhost or HTTPS, ToolHub caches the app for offline use. Open each type of Office editor online once to cache its assets as well. The first Office session also caches common font families. You can install ToolHub from the browser’s app or Add to Dock menu where available. The offline cache contains application assets only. Reopen your local documents after reloading or relaunching ToolHub.

## Workspace

- Use **New** to start a Word document, Excel workbook, PowerPoint presentation, or blank PDF.
- Drop files anywhere in the editor or use **Add files**. Ctrl/Cmd-click toggles individual items. Shift-click selects a range.
- Drag file rows, page thumbnails, and merge rows. Alt plus either bracket moves the focused row with the keyboard. Right-click or use the hover menu for file or page actions.
- PDFs scroll continuously. The page list jumps to a page, and ToolHub renders pages and thumbnails as they come into view.
- **Edit** includes PDF text formatting, movable text boxes, dividers, page numbering, search, and redaction. **Open in Office** opens the original PDF in the native ONLYOFFICE PDF editor. Choose **Editing** in its top-right mode menu for text, shapes, page editing, and forms.
- Select an Office file for a read-only preview. Use **Open in Office** from its context menu to edit a document, spreadsheet, or presentation in ONLYOFFICE. **Save and close** returns the updated file to the workspace.
- **Pages** covers merge, source bookmarks, split, extract, rotate, duplicate, and delete.
- **Convert** accepts DOCX, XLSX, PPTX, ODT, ODS, ODP, DOC, XLS, PPT, RTF, CSV, HTML, Markdown, text, and browser-decodable images. PDF exports support TXT, HTML, Markdown, DOCX, XLSX, PPTX, PNG, JPEG, and WebP. Batch exports become ZIP files.
- **Review** supports text search, phrase or region redaction, and OCR. German, French, and Portuguese OCR models ship with the project. Use **Add language model** to open a local Tesseract traineddata file for English, Turkish, or another language.
- **Export** has compression and password protection. Same-format exports default to the exact source filename. Duplicate entries in one ZIP get numeric suffixes.
- **Image** has resize, fit with padding or cropping, grid composition, and tile splitting with an option to preserve remainder pixels.

Workspace documents and edits live in the browser tab. The server disables access logging and accepts no document uploads. Exports are written only by the browser's download action. Reloading starts a fresh workspace.

## Presentation remote

Open a slide deck in ONLYOFFICE, choose **Presentation remote**, and scan the QR code or copy its link to your phone. Choose **Start slideshow** on the presenter computer. The phone shows the current slide, next-slide preview, presenter notes, and timers. Tap the slide preview or use **Next** and **Previous** to use ONLYOFFICE's native slideshow navigation. **More controls** has first, last, and jump-to-slide actions. Choose **Stop remote** on the computer to revoke its pairing.

Both devices need to reach the same ToolHub URL. For a Cloudflare Tunnel, use a [public hostname protected by Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) and point the tunnel at the Python server. Keep browser sign-in enabled for the whole hostname, including the phone page and `/api/presentation-remote`. If the sign-in flow drops the pairing information, scan the same QR code again after signing in on the phone. The QR uses the browser's current origin, so use the public URL on the presenter computer too. A `localhost` URL is suitable for testing two browsers on one computer.

For other reverse proxies, use HTTPS, preserve the public `Host` header, and forward same-origin POST requests to `/api/presentation-remote` without caching. The remote requires a single running ToolHub server for both browsers and an online session. Static-only hosting supports the workspace without the remote.

A pairing link authorizes one phone and expires after ten minutes if unused. On HTTPS and localhost, the browsers encrypt slide previews, notes, and commands before sending them to the relay, which holds them in memory. Keep the pairing link private. **Stop remote** closes the session immediately when the server is reachable. Sessions also expire after two minutes without presenter contact or after eight hours.

For a phone test on the same Wi-Fi, replace the example IP with your computer’s private IPv4 address and start the server explicitly in LAN HTTP mode.

```sh
python3 server.py --host 192.168.1.20 --lan-http-remote
```

Open `http://192.168.1.20:8765/` on the presenter computer before creating the QR code. This test mode sends previews, notes, commands, and pairing credentials without encryption. Use it on a trusted LAN with a test deck. Omit the flag when deploying ToolHub behind an HTTPS reverse proxy.

## Current limits

- Supported Office files use the browser edition of ONLYOFFICE for editing, preview and PDF export. The editor bundles fonts. **Use installed fonts** can select system fonts on supported browsers. **Add custom fonts** loads optional fonts into the current tab. The editor opens a single-user session. PDF-to-XLSX export reconstructs rows and columns from extracted text. PDF-to-PPTX export uses one page image per slide.
- PDF text editing works on detected text runs. Rebuilt pages use a raster image with a searchable text layer. Redaction covers each overlapping text run or marked region and removes it from the searchable layer. Merging and simple page operations usually copy source PDF pages directly.
- Some encrypted PDF variants can be read by the viewer but require rebuilding pages to unlock them. Balanced and Smaller compression also rebuild pages, so interactive PDF elements can be flattened.
- Supported image input and output codecs depend on the browser. Large jobs are limited by browser memory.

## QA

Production has no Node or Python package dependencies. Development checks use Node where indicated.

- python3 tests/server.py checks static routes, security headers, and upload rejection.
- node tests/core.mjs exercises real PDF reading/writing, filename preservation, page ordering, geometry, bookmarks, Unicode, Office exports, and PDF encryption.
- Set TOOLHUB_FIXTURE_PYTHON to a Python with PyMuPDF, Pillow, python-docx, and openpyxl to check generated documents with independent readers. node tests/redaction.mjs additionally uses the native raster test bridge to inspect redacted pixels and extracted text.
- node tests/ocr.cjs tests/fixtures/ocr-deu.png runs the vendored OCR engine and model against a real image.
- node tests/presentation-remote.cjs checks QR pairing, notes and previews, slideshow controls, timers, fullscreen, and revocation using two Chromium browsers.
- node tests/browser.cjs runs end-to-end checks with Playwright and Chromium. Set TOOLHUB_TEST_URL to test a running instance. In a restricted macOS test environment, TOOLHUB_BROWSER_SINGLE_PROCESS=1 runs headless Chromium in one process. Set TOOLHUB_BROWSER_CHANNEL=chrome to use an installed Google Chrome.

See THIRD_PARTY.md for vendored software and licenses.
