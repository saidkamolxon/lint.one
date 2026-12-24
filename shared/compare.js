/* ==========================================================================
   lint.one — Compare
   A tab of its own in JSON, YAML, XML and ENV, beside the documents': two of
   them, an older and a newer, and what changed between them. A document
   pasted or opened here becomes a tab like any other, so it is still there
   when the comparison closes. One comparison is open at a time.
   Reads like a git diff, but compares meaning rather than
   text: key order and formatting never count as changes, and arrays of
   records are paired by their id so a reordered list is not a wall of red
   and green. It works on plain data (objects, arrays, scalars), so a tool
   whose parse gives something else says how to read it with `toValue`.

   LintCompare.mount({
     app,        what LintApp.init returned (with config.tabs, for app.docs)
     parse,      the tool's own parse(text) -> { ok, value, message, line, col }
     label,      the format's name in messages: 'JSON', 'YAML', 'XML', '.env'
     toValue     optional: a successful parse -> plain data (default: .value)
     flat        optional: the data is one object of strings, drawn KEY=value
     isOlder     optional: tab label -> true for a document others are held
                 against (.env.example), which goes on the Old side
     olderName   optional: what to paste on the Old side, in words
     addMissing  optional: (keys, text, label) puts keys only the older
                 document has into the newer, which is in the editor by then
   }) -> { comparing(), onEditorChanged() }, for the tool's onParsed.
   Depends on app.js (LintApp) and compare.css.
   ========================================================================== */
(function (global) {
'use strict';

function mount(opts) {
var app = opts.app, parse = opts.parse, label = opts.label;
var toValue = opts.toValue || function (res) { return res.value; };
var esc = LintApp.esc, flat = !!opts.flat;
var IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
function sizeOf(v) {
  if (!v || typeof v !== 'object') return 0;
  return Array.isArray(v) ? v.length : Object.keys(v).length;
}

var $ = function (id) { return document.getElementById(id); };
var I = function (d) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
};

var CONTEXT = 3;            // unchanged lines kept either side of a change
var ROW_CAP = 20000;        // past this the documents are simply different
var LCS_CAP = 250000;       // cells; bigger arrays are paired by position
var ID_KEYS = ['id', '_id', 'uuid', 'guid', 'key', 'code', 'slug'];

/* a number kept as it was written (shared/json.js) is a scalar, not a tree */
var isExact = function (v) { return !!global.LintJSON && v instanceof LintJSON.Exact; };
var isTree = function (v) { return v !== null && typeof v === 'object' && !isExact(v); };

/* ---------- equality, ignoring key order ---------- */
function same(a, b) {
  if (a === b) return true;
  if (isExact(a) || isExact(b)) return isExact(a) && isExact(b) && a.raw === b.raw;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  var ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (var j = 0; j < ka.length; j++) {
    if (!Object.prototype.hasOwnProperty.call(b, ka[j]) || !same(a[ka[j]], b[ka[j]])) return false;
  }
  return true;
}

function canon(v) {
  if (!isTree(v)) return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  return '{' + Object.keys(v).sort().map(function (k) {
    return JSON.stringify(k) + ':' + canon(v[k]);
  }).join(',') + '}';
}

var isObj = function (v) { return isTree(v) && !Array.isArray(v); };

/* a long id is matched by its digits: two Exacts are never the same object */
var idOf = function (o, key) { return isExact(o[key]) ? o[key].raw : o[key]; };

/* ---------- which field identifies a record, if any ---------- */
function idKeyOf(a, b) {
  if (!a.length || !b.length) return null;
  if (!a.every(isObj) || !b.every(isObj)) return null;
  for (var k = 0; k < ID_KEYS.length; k++) {
    var key = ID_KEYS[k];
    var ok = [a, b].every(function (arr) {
      var seen = new Set();
      return arr.every(function (o) {
        var v = idOf(o, key);
        if (typeof v !== 'string' && typeof v !== 'number') return false;
        if (seen.has(v)) return false;
        seen.add(v);
        return true;
      });
    });
    if (!ok) continue;
    var ids = new Set(a.map(function (o) { return idOf(o, key); }));
    if (b.some(function (o) { return ids.has(idOf(o, key)); })) return key;
  }
  return null;
}

/* ---------- pairing array items ----------
   Returns [ai, bi] pairs in reading order; either side may be -1. */
function pairById(a, b, key) {
  var at = new Map();
  a.forEach(function (o, i) { at.set(idOf(o, key), i); });
  var inB = new Set(b.map(function (o) { return idOf(o, key); }));
  var out = [], next = 0;
  var flush = function (upto) {
    for (; next < upto; next++) if (!inB.has(idOf(a[next], key))) out.push([next, -1]);
  };
  b.forEach(function (o, j) {
    var i = at.has(idOf(o, key)) ? at.get(idOf(o, key)) : -1;
    if (i >= 0) { flush(i); if (next === i) next++; }
    out.push([i, j]);
  });
  flush(a.length);
  return out;
}

function pairBySequence(a, b) {
  var n = a.length, m = b.length;
  if (n * m > LCS_CAP) {
    var out = [];
    for (var x = 0; x < Math.max(n, m); x++) out.push([x < n ? x : -1, x < m ? x : -1]);
    return out;
  }
  var ca = a.map(canon), cb = b.map(canon);
  /* longest common subsequence of identical items, as anchors */
  var L = [];
  for (var i = 0; i <= n; i++) L.push(new Uint32Array(m + 1));
  for (i = n - 1; i >= 0; i--) {
    for (var j = m - 1; j >= 0; j--) {
      L[i][j] = ca[i] === cb[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
  }
  var res = [], ga = [], gb = [];
  /* between anchors, items that changed are paired in place so a nested
     edit reads as an edit, and the rest are added or removed */
  var gap = function () {
    var k = 0;
    for (; k < Math.min(ga.length, gb.length); k++) {
      var pa = a[ga[k]], pb = b[gb[k]];
      if (isTree(pa) && isTree(pb) &&
          Array.isArray(pa) === Array.isArray(pb)) res.push([ga[k], gb[k]]);
      else { res.push([ga[k], -1]); res.push([-1, gb[k]]); }
    }
    for (var r = k; r < ga.length; r++) res.push([ga[r], -1]);
    for (r = k; r < gb.length; r++) res.push([-1, gb[r]]);
    ga = []; gb = [];
  };
  i = 0; j = 0;
  while (i < n && j < m) {
    if (ca[i] === cb[j]) { gap(); res.push([i, j]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) ga.push(i++);
    else gb.push(j++);
  }
  while (i < n) ga.push(i++);
  while (j < m) gb.push(j++);
  gap();
  return res;
}

/* ---------- the diff, as a tree ----------
   One node per place the documents were compared:
     same   equal on both sides            { v }
     add    only in after                  { v }
     del    only in before                 { v }
     chg    a value replaced               { a, b }
     mod    a container with changes in it { kind: 'obj' | 'arr', kids }
   Every view — unified, split, tree — is drawn from this. */
function diffTree(x, y, key, path) {
  if (same(x, y)) return { k: 'same', key: key, path: path, v: y };

  if (isObj(x) && isObj(y)) {
    /* the after document's order, with removed keys where they used to be */
    var kx = Object.keys(x), ky = Object.keys(y);
    var order = ky.slice();
    kx.forEach(function (k, i) {
      if (Object.prototype.hasOwnProperty.call(y, k)) return;
      var prev = i > 0 ? order.indexOf(kx[i - 1]) : -1;
      order.splice(prev + 1, 0, k);
    });
    return { k: 'mod', kind: 'obj', key: key, path: path, kids: order.map(function (k) {
      var inX = Object.prototype.hasOwnProperty.call(x, k);
      var inY = Object.prototype.hasOwnProperty.call(y, k);
      var p = path.concat([k]);
      if (inX && inY) return diffTree(x[k], y[k], k, p);
      return inX ? { k: 'del', key: k, path: p, v: x[k] } : { k: 'add', key: k, path: p, v: y[k] };
    }) };
  }

  if (Array.isArray(x) && Array.isArray(y)) {
    var idKey = idKeyOf(x, y);
    var pairs = idKey ? pairById(x, y, idKey) : pairBySequence(x, y);
    return { k: 'mod', kind: 'arr', key: key, path: path, kids: pairs.map(function (pr) {
      var ia = pr[0], ib = pr[1];
      var seg = idKey ? { id: idKey, v: (ib >= 0 ? y[ib] : x[ia])[idKey] } : (ib >= 0 ? ib : ia);
      var p = path.concat([seg]);
      if (ia >= 0 && ib >= 0) return diffTree(x[ia], y[ib], seg, p);
      return ia >= 0 ? { k: 'del', key: seg, path: p, v: x[ia] } : { k: 'add', key: seg, path: p, v: y[ib] };
    }) };
  }

  return { k: 'chg', key: key, path: path, a: x, b: y };
}

/* every change, in reading order, numbered for stepping through */
function collectChanges(root) {
  var out = [];
  (function walk(n) {
    if (n.k === 'mod') {
      n.count = 0;
      n.kids.forEach(function (c) { walk(c); n.count += c.k === 'mod' ? c.count : c.k === 'same' ? 0 : 1; });
    } else if (n.k !== 'same') {
      n.ci = out.length;
      out.push(n);
    }
  })(root);
  return out;
}

/* ---------- the tree, as lines ----------
   Each line: { t: ' ' | '+' | '-', d: depth, html, path, ci } */
function keyHtml(k) {
  if (flat) return '<span class="hl-key">' + esc(k) + '</span><span class="hl-punct">=</span>';
  return '<span class="hl-key">' + esc(JSON.stringify(k)) + '</span><span class="hl-punct">: </span>'; }

/* a value as text; in a flat format bare, unless quotes show what is there */
function textOf(v) {
  return flat && typeof v === 'string' && !/^\s|\s$|[^\S ]/.test(v) ? v : flat && v === null ? '(no value)' : JSON.stringify(v);
}

function scalarClass(v) {
  var t = v === null ? 'null' : isExact(v) ? 'number' : typeof v;
  return t === 'string' ? 'hl-str' : t === 'number' ? 'hl-num' : t === 'boolean' ? 'hl-bool' : 'hl-null';
}
function scalarHtml(v) { return '<span class="' + scalarClass(v) + '">' + esc(textOf(v)) + '</span>'; }
var isScalar = function (v) { return !isTree(v); };

/* the part of a changed value that actually differs, marked on each side */
function markedPair(a, b) {
  var sa = textOf(a), sb = textOf(b);
  var p = 0;
  while (p < sa.length && p < sb.length && sa[p] === sb[p]) p++;
  var q = 0;
  while (q < sa.length - p && q < sb.length - p && sa[sa.length - 1 - q] === sb[sb.length - 1 - q]) q++;
  /* a short value, or one mostly rewritten, reads better marked whole: the
     letters "user" and "editor" happen to share say nothing */
  var part = typeof a === 'string' && typeof b === 'string' &&
    Math.max(sa.length, sb.length) > 14 && (p + q) * 2 >= Math.max(sa.length, sb.length);
  var wrap = function (s, v) {
    var mid = s.slice(p, s.length - q);
    var inner = !part ? '<span class="d-x">' + esc(s) + '</span>' : mid.length
      ? esc(s.slice(0, p)) + '<span class="d-x">' + esc(mid) + '</span>' + esc(s.slice(s.length - q))
      : esc(s);
    return '<span class="' + scalarClass(v) + '">' + inner + '</span>';
  };
  return [wrap(sa, a), wrap(sb, b)];
}

function toLines(root) {
  var out = [];

  function emit(v, t, d, label, path, ci) {
    if (isTree(v)) {
      var arr = Array.isArray(v);
      var keys = arr ? null : Object.keys(v);
      var n = arr ? v.length : keys.length;
      if (!n) { out.push({ t: t, d: d, html: label + '<span class="hl-punct">' + (arr ? '[]' : '{}') + '</span>', path: path, ci: ci }); return; }
      out.push({ t: t, d: d, html: label + '<span class="hl-punct">' + (arr ? '[' : '{') + '</span>', path: path, ci: ci });
      for (var i = 0; i < n; i++) {
        if (arr) emit(v[i], t, d + 1, '', path.concat([i]), ci);
        else emit(v[keys[i]], t, d + 1, keyHtml(keys[i]), path.concat([keys[i]]), ci);
      }
      out.push({ t: t, d: d, html: '<span class="hl-punct">' + (arr ? ']' : '}') + '</span>', path: path, ci: ci });
      return;
    }
    out.push({ t: t, d: d, html: label + scalarHtml(v), path: path, ci: ci });
  }

  (function walk(n, d, label) {
    if (n.k === 'same') return emit(n.v, ' ', d, label, n.path, -1);
    if (n.k === 'add') return emit(n.v, '+', d, label, n.path, n.ci);
    if (n.k === 'del') return emit(n.v, '-', d, label, n.path, n.ci);
    if (n.k === 'chg') {
      if (isScalar(n.a) && isScalar(n.b)) {
        var m = markedPair(n.a, n.b);
        out.push({ t: '-', d: d, html: label + m[0], path: n.path, ci: n.ci });
        out.push({ t: '+', d: d, html: label + m[1], path: n.path, ci: n.ci });
      } else {
        emit(n.a, '-', d, label, n.path, n.ci);
        emit(n.b, '+', d, label, n.path, n.ci);
      }
      return;
    }
    if (flat) { n.kids.forEach(function (c) { walk(c, d, keyHtml(c.key)); }); return; }
    var obj = n.kind === 'obj';
    out.push({ t: ' ', d: d, html: label + '<span class="hl-punct">' + (obj ? '{' : '[') + '</span>', path: n.path, ci: -1 });
    n.kids.forEach(function (c) { walk(c, d + 1, obj ? keyHtml(c.key) : ''); });
    out.push({ t: ' ', d: d, html: '<span class="hl-punct">' + (obj ? '}' : ']') + '</span>', path: n.path, ci: -1 });
  })(root, 0, '');

  return out;
}

function pathText(path) {
  if (flat) return path.join('');
  var s = '$';
  path.forEach(function (seg) {
    if (typeof seg === 'number') s += '[' + seg + ']';
    else if (typeof seg === 'object') s += '[' + seg.id + '=' + JSON.stringify(seg.v) + ']';
    else if (IDENT.test(seg)) s += '.' + seg;
    else s += '[' + JSON.stringify(seg) + ']';
  });
  return s;
}

function sharedPath(a, b) {
  var i = 0;
  while (i < a.length && i < b.length && JSON.stringify(a[i]) === JSON.stringify(b[i])) i++;
  return a.slice(0, i);
}

/* ---------- the view ---------- */
var cmpEl = document.createElement('section');
cmpEl.id = 'compare';
cmpEl.setAttribute('aria-label', 'Compare two documents');
cmpEl.innerHTML =
  '<div class="cmp-head">' +
    '<label class="cmp-doc old"><span>Old</span><select id="cmpA"></select>' +
      '<button type="button" data-edit="a" title="Open the older document to edit it">Edit</button></label>' +
    '<button id="cmpSwap" class="icon-btn" title="Swap old and new" aria-label="Swap old and new"></button>' +
    '<label class="cmp-doc new"><span>New</span><select id="cmpNew"></select>' +
      '<button type="button" data-edit="b" title="Open the newer document to edit it">Edit</button></label>' +
  '</div>' +
  '<div class="cmp-body" id="cmpBody"></div>';
$('tree').after(cmpEl);

/* Compare is in the toolbar, since it is about two documents and not a view
   of the one below; a phone lists it in the ⋮ menu */
var openBtn = document.createElement('button');
openBtn.id = 'btnCompare';
openBtn.className = 'bordered hide-sm';
openBtn.title = 'Compare this document with another tab, a file or a paste';
openBtn.textContent = 'Compare';
$('chromeSlot').before(openBtn);

/* the diff's own controls take the tree bar while the comparison shows */
var treebar = document.querySelector('#treePane .treebar');
var cmpTools = document.createElement('span');
cmpTools.className = 'cmp-tools';
cmpTools.innerHTML =
  '<span class="summary" id="cmpSummary"></span>' +
  (opts.addMissing ? '<button type="button" id="cmpAdd" title="Add the keys only the older one has to the newer, with their values"></button>' : '') +
  '<span class="pos" id="cmpPos"></span>' +
  '<button id="cmpPrev" class="icon-btn" aria-label="Previous change"></button>' +
  '<button id="cmpNext" class="icon-btn" aria-label="Next change"></button>' +
  '<span class="seg" role="group" aria-label="Layout">' +
    '<button data-layout="unified" title="One column, like git diff">Unified</button>' +
    '<button data-layout="split" title="Before and after side by side">Split</button>' +
    '<button data-layout="tree" title="The structure, with each change marked where it happened">Structure</button>' +
  '</span>';
treebar.insertBefore(cmpTools, treebar.firstChild);
/* one level has no structure to show */
if (flat) cmpTools.querySelector('[data-layout="tree"]').remove();

var keyText = function (k) { return LintApp.kbd(k).replace(/<\/?kbd>/g, ''); };
$('cmpPrev').title = 'Previous change (' + keyText('mod+shift+g') + ')';
$('cmpNext').title = 'Next change (' + keyText('mod+g') + ')';
$('cmpPrev').innerHTML = I('<path d="M6 15l6-6 6 6"/>');
$('cmpNext').innerHTML = I('<path d="M6 9l6 6 6-6"/>');
$('cmpSwap').innerHTML = I('<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>');

/* side by side where there is room for it, until the reader picks a layout */
var LAYOUT_KEY = 'lintuz-compare-layout';
var layout = null;
try { layout = localStorage.getItem(LAYOUT_KEY); } catch (e) {}
if (!/^(unified|split|tree)$/.test(layout) || (flat && layout === 'tree')) layout = window.innerWidth >= 1000 ? 'split' : 'unified';

var pair = { a: null, b: null };   // tab ids: the older document and the newer
var only = null;       // 'chg' | 'add' | 'del': the one kind of change shown
var root = null;       // the diff tree
var changes = [];      // its change nodes, in order
var lines = [];        // the tree as lines, for unified and split
var changeIdx = -1;
var cmpTimer = null;

function showEmpty(title, body, err) {
  $('cmpBody').innerHTML = LintApp.emptyState({ title: title, body: body });
  $('cmpBody').firstChild.classList.toggle('err', !!err);
  $('cmpSummary').textContent = '';
  $('cmpPos').textContent = '';
  $('pathBox').textContent = '';
  /* no changes to step through or lay out */
  cmpTools.classList.add('idle');
  only = null;
  filterTree();
  root = null; changes = []; lines = []; changeIdx = -1;
}

/* the side still without a document, if any */
function missing() { return pair.a === null ? 'a' : pair.b === null ? 'b' : null; }

/* a side whose document was closed is to be chosen again */
function dropClosed() {
  var ids = app.docs.list().map(function (d) { return d.id; }), lost = false;
  ['a', 'b'].forEach(function (s) { if (pair[s] !== null && ids.indexOf(pair[s]) < 0) { pair[s] = null; lost = true; } });
  return lost;
}

/* The pair kept from last time if the open tab is part of it; otherwise two
   tabs in their order, or the open tab against one still to be chosen. A
   document others are held against is the older either way. */
function choosePair() {
  dropClosed();
  var list = app.docs.list(), ids = list.map(function (d) { return d.id; });
  var here = list.filter(function (d) { return d.active; })[0];
  if (!here || (missing() === null && (here.id === pair.a || here.id === pair.b))) return;
  var older = opts.isOlder || function () { return false; };
  pair.a = list.length === 2 ? ids[0] : here.id;
  pair.b = list.length === 2 ? ids[1] : null;
  if (list.length === 2 ? !older(list[0].label) && older(list[1].label) : opts.isOlder && !older(here.label)) {
    pair = { a: pair.b, b: pair.a };
  }
}

function paintPair() {
  var list = app.docs.list();
  [['a', 'cmpA'], ['b', 'cmpNew']].forEach(function (s) {
    $(s[1]).innerHTML = '<option value="">Paste or open another…</option>' + list.map(function (d) {
      return '<option value="' + d.id + '"' + (d.id === pair[s[0]] ? ' selected' : '') + '>' + esc(d.label) + '</option>';
    }).join('');
  });
  $('cmpSwap').disabled = missing() !== null;
  app.docs.draw();
  cmpEl.querySelectorAll('[data-edit]').forEach(function (b) { b.hidden = pair[b.dataset.edit] === null; });
}

/* out of the comparison and into one document's text, wherever it is hidden;
   Compare comes back to the same pair */
function editDoc(id) {
  app.docs.show(id);
  if (document.body.classList.contains('editor-folded')) $('editorRail').click();
  $('tabText').click();
  app.editor.input.focus();
}
cmpEl.querySelector('.cmp-head').addEventListener('click', function (e) {
  var b = e.target.closest('[data-edit]');
  if (b) { e.preventDefault(); editDoc(pair[b.dataset.edit]); }
});

function setSide(side, id) {
  var other = side === 'a' ? 'b' : 'a';
  /* picking the other side's document trades places with it */
  if (id !== null && id === pair[other]) pair[other] = pair[side];
  pair[side] = id;
  runCompare();
}

/* one side has no document yet: the other tabs, a place to paste, a file */
function showChooser(side) {
  var other = pair[side === 'a' ? 'b' : 'a'], list = app.docs.list();
  var fixed = list.filter(function (d) { return d.id === other; })[0];
  var rest = list.filter(function (d) { return d.id !== other; });
  var word = side === 'a' ? 'older' : 'newer';
  showEmpty(fixed ? 'Compare ' + esc(fixed.label) + ' with…' : 'Choose the ' + word + ' ' + label, '');
  $('cmpBody').firstChild.insertAdjacentHTML('beforeend',
    (rest.length ? '<p class="cmp-label">Open tabs</p><div class="cmp-tabs">' + rest.map(function (d) {
      return '<button type="button" class="bordered" data-pick="' + d.id + '">' + esc(d.label) + '</button>';
    }).join('') + '</div><p class="cmp-label">Or paste it</p>' : '') +
    '<textarea id="cmpPaste" spellcheck="false" autocapitalize="off" autocomplete="off" ' +
      'aria-label="The ' + word + ' ' + label + '" placeholder="Paste ' + (side === 'a' && opts.olderName || 'the ' + word + ' ' + label) + ' here"></textarea>' +
    '<div class="empty-actions"><button type="button" class="bordered" data-file>Open a file</button>' +
      '<button type="button" class="primary" id="cmpGo" hidden>Compare</button></div>' +
    '<p class="cmp-note">What you paste or open gets its own tab. ' + (flat ? 'Comments, order and quotes are ignored.'
      : 'Key order and formatting are ignored, and records are matched by <code>id</code>.') + '</p>');
  var box = $('cmpPaste');
  var go = function () { if (box.value.trim()) setSide(side, app.docs.paste(box.value)); };
  box.addEventListener('input', function (e) {
    if (e.inputType === 'insertFromPaste') go();
    else $('cmpGo').hidden = !box.value.trim();
  });
  $('cmpGo').addEventListener('click', go);
  box.focus();
}

function runCompare() {
  clearTimeout(cmpTimer);
  cmpTimer = null;
  paintPair();
  var side = missing();
  if (side) { showChooser(side); return; }

  var ta = app.docs.text(pair.a), tb = app.docs.text(pair.b);
  var ra = parse(ta), rb = parse(tb);
  if (!ra.ok || !rb.ok) {
    var r = !ra.ok ? ra : rb, id = !ra.ok ? pair.a : pair.b;
    var doc = app.docs.list().filter(function (d) { return d.id === id; })[0];
    showEmpty(esc(doc.label) + ' is not valid ' + label, esc(r.message) + (r.line ? ', line ' + r.line + ', column ' + r.col : ''), true);
    $('cmpBody').firstChild.insertAdjacentHTML('beforeend',
      '<div class="empty-actions"><button type="button" class="bordered" data-show="' + id + '">Open it to fix</button></div>');
    return;
  }

  root = diffTree(toValue(ra), toValue(rb), undefined, []);
  changes = collectChanges(root);
  if (!changes.length) {
    showEmpty('No differences',
      'The two documents hold the same data' +
      (ta.trim() === tb.trim() ? '.' : flat ? ' — they differ only in comments, quotes or order.' : ' — they differ only in formatting or key order.'));
    return;
  }
  lines = toLines(root);
  if (only && !shownChanges().length) only = null;
  cmpTools.classList.remove('idle');
  paintSummary();
  paint();
  gotoChange(0, false);
}

function paintSummary() {
  var n = { chg: 0, add: 0, del: 0 };
  changes.forEach(function (c) { n[c.k]++; });
  $('cmpSummary').innerHTML = [['chg', '~', 'changed'], ['add', '+', 'added'], ['del', '−', 'removed']].filter(function (s) {
    return n[s[0]];
  }).map(function (s) {
    return '<button type="button" data-only="' + s[0] + '" aria-label="' + n[s[0]] + ' ' + s[2] + '" aria-pressed="' + (only === s[0]) + '" title="Show only what was ' + s[2] + '">' +
      '<b class="n-' + s[0] + '">' + s[1] + LintApp.fmtNum(n[s[0]]) + '</b><span class="w"> ' + s[2] + '</span></button>';
  }).join('');
  if (opts.addMissing) {
    $('cmpAdd').hidden = !n.del;
    $('cmpAdd').textContent = 'Add ' + LintApp.fmtNum(n.del) + ' missing';
  }
}

/* ---------- one kind of change at a time ---------- */
function shownChanges() { return changes.filter(function (c) { return !only || c.k === only; }); }
function hiddenLine(l) { return l.ci >= 0 && only && changes[l.ci].k !== only; }
function filterTree() { if (only) $('cmpBody').dataset.only = only; else delete $('cmpBody').dataset.only; }

if (opts.addMissing) $('cmpAdd').addEventListener('click', function () {
  var keys = changes.filter(function (c) { return c.k === 'del'; }).map(function (c) { return c.key; });
  var from = app.docs.list().filter(function (d) { return d.id === pair.a; })[0];
  editDoc(pair.b);
  opts.addMissing(keys, app.docs.text(from.id), from.label);
});

$('cmpSummary').addEventListener('click', function (e) {
  var b = e.target.closest('[data-only]');
  if (!b) return;
  var kind = b.dataset.only;
  only = only === kind ? null : kind;
  paintSummary();
  /* the button pressed was just redrawn; focus stays on it */
  $('cmpSummary').querySelector('[data-only="' + kind + '"]').focus();
  paint();
  gotoChange(changes.indexOf(shownChanges()[0]));
});

function paint(keepShown) {
  var body = $('cmpBody');
  body.classList.toggle('side-by-side', layout === 'split');
  body.classList.toggle('as-tree', layout === 'tree');
  filterTree();
  if (layout === 'tree') paintTree();
  else paintLines(keepShown);
}

/* ---------- unified and split ----------
   Every change plus a little context; the rest folds into a row that
   opens on click. */
var shown = null;
function computeShown() {
  shown = new Uint8Array(lines.length);
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].t === ' ' || hiddenLine(lines[i])) continue;
    for (var k = Math.max(0, i - CONTEXT); k < Math.min(lines.length, i + CONTEXT + 1); k++) {
      if (!hiddenLine(lines[k])) shown[k] = 1;
    }
  }
}

function rowHtml(l, i) {
  if (!l) return '<div class="d-row d-blank"><span class="d-sign"></span><span class="d-code"></span></div>';
  var cls = l.t === '+' ? ' d-add' : l.t === '-' ? ' d-del' : '';
  return '<div class="d-row' + cls + '" data-i="' + i + '"' + (l.ci >= 0 ? ' data-c="' + l.ci + '"' : '') + '>' +
    '<span class="d-sign">' + (l.t === ' ' ? '' : l.t === '-' ? '−' : '+') + '</span>' +
    '<span class="d-code" style="padding-left:' + (l.d * 2) + 'ch">' + l.html + '</span></div>';
}

function paintLines(keepShown) {
  if (!keepShown || !shown) computeShown();
  var html = '', rows = 0, capped = false;
  var i = 0, n = lines.length;
  while (i < n) {
    if (!shown[i]) {
      var s = i;
      var other = false;
      while (i < n && !shown[i]) { if (lines[i].t !== ' ') other = true; i++; }
      /* a single hidden line costs more to fold than to show */
      if (i - s === 1 && !other) { shown[s] = 1; i = s; continue; }
      html += '<button class="d-fold" data-from="' + s + '" data-to="' + i + '">⋯ ' +
        LintApp.fmtNum(i - s) + (other ? (i - s === 1 ? ' line' : ' lines') + ' with other changes' : ' unchanged lines') + '</button>';
      continue;
    }
    /* a visible stretch, headed by where its changes sit: the path of the
       one, or the nearest place that holds them all */
    var start = i, seen = [];
    while (i < n && shown[i] && rows + i - start < ROW_CAP) {
      /* changes are numbered in the order of their lines */
      if (lines[i].ci >= 0 && seen[seen.length - 1] !== lines[i].ci) seen.push(lines[i].ci);
      i++;
    }
    if (seen.length && !flat) {   /* a flat line names its own key */
      var at = pathText(seen.map(function (c) { return changes[c].path; }).reduce(sharedPath));
      html += '<div class="d-hunk" data-path="' + esc(at) + '" title="Click to copy the path">' + esc(at) +
        (seen.length > 1 ? '<span>' + LintApp.fmtNum(seen.length) + ' changes</span>' : '') + '</div>';
    }
    html += stretchHtml(start, i);
    rows += i - start;
    if (rows >= ROW_CAP && i < n) { capped = true; break; }
  }
  if (capped) {
    html += '<div class="d-notice">Stopped at ' + LintApp.fmtNum(ROW_CAP) +
      ' lines — these documents differ almost everywhere.</div>';
  }
  $('cmpBody').innerHTML = html;
}

function stretchHtml(from, to) {
  var html = '', i;
  if (layout !== 'split') {
    for (i = from; i < to; i++) html += rowHtml(lines[i], i);
    return html;
  }
  /* side by side: context on both sides, and a run of removals paired
     line for line with the additions that follow it */
  i = from;
  while (i < to) {
    if (lines[i].t === ' ') {
      html += '<div class="d-pair">' + rowHtml(lines[i], i) + rowHtml(lines[i], i) + '</div>';
      i++;
      continue;
    }
    var dels = [], adds = [];
    while (i < to && lines[i].t === '-') dels.push(i++);
    while (i < to && lines[i].t === '+') adds.push(i++);
    for (var k = 0; k < Math.max(dels.length, adds.length); k++) {
      html += '<div class="d-pair">' +
        (k < dels.length ? rowHtml(lines[dels[k]], dels[k]) : rowHtml(null)) +
        (k < adds.length ? rowHtml(lines[adds[k]], adds[k]) : rowHtml(null)) + '</div>';
    }
  }
  return html;
}

/* ---------- tree ----------
   The document's structure with each change marked where it happened.
   Branches holding changes open by default and say how many; everything
   unchanged stays closed and quiet. */
var TREE_FOLD = 3;           // unchanged siblings shown before they fold
var TREE_CHUNK = 500;
var nodeOf = new WeakMap();  // row element -> diff node

function sizeText(v) {
  var n = sizeOf(v);
  return Array.isArray(v) ? n + (n === 1 ? ' item' : ' items') : n + (n === 1 ? ' key' : ' keys');
}
function valueHtml(v) {
  if (isScalar(v)) return scalarHtml(v);
  return '<span class="badge">' + (Array.isArray(v) ? '[ … ]' : '{ … }') +
    '<span class="cnt">' + sizeText(v) + '</span></span>';
}
function keyLabelHtml(key) {
  if (key === undefined) return '';
  var text = typeof key === 'number' ? '[' + key + ']'
    : typeof key === 'object' ? '[' + key.id + '=' + JSON.stringify(key.v) + ']'
    : key;
  return '<span class="k' + (typeof key === 'string' ? '' : ' idx') + '">' + esc(text) + '</span>' +
    '<span class="colon">:</span>';
}

/* the children a node can open to: its diff, or — for a value that did not
   change, or arrived or left whole — the value's own members */
function treeKids(n) {
  if (n.k === 'mod') return n.kids;
  var v = n.v;
  if (n.k === 'chg' || isScalar(v)) return [];
  var arr = Array.isArray(v);
  return (arr ? v : Object.keys(v)).map(function (x, i) {
    var key = arr ? i : x;
    return { k: n.k, key: key, path: n.path.concat([key]), v: arr ? x : v[x] };
  });
}

function treeNode(n) {
  var node = document.createElement('div');
  node.className = 'node dt-' + n.k;
  var row = document.createElement('div');
  row.className = 'row';
  row.tabIndex = 0;
  if (n.ci !== undefined) row.dataset.c = n.ci;
  nodeOf.set(row, n);

  var kids = n.k === 'mod' ? n.kids.length : n.k === 'chg' || isScalar(n.v) ? 0 : sizeOf(n.v);
  var html = '<span class="caret' + (kids ? '' : ' leaf') + '"></span>';
  if (n.k === 'add' || n.k === 'del' || n.k === 'chg') {
    html += '<span class="dt-tag">' + (n.k === 'add' ? '+' : n.k === 'del' ? '−' : '~') + '</span>';
  }
  html += keyLabelHtml(n.key);
  if (n.k === 'mod') {
    html += '<span class="badge">' + (n.kind === 'arr' ? '[ … ]' : '{ … }') + '</span>' +
      '<span class="dt-count">' + n.count + (n.count === 1 ? ' change' : ' changes') + '</span>';
  } else if (n.k === 'chg') {
    if (isScalar(n.a) && isScalar(n.b)) {
      var m = markedPair(n.a, n.b);
      html += '<span class="dt-old">' + m[0] + '</span><span class="dt-arrow">→</span><span class="dt-new">' + m[1] + '</span>';
    } else {
      html += '<span class="dt-old">' + valueHtml(n.a) + '</span><span class="dt-arrow">→</span><span class="dt-new">' + valueHtml(n.b) + '</span>';
    }
  } else {
    html += valueHtml(n.v);
  }
  row.innerHTML = html;
  node.appendChild(row);
  if (n.k === 'mod') openTreeNode(node, true);
  return node;
}

function openTreeNode(node, open) {
  var row = node.querySelector(':scope > .row');
  var n = nodeOf.get(row);
  if (!n) return;
  if (open && !node.dataset.loaded) {
    node.dataset.loaded = '1';
    var box = document.createElement('div');
    box.className = 'children';
    fillKids(box, treeKids(n), 0);
    node.appendChild(box);
  }
  node.classList.toggle('open', open);
}

/* long runs of unchanged siblings fold, so a single edit in a thousand-item
   list is not buried */
function fillKids(box, kids, from) {
  var i = from, end = Math.min(kids.length, from + TREE_CHUNK);
  while (i < end) {
    if (kids[i].k === 'same') {
      var s = i;
      while (i < kids.length && kids[i].k === 'same') i++;
      if (i - s > TREE_FOLD) {
        var fold = document.createElement('button');
        fold.className = 'more-btn';
        fold.textContent = '⋯ ' + LintApp.fmtNum(i - s) + ' unchanged';
        (function (list) {
          fold.addEventListener('click', function (e) {
            e.stopPropagation();
            var frag = document.createElement('div');
            list.forEach(function (c) { frag.appendChild(treeNode(c)); });
            fold.replaceWith.apply(fold, Array.prototype.slice.call(frag.childNodes));
          });
        })(kids.slice(s, i));
        box.appendChild(fold);
      } else {
        for (var k = s; k < i; k++) box.appendChild(treeNode(kids[k]));
      }
      continue;
    }
    box.appendChild(treeNode(kids[i++]));
  }
  if (i < kids.length) {
    var more = document.createElement('button');
    more.className = 'more-btn';
    more.textContent = 'Show ' + Math.min(TREE_CHUNK, kids.length - i) + ' more (' + (kids.length - i) + ' left)';
    more.addEventListener('click', function (e) {
      e.stopPropagation();
      more.remove();
      fillKids(box, kids, i);
    });
    box.appendChild(more);
  }
}

function paintTree() {
  var body = $('cmpBody');
  body.innerHTML = '';
  var wrap = document.createElement('div');
  wrap.className = 'dt';
  wrap.appendChild(treeNode(root));
  body.appendChild(wrap);
}

/* ---------- stepping through changes ---------- */
function gotoChange(i, scroll) {
  if (!changes.length) return;
  changeIdx = (i + changes.length) % changes.length;
  var body = $('cmpBody');
  body.querySelectorAll('.d-current').forEach(function (r) { r.classList.remove('d-current'); });
  var rows = body.querySelectorAll('[data-c="' + changeIdx + '"]');
  if (layout === 'tree' && rows.length) {
    /* reopen anything the reader closed on the way — and the change's own
       node, so arriving at an added record shows what was added */
    for (var p = rows[0].parentElement; p && p !== body; p = p.parentElement) {
      if (p.classList.contains('node') && !p.classList.contains('open')) openTreeNode(p, true);
    }
  }
  rows.forEach(function (r) { r.classList.add('d-current'); });
  var list = shownChanges();
  $('cmpPos').textContent = (list.indexOf(changes[changeIdx]) + 1) + ' / ' + list.length;
  $('pathBox').textContent = pathText(changes[changeIdx].path);
  if (scroll !== false && rows.length) rows[0].scrollIntoView({ block: 'center' });
}

/* the next change of the kind shown, or the one before */
function stepChange(dir) {
  var list = shownChanges();
  if (list.length) gotoChange(changes.indexOf(list[(list.indexOf(changes[changeIdx]) + dir + list.length) % list.length]));
}

$('cmpBody').addEventListener('click', function (e) {
  var act = e.target.closest('[data-pick], [data-file], [data-show]');
  if (act) {
    if (act.dataset.pick) setSide(missing(), +act.dataset.pick);
    else if (act.dataset.show) editDoc(+act.dataset.show);
    else $('fileInput').click();
    return;
  }
  var fold = e.target.closest('.d-fold');
  if (fold) {
    /* open the fold a thousand lines at a time */
    var from = +fold.dataset.from, to = +fold.dataset.to;
    for (var i = from; i < Math.min(to, from + 1000); i++) shown[i] = 1;
    var keep = $('cmpBody').scrollTop;
    repaintKeepingShown();
    $('cmpBody').scrollTop = keep;
    return;
  }
  var hunk = e.target.closest('.d-hunk');
  if (hunk) { LintApp.copy(hunk.dataset.path, 'Path'); return; }
  var line = e.target.closest('.d-row[data-i]');
  if (line) { $('pathBox').textContent = pathText(lines[+line.dataset.i].path); return; }
  var row = e.target.closest('.dt .row');
  if (row) {
    var n = nodeOf.get(row);
    if (n) $('pathBox').textContent = pathText(n.path);
    var node = row.parentElement;
    if (!row.querySelector('.caret.leaf')) openTreeNode(node, !node.classList.contains('open'));
  }
});

/* repaint without folding back what the reader opened */
function repaintKeepingShown() {
  paint(true);
  if (changeIdx >= 0) gotoChange(changeIdx, false);
}

function scheduleCompare() {
  clearTimeout(cmpTimer);
  cmpTimer = setTimeout(runCompare, 250);
}
[['a', 'cmpA'], ['b', 'cmpNew']].forEach(function (s) {
  $(s[1]).addEventListener('change', function (e) { setSide(s[0], e.target.value ? +e.target.value : null); });
});

function setLayout(next) {
  var from = layout;
  layout = next;
  cmpTools.querySelectorAll('[data-layout]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(b.dataset.layout === next));
  });
  if (!changes.length) return;
  /* the line folds survive a switch between the two line views */
  paint(from !== 'tree' && next !== 'tree');
  if (changeIdx >= 0) gotoChange(changeIdx);
}
setLayout(layout);
cmpTools.querySelectorAll('[data-layout]').forEach(function (b) {
  b.addEventListener('click', function () {
    try { localStorage.setItem(LAYOUT_KEY, b.dataset.layout); } catch (e) {}
    setLayout(b.dataset.layout);
  });
});
$('cmpPrev').addEventListener('click', function () { stepChange(-1); });
$('cmpNext').addEventListener('click', function () { stepChange(1); });
$('cmpSwap').addEventListener('click', function () {
  pair = { a: pair.b, b: pair.a };
  runCompare();
});

/* ---------- Tree | Compare ---------- */
function comparing() { return document.body.classList.contains('comparing'); }

/* the document in the editor changed under the diff (Format, say) */
function onEditorChanged() {
  if (!app.editor.getValue().trim()) show(false);
  else scheduleCompare();
}

/* a file that arrives while comparing takes the side without a document,
   or replaces the newer one */
app.docs.take = function (name, text) {
  if (!comparing() || !text.trim()) return false;
  setSide(missing() || 'b', app.docs.add(name, text));
  return true;
};
/* picking a document's tab leaves the comparison's open behind it */
app.docs.changed = function (shown) {
  if (!opened) return;
  if (!app.docs.list().length) { close(); return; }
  if (shown) { show(false); return; }
  var lost = dropClosed();
  if (!comparing()) { if (lost) app.docs.draw(); }
  else if (lost) runCompare();
  else paintPair();
};

/* ---------- the comparison's tab ---------- */
var opened = false;
app.docs.extra = function () {
  if (!opened) return null;
  var name = function (id) {
    var d = app.docs.list().filter(function (d) { return d.id === id; })[0];
    return d ? d.label : '…';
  };
  var label = name(pair.a) + ' ↔ ' + name(pair.b);
  return { label: label, title: 'Compare ' + label, on: comparing() };
};
app.docs.extraPick = function (closing) { if (closing) close(); else show(true); };

function show(on) {
  if (on) {
    opened = true;
    /* over a new, empty tab: a document goes back under it first */
    var list = app.docs.list();
    if (!list.some(function (d) { return d.active; })) app.docs.show(pair.a === null ? list[0].id : pair.a);
  }
  document.body.classList.toggle('comparing', on);
  openBtn.setAttribute('aria-pressed', String(on));
  if (on) runCompare();
  else {
    $('pathBox').textContent = '';
    app.docs.draw();
  }
}
function close() { opened = false; show(false); }

openBtn.addEventListener('click', function () {
  if (comparing()) { show(false); return; }
  if (!app.docs.list().length) { LintApp.toast('Open or paste a document first'); return; }
  choosePair();
  show(true);
});

/* while comparing, ⌘G and F3 walk changes — ahead of the tree's own */
window.addEventListener('keydown', function (e) {
  if (!comparing()) return;
  var mod = e.ctrlKey || e.metaKey;
  if ((mod && (e.key === 'g' || e.key === 'G')) || e.key === 'F3') {
    e.preventDefault();
    e.stopPropagation();
    if (cmpTimer !== null) { clearTimeout(cmpTimer); runCompare(); }
    stepChange(e.shiftKey ? -1 : 1);
  } else if (mod && (e.key === 'f' || e.key === 'F')) {
    /* search belongs to a document: go back to it, and let the shortcut through */
    show(false);
  } else if (e.key === 'Escape' && !document.querySelector('.menu.open') &&
             !e.target.closest('dialog, [role="dialog"]')) {
    show(false);
  }
}, true);

if (LintApp.shortcuts) {
  LintApp.shortcuts([{ title: 'Compare', items: [
    { keys: ['mod+g', 'f3'], label: 'Next change' },
    { keys: ['mod+shift+g', 'shift+f3'], label: 'Previous change' },
    { keys: ['esc'], label: 'Back to the document' }
  ] }]);
}

return { comparing: comparing, onEditorChanged: onEditorChanged };
}

global.LintCompare = { mount: mount };
})(window);
