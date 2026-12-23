// Safari on macOS uses Option+Tab to include links in keyboard navigation.
export function nextLinkKey(browser) {
  return process.platform === "darwin" && browser.browserType().name() === "webkit" ? "Alt+Tab" : "Tab";
}
export async function launchBrowser() {
  const browsers = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
  switch (process.env.BROWSER_ENGINE || "chromium") {
    case "webkit": return browsers.webkit.launch();
    case "firefox": return browsers.firefox.launch();
    case "chromium": return browsers.chromium.launch({
      channel: process.env.BROWSER_CHANNEL || "chrome",
      chromiumSandbox: true, args: ["--disable-background-networking"],
    });
    default: throw Error("Choose chromium, firefox or webkit for BROWSER_ENGINE.");
  }
}
