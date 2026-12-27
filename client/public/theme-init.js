(function () {
  try {
    var root = document.documentElement;
    var savedTheme = localStorage.getItem('bankiq-theme');
    var isDark =
      savedTheme === 'system'
        ? !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
        : savedTheme
        ? savedTheme === 'dark'
        : true;
    root.classList.toggle('dark', isDark);

    var savedContrast = localStorage.getItem('bankiq-high-contrast');
    var isHighContrast =
      savedContrast === 'on' ||
      (savedContrast === 'system' &&
        !!(window.matchMedia && window.matchMedia('(prefers-contrast: more)').matches));
    root.classList.toggle('high-contrast', isHighContrast);

    var rawVars = localStorage.getItem('bankiq-accent-vars');
    if (rawVars) {
      var parsed = JSON.parse(rawVars);
      if (parsed && typeof parsed === 'object') {
        for (var shade in parsed) {
          if (Object.prototype.hasOwnProperty.call(parsed, shade) && typeof parsed[shade] === 'string') {
            root.style.setProperty('--accent-' + shade, parsed[shade]);
          }
        }
      }
    }
  } catch (e) {}
})();
