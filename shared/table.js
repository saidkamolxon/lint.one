/* ==========================================================================
   lint.one — a table read from a file: the parts the SQLite and Parquet
   pages share. Styles are in table.css.
   ========================================================================== */
const { esc, fmtNum, fmtBytes } = window.LintApp;

/* ---------- a worker whose every call is a promise ----------
   halt() ends it mid-work, rejecting what was queued with STOPPED; the next
   rpc() starts a fresh one. */
export const STOPPED = 'stopped';

export function makeWorker(url, onProgress, failMsg) {
  const w = { worker: null, calls: new Map(), nextId: 1 };
  w.start = () => {
    w.worker = new Worker(url, { type: 'module' });
    w.worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') { if (onProgress) onProgress(m); return; }
      const call = w.calls.get(m.id);
      if (!call) return;
      w.calls.delete(m.id);
      if (m.ok) call.resolve(m); else call.reject(new Error(m.error));
    };
    w.worker.onerror = (e) => {
      /* the module itself failed to load: nothing will ever answer */
      e.preventDefault();
      w.calls.forEach((call) => call.reject(new Error(failMsg)));
      w.calls.clear();
    };
  };
  w.rpc = (type, data) => {
    if (!w.worker) w.start();
    const id = w.nextId++;
    return new Promise((resolve, reject) => {
      w.calls.set(id, { resolve, reject });
      w.worker.postMessage({ id, type, ...data });
    });
  };
  /* end whatever the worker is doing, and everything queued behind it */
  w.halt = () => {
    if (w.worker) w.worker.terminate();
    w.worker = null;
    w.calls.forEach((call) => call.reject(new Error(STOPPED)));
    w.calls.clear();
  };
  return w;
}

/* ---------- a cell's text, on one line; the full value is a click away ----------
   {b: size} stands for bytes, {t: start} for long text the worker cut. */
export function cellText(v, bytes) {
  if (v === null) return 'NULL';
  if (typeof v === 'object' && 'b' in v) return bytes + ' · ' + fmtBytes(v.b);
  if (typeof v === 'object' && 't' in v) return esc(v.t.slice(0, 200)) + '…';
  const s = String(v);
  return esc(s.length > 200 ? s.slice(0, 200) + '…' : s).replace(/\n/g, '<span class="empty-cell">↵</span>');
}

/* ---------- a cell's whole value, in the details drawer ----------
   show({ col, kind, where, value, number, time, nested }):
     value    null, { blob }, or the value itself
     number   it is one, so it is shown as it is
     time     a number that may be a Unix time says which
     nested   it is JSON already, laid out by the worker */
export function valuePanel(p) {
  let shown = null;            // what Copy copies
  let name = 'value.json';     // what the JSON viewer names it
  let url = null;

  function show(d) {
    if (url) { URL.revokeObjectURL(url); url = null; }
    name = String(d.col).replace(/[^\w.-]+/g, '_') + '-' + String(d.where).replace(/\s+/g, '') + '.json';
    const head = `<div class="value-head"><span class="col">${esc(d.col)}</span>` +
      `<span class="kind">${esc(d.kind)}</span><span class="where">${d.where}</span></div>`;
    const v = d.value;

    if (v === null) {
      shown = null;
      p.innerHTML = head + '<pre class="value-text null">NULL</pre>';
      return;
    }

    if (typeof v === 'object' && v.blob) {
      const b = v.blob;
      shown = { hex: b.hex };
      let html = head;
      if (b.bytes) {
        url = URL.createObjectURL(new Blob([b.bytes], { type: b.image }));
        html += `<img class="blob-img" src="${url}" alt="The stored image">`;
      }
      html += `<pre class="value-text hexdump">${hexdump(b.hex)}</pre>` +
        `<p class="value-note"><b>${fmtBytes(b.size)}</b>` +
        (b.image ? ', an image (' + b.image.slice(6).toUpperCase() + ')' : '') +
        (b.size > b.hex.length ? '. The first ' + fmtBytes(b.hex.length) + ' are shown.' : '.') + '</p>' +
        '<div class="drawer-actions"><button class="bordered" id="btnCopyValue">Copy as hex</button></div>';
      p.innerHTML = html;
      /* an icon-sized image is scaled up by whole steps, so it stays crisp */
      const img = p.querySelector('.blob-img');
      if (img) img.onload = () => {
        const k = Math.floor(96 / Math.max(img.naturalWidth, img.naturalHeight));
        if (k > 1) img.style.width = img.naturalWidth * k + 'px';
      };
      return;
    }

    const text = String(v);
    shown = text;
    if (d.number) {
      const when = d.time ? asTime(v) : null;
      p.innerHTML = head + `<pre class="value-text">${esc(text)}</pre>` +
        (when ? `<p class="value-note">As a Unix time: <b>${esc(when)}</b></p>` : '') +
        '<div class="drawer-actions"><button class="bordered" id="btnCopyValue">Copy</button></div>';
      return;
    }

    const json = d.nested ? text : asJSON(text);
    p.innerHTML = head +
      `<pre class="value-text">${esc(json !== null ? json : text)}</pre>` +
      (d.nested ? '' : `<p class="value-note">${fmtNum(text.length)} character${text.length === 1 ? '' : 's'}` +
        (json !== null ? ', valid JSON — shown formatted' : '') + '</p>') +
      '<div class="drawer-actions"><button class="bordered" id="btnCopyValue">Copy</button>' +
      (json !== null ? '<button class="bordered" id="btnToJson">Open in JSON viewer</button>' : '') + '</div>';
  }

  function copy() {
    if (shown === null) LintApp.copy('NULL', 'NULL');
    else if (typeof shown === 'object') {
      LintApp.copy(Array.from(shown.hex, (x) => x.toString(16).padStart(2, '0')).join(''), 'Hex');
    } else LintApp.copy(shown, 'Value');
  }

  p.addEventListener('click', (e) => {
    if (e.target.id === 'btnCopyValue') copy();
    /* straight into the JSON viewer: the button already says where it goes */
    else if (e.target.id === 'btnToJson') LintApp.openIn(shown, name, 'json');
  });

  return { show, forget() { shown = null; } };
}

/* JSON kept in a string column is the most common thing to squint at */
function asJSON(s) {
  const t = s.trim();
  if (!/^[[{]/.test(t)) return null;
  try { JSON.parse(t); return LintJSON.layout(t); } catch (e) { return null; }
}

/* seconds or milliseconds since 1970, within a plausible span (2001–2100) */
export function asTime(v) {
  const n = Number(v);
  if (!Number.isInteger(n)) return null;
  let ms = null;
  if (n >= 978307200 && n < 4102444800) ms = n * 1000;
  else if (n >= 978307200000 && n < 4102444800000) ms = n;
  if (ms === null) return null;
  return new Date(ms).toISOString().replace('T', ' ').replace(/\.000Z$|Z$/, ' UTC');
}

function hexdump(bytes) {
  const lines = [];
  /* eight bytes a line: sixteen does not fit the drawer's width */
  for (let o = 0; o < bytes.length; o += 8) {
    const row = bytes.subarray(o, o + 8);
    const hx = Array.from(row, (x) => x.toString(16).padStart(2, '0')).join(' ').padEnd(23, ' ');
    const as = Array.from(row, (x) => x >= 32 && x < 127 ? String.fromCharCode(x) : '·').join('');
    lines.push(`<span class="off">${o.toString(16).padStart(6, '0')}</span>  ${hx}  <span class="asc">${esc(as)}</span>`);
  }
  return lines.join('\n');
}
