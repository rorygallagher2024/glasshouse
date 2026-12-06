/*
 * lib/browsers.js - the browsers a web page saved to the Home screen can
 * open in.
 *
 * A saved page is a bookmark tile of one of them, with its address in
 * params.target: LG's browser reads target, and the Chromium port
 * (github.com/sarahahzub/WebOS-Chromium, 1.1.25) reads the same key in its
 * run.sh, for that reason. Only http(s) targets are opened by either.
 */
var LG_BROWSER = 'com.webos.app.browser';
var CHROMIUM = 'io.github.sarahahzub.chromium';
var PAGE_BROWSERS = [LG_BROWSER, CHROMIUM];

function isPageBrowser(id) {
  return PAGE_BROWSERS.indexOf(id) !== -1;
}

/** A launch point from listLaunchPoints that is a saved web page. */
function isSavedPage(lp) {
  return !!lp && lp.lptype === 'bookmark' && isPageBrowser(lp.id);
}

module.exports = {
  LG_BROWSER: LG_BROWSER,
  CHROMIUM: CHROMIUM,
  PAGE_BROWSERS: PAGE_BROWSERS,
  isPageBrowser: isPageBrowser,
  isSavedPage: isSavedPage
};
