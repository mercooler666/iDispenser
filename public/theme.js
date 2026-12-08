// Colour theme: "auto" follows the device setting, "light" and "dark" are a manual choice.
// Loaded in <head>, so the page never flashes in the wrong colours.
(() => {
  const MODES = ['auto', 'light', 'dark'];
  const ICONS = { auto: '🌓', light: '☀️', dark: '🌙' };
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  let mode = 'auto';
  try {
    const saved = localStorage.getItem('dispenser_theme');
    if (MODES.includes(saved)) mode = saved;
  } catch (_) { /* storage is blocked: stay automatic */ }

  function apply() {
    const dark = mode === 'dark' || (mode === 'auto' && systemDark.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const btn = document.getElementById('btnTheme');
    if (btn) {
      btn.textContent = ICONS[mode];
      btn.title = `Theme: ${mode}`;
      btn.setAttribute('aria-label', btn.title);
    }
  }

  apply();
  systemDark.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.getElementById('btnTheme').addEventListener('click', () => {
      mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
      try { localStorage.setItem('dispenser_theme', mode); } catch (_) { /* not remembered */ }
      apply();
    });
  });
})();
