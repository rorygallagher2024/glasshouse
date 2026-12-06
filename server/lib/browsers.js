/*
 * lib/browsers.js - the browsers a web page saved to the Home screen can
 * open in.
 *
 * A saved page is a bookmark tile of LG's browser, with its address in
 * params.target. The Chromium port (github.com/sarahahzub/WebOS-Chromium,
 * 1.1.25) reads the same key in its run.sh, for that reason, so Glasshouse can
 * open a page in it with the same params. Only http(s) targets are opened by
 * either. LG's Home opens a tile in the tile's own app, whatever is chosen.
 */
var LG_BROWSER = 'com.webos.app.browser';
var CHROMIUM = 'io.github.sarahahzub.chromium';
var PAGE_BROWSERS = [LG_BROWSER, CHROMIUM];

function isPageBrowser(id) {
  return PAGE_BROWSERS.indexOf(id) !== -1;
}

/** A launch point from listLaunchPoints that is a saved web page, for either browser. */
function isSavedPage(lp) {
  return !!lp && lp.lptype === 'bookmark' && isPageBrowser(lp.id);
}

/** The browser Glasshouse opens saved pages in: config.json's savedPages.browser, or LG's. */
function chosen(config) {
  var b = config && config.savedPages && config.savedPages.browser;
  return isPageBrowser(b) ? b : LG_BROWSER;
}

module.exports = {
  LG_BROWSER: LG_BROWSER,
  CHROMIUM: CHROMIUM,
  PAGE_BROWSERS: PAGE_BROWSERS,
  isPageBrowser: isPageBrowser,
  isSavedPage: isSavedPage,
  chosen: chosen
};
