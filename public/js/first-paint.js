// Applies the last used design before the page is drawn, to avoid a flash of the wrong theme.
try {
  Object.assign(document.documentElement.dataset, JSON.parse(localStorage.getItem('design')));
} catch {
  // Without a saved design the defaults in index.html are used.
}
