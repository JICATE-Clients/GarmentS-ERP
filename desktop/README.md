# Garment ERP — Windows desktop app

Opens the live Garment ERP site in its own window so the **taskbar icon shows the
unread Pulse count as a red circle with white text** (a browser-installed app
can only show Chrome's dark circle). The count sits on the icon's **top-right**:
Windows only puts an overlay at the bottom-right, so the app redraws its whole
taskbar icon with the count on it instead.

## The easy way

- **Open it:** double-click **`Open Garment ERP.bat`** in this folder (or run `npm run desktop`
  from the project folder). The first time it sets itself up for a minute or two.
- **Installer for other PCs:** double-click **`Make Installer.bat`** (or
  `npm run desktop:installer`). The folder with `Garment ERP Setup 1.0.0.exe` opens when
  it is done — copy that file to each PC and run it.

## Set the site address (once)

Edit `site.config.json`:

```json
{ "url": "https://<the live Garment ERP address>" }
```

## Try it

```
cd desktop
npm install
npm start
```

## Build the installer

```
npm run dist
```

Gives `dist/Garment ERP Setup 1.0.0.exe`. Install it on each PC and sign in once.

## Know before rolling out

- **Unsigned:** Windows SmartScreen warns on first install until the installer
  is code-signed (a paid certificate).
- **The count updates while the app is open.** Web push does not reach a
  desktop window, so with it closed the count is not refreshed.
- **App updates are automatic for Garment ERP itself** (it loads the live site);
  only a change to this shell needs a new installer.
