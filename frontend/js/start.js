"use strict";
// Resolve both the repository entry page and the local Flask site from this script.
{
  const page = location.pathname.endsWith("/") && !location.hash ? "camera.html" : "index.html";
  const target = new URL("../" + page, document.currentScript.src);
  target.search = location.search;
  target.hash = location.hash;
  if (target.href !== location.href) location.replace(target.href);
}
