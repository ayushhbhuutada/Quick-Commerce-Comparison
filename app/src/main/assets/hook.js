// Runs in each store page before its own scripts. Keeps a copy of the JSON the page loads
// for itself, so extract.js can read product details. It sends nothing anywhere.
(() => {
  if (window.__qcJson) return;
  const box = (window.__qcJson = []);
  let size = 0;
  const keep = (text) => {
    if (typeof text !== 'string' || text.length > 2e6) return;
    if (!/^\s*[[{]/.test(text) || !/pric/i.test(text)) return;
    box.push(text);
    size += text.length;
    while (box.length > 40 || size > 8e6) size -= box.shift().length;
  };
  const realFetch = window.fetch;
  if (realFetch) {
    window.fetch = function (...args) {
      const pending = realFetch.apply(this, args);
      pending.then((r) => r.clone().text()).then(keep).catch(() => {});
      return pending;
    };
  }
  const realSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        if (this.responseType === '' || this.responseType === 'text') keep(this.responseText);
        else if (this.responseType === 'json') keep(JSON.stringify(this.response));
      } catch { /* response not readable */ }
    });
    return realSend.apply(this, args);
  };
})();
