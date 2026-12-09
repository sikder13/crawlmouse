/**
 * Where this browser keeps its theme choice. Defined here, outside components/v2, because the root
 * layout reads it and live pages may not import the v2 components (preview-guard.test.ts);
 * components/v2/theme-apply.ts re-exports it for the controls that write it.
 */
export const THEME_STORE = 'crawlmouse-theme';

/**
 * The visitor's stored theme, applied before the page paints (note 092). The root layout writes
 * this into `<head>` as an inline script, so a page opens in the stored theme with no frame in the
 * other one first. It sets what `applyTheme` sets: `data-theme` for Light or Dark, nothing for
 * System, a missing value or one this code does not know, which leave the device's setting in
 * charge. Blocked storage throws; the catch leaves the page as it is.
 *
 * Plain ES5 in a string: it runs before any bundle loads, so nothing compiles it.
 */
export const THEME_BOOT =
  `try{var t=window.localStorage.getItem(${JSON.stringify(THEME_STORE)});` +
  `if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}`;
