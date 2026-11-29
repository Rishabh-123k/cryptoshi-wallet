/* Applies the saved theme before first paint, so the True Markets theme never flashes the default colours.
   An external file because the CSP (server/security.ts) allows no inline scripts. Keep the key, ids and colours in
   step with web/src/theme.ts (theme.test.ts checks this). */
(function () {
  var colors = { default: "#07080a", truemarkets: "#05070c" };
  var id = "default";
  try {
    var saved = window.localStorage.getItem("cryptoshi.theme");
    if (saved && Object.prototype.hasOwnProperty.call(colors, saved)) id = saved;
  } catch (e) {
    /* storage disabled: default theme */
  }
  document.documentElement.dataset.theme = id;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", colors[id]);
})();
