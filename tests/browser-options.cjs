// Prefer an explicit browser, then system Chrome on Windows or Playwright Chromium elsewhere.
module.exports = process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH }
  : process.platform === 'win32' ? { channel: 'chrome' } : {};
