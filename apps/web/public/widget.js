/* Skyback checkout widget. Usage:
 *   <div data-skyback-checkout="LINK_ID"></div>
 *   <script src="https://SKYBACK_HOST/widget.js" async></script>
 * Renders a pay button in each div. The button opens the hosted checkout in a sheet. */
(function () {
  var script = document.currentScript;
  var origin = script ? new URL(script.src).origin : "";
  function open(link) {
    var overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Skyback checkout");
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(11,11,12,.32);z-index:2147483646;display:flex;align-items:flex-end;justify-content:center";
    var sheet = document.createElement("div");
    var wide = window.innerWidth > 720;
    sheet.style.cssText = wide
      ? "position:fixed;top:0;right:0;bottom:0;width:min(1100px,100%);background:#fff;box-shadow:0 12px 40px rgba(11,11,12,.1)"
      : "width:100%;height:92vh;background:#fff;border-radius:24px 24px 0 0;overflow:hidden";
    var close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close";
    close.style.cssText = "position:absolute;top:12px;right:12px;z-index:1;height:40px;padding:0 16px;border-radius:999px;border:1px solid #d4d8e0;background:#fff;font:500 14px system-ui;cursor:pointer";
    var frame = document.createElement("iframe");
    frame.src = origin + "/c/" + encodeURIComponent(link);
    frame.title = "Skyback checkout";
    frame.style.cssText = "border:0;width:100%;height:100%";
    frame.allow = "clipboard-write";
    function done() { document.body.removeChild(overlay); document.removeEventListener("keydown", onKey); }
    function onKey(e) { if (e.key === "Escape") done(); }
    close.onclick = done;
    overlay.onclick = function (e) { if (e.target === overlay) done(); };
    document.addEventListener("keydown", onKey);
    sheet.style.position = wide ? "fixed" : "relative";
    sheet.appendChild(close);
    sheet.appendChild(frame);
    overlay.appendChild(sheet);
    document.body.appendChild(overlay);
    close.focus();
  }
  function mount() {
    var nodes = document.querySelectorAll("[data-skyback-checkout]");
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.getAttribute("data-skyback-mounted")) continue;
      el.setAttribute("data-skyback-mounted", "1");
      var link = el.getAttribute("data-skyback-checkout");
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = el.getAttribute("data-label") || "Buy with the weather refund";
      b.style.cssText = "min-height:44px;padding:0 20px;border-radius:999px;border:0;background:#101114;color:#fff;font:500 15px system-ui;cursor:pointer";
      b.onclick = (function (l) { return function () { open(l); }; })(link);
      el.appendChild(b);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
