# Passport Photo & Document Print Studio

An offline-first, browser-based tool for passport photo sheets, Aadhaar/ID cards, and document-to-A4 printing. Image processing happens locally in the browser.

## Run locally

Serve this directory over `localhost` (for example with the VS Code Live Server extension) and open the served URL. Opening `index.html` directly as a `file://` URL does not enable service workers or PWA installation.

## Deploy to GitHub Pages

1. Create an empty GitHub repository for this project.
2. From this directory, initialize and push the project:

   ```powershell
   git init -b main
   git add .
   git commit -m "Prepare photo print studio for GitHub Pages"
   git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPOSITORY.git
   git push -u origin main
   ```

3. On GitHub, open **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**, select `main` and the `/(root)` folder, then save.
5. Wait for the Pages deployment to finish. The site URL is normally `https://YOUR_USERNAME.github.io/YOUR_REPOSITORY/`.

The app and manifest use relative paths, and the service worker is registered with a scope relative to the project. This supports a GitHub Pages repository subpath. The PWA install prompt and offline caching require the deployed HTTPS origin (or `localhost` during development).

## Offline behavior

The service worker precaches the local app shell and icons. It also caches the image-processing engine and model files after a successful network load. For AI photo cleanup to work offline, open the app online once and let those assets finish loading before disconnecting.

## Tests

```powershell
npm ci
npm test
```
