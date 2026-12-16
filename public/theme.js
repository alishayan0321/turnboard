// Theme bootstrap. Loaded synchronously in <head> so the stored choice is applied
// before first paint (no flash). Default is light; the toggle flips and remembers.
(function () {
  var KEY = "tb-theme";
  var root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  root.setAttribute("data-theme", saved === "dark" ? "dark" : "light");

  function sync() {
    var b = document.getElementById("themeToggle");
    if (!b) return;
    var dark = root.getAttribute("data-theme") === "dark";
    b.textContent = dark ? "Light" : "Dark";
    b.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  }

  window.tbToggleTheme = function () {
    var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    try { localStorage.setItem(KEY, next); } catch (e) {}
    sync();
  };

  document.addEventListener("DOMContentLoaded", function () {
    var b = document.getElementById("themeToggle");
    if (b) b.addEventListener("click", window.tbToggleTheme);
    sync();
  });
})();
