# Fullscreen Reader (`box.fullscreen`)

Adds a fullscreen reading button to Pi Roam so you can read chat sessions without any chrome.

## What it does

- **Title bar button:** Adds a fullscreen icon button next to your account avatar in the top title bar (both mobile and desktop).
- **Distraction-free view:** Hides the top title bar, mobile tab strip (`Chat | +`), desktop sidebar & tab bars, and the bottom composer dock while keeping your scroll position and any unsent draft intact.
- **Browser fullscreen:** Requests native browser fullscreen when supported (hiding the mobile address bar too) and stays in sync if you exit via swipe or `Escape`.
- **Exit button & command:** Shows a subtle floating exit button in the top-right corner while active, and registers a **Toggle fullscreen reading** command in `⌘K`.
