# Pinterest Quick Unsave

A lightweight, dependency-free **Tampermonkey UserScript** that injects a one-click **`✕`** button onto every saved Pin, allowing you to rapidly clean up your Pinterest profile and boards without repeating manual confirmation dialogs.

![JavaScript](https://img.shields.io/badge/JavaScript-ES6%2B-F7DF1E?logo=javascript&logoColor=black)
![Tampermonkey](https://img.shields.io/badge/UserScript-Tampermonkey%20%7C%20Violentmonkey-00485B?logo=tampermonkey&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

---

## Why This Exists

Cleaning up hundreds of saved Pins on Pinterest manually requires clicking through multiple menus and confirmation modals for every single image. This script automates the entire deletion/unsave sequence into a **single click** directly from your saved Pins grid.

## Features

- **One-Click Cleanup:** Adds a red circular **`✕`** button to the top-left corner of every Pin card (avoiding overlap with Pinterest's native top-right **Save** button).
- **Automated 3-Step Flow:** Automatically triggers the Pin's Edit (Pencil) action, selects **Delete**, and confirms the **"Are you sure?"** dialog in the background.
- **Masonry Grid Safe:** Preserves Pinterest's native `position: absolute` + `translate3d` layout so multi-column grids never collapse or shift.
- **Infinite Scroll Support:** Uses a debounced `MutationObserver` to seamlessly attach buttons to newly loaded Pins as you scroll.
- **Clean Mode Toggle:** Includes a floating **`🧹 Clean Mode: ON / OFF`** pill in the bottom-left corner to hide or show the `✕` buttons anytime while browsing normally.
- **Instant Visual Feedback:** Fades out deleted Pins immediately so you never click the same Pin twice.

---

## Installation

1. Install the **Tampermonkey** extension for your browser ([Chrome / Brave / Edge](https://www.tampermonkey.net/) or [Firefox](https://addons.mozilla.org/firefox/addon/tampermonkey/)).
2. *(Chromium / Brave users)*: Go to `chrome://extensions` (or `brave://extensions`), open **Tampermonkey → Details**, and enable **Allow User Scripts** (or **Developer mode**).
3. Open [`pinterest-quick-unsave.user.js`](./pinterest-quick-unsave.user.js) in this repository and click **Raw** — Tampermonkey will automatically prompt you to install it.
   - *Alternatively*, open the Tampermonkey Dashboard, click **`+`** to create a new script, paste the contents of `pinterest-quick-unsave.user.js`, and press `Ctrl + S`.

---

## Usage

1. Navigate to your **Saved Pins** (`https://www.pinterest.com/<username>/_saved/`) or any board you own.
2. Click the red **`✕`** button on the top-left corner of any Pin you want to remove.
3. Use the **`🧹 Clean Mode: ON / OFF`** button in the bottom-left corner whenever you want to temporarily hide the delete buttons.

> **Important Note on Language:** The script matches English UI labels (`Edit`, `Delete`). Make sure your Pinterest account language is set to **English** in your account settings while using the script.

> **Tip:** Avoid clicking dozens of Pins simultaneously within a fraction of a second—leave a brief pause between clicks so Pinterest's rate limiter does not temporarily throttle your session.

---

## How It Works Under the Hood

- **Resilient Selectors:** Avoids Pinterest's obfuscated/hashed CSS class names, relying instead on `data-test-id` attributes, ARIA labels, and structural DOM relationships.
- **React & Gestalt Compatibility:** Dispatches full pointer/mouse coordinate events alongside native `.focus()` and `.click()` calls so Pinterest's React event delegation registers automated clicks reliably.
- **Safety Guards:** Explicitly excludes buttons labeled `Cancel`, `Board`, `Section`, `Account`, or `Undo` to prevent unintended actions.

---

## Disclaimer

This project is an independent open-source utility and is not affiliated with, endorsed, or sponsored by Pinterest. Use responsibly when managing your own account data.

## License

Released under the [MIT License](https://opensource.org/licenses/MIT).
