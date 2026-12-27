/* Sets the theme before the first paint so there is no flash. Same rule as src/lib/theme.ts: the saved choice, else the system setting. */
(function () {
  var theme = 'light';
  try {
    var saved = window.localStorage.getItem('pathsnap-theme');
    if (saved === 'light' || saved === 'dark') theme = saved;
    else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) theme = 'dark';
  } catch (e) {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) theme = 'dark';
    } catch (e2) {
      /* light */
    }
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
})();
