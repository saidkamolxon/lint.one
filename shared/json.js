/* ==========================================================================
   lint.one — JSON as text
   JSON.parse answers "is it valid", but it rounds a 19-digit id, keeps only
   the last of two equal keys, and in Chrome names many errors without saying
   where they are. These read the text itself.
     parse(text)   JSON.parse, with a number it would round kept as an Exact
     scan(text)    { error: {pos, message} | null, notes: [{pos, message, kind}] }
     exact(raw)    one number as written: an Exact if a double would round it
     layout(text)  valid JSON, two spaces a level; layout(text, true), minified
   ========================================================================== */
(function (global) {
'use strict';

/* A number a double cannot hold, as it was written. It prints as itself and
   JSON.stringify writes it back digit for digit. */
function Exact(raw) { this.raw = raw; }
Exact.prototype.toString = function () { return this.raw; };
Exact.prototype.toJSON = function () { return JSON.rawJSON(this.raw); };
var CAN = typeof JSON.rawJSON === 'function';

/* the digits that matter and the power of ten: 1.50, 15e-1 and 1.5 agree */
function digits(s) {
  var m = /^-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!m) return s;
  var d = m[1] + (m[2] || ''), exp = Number(m[3] || 0) - (m[2] || '').length;
  var t = d.replace(/0+$/, '');
  if (!/[1-9]/.test(t)) return '0';
  return t.replace(/^0+/, '') + 'e' + (exp + d.length - t.length);
}
function rounds(raw) {
  return (raw.length > 15 || /e/i.test(raw)) && digits(raw) !== digits(String(Number(raw)));
}

/* a number as written, kept as an Exact when a double would round it */
function exact(raw) { return CAN && rounds(raw) ? new Exact(raw) : Number(raw); }

/* only a text with such a number in sight pays for the slower parse */
var LONG = /[\d.]{16}|\d[eE][+-]?\d{2}/;
function parse(text) {
  if (!CAN || !LONG.test(text)) return JSON.parse(text);
  return JSON.parse(text, function (key, value, ctx) {
    return typeof value === 'number' && ctx && ctx.source ? exact(ctx.source) : value;
  });
}

var NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
var STR = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
var WORD = /[^\s,:{}\[\]"]+/y;
var SPACE = /[ \t\n\r]*/y;

function scan(text) {
  var i = 0, n = text.length, notes = [], stack = [], top = null;
  /* what may come next: a value, a value or ], a key, a key or }, or what follows a value */
  var want = 'value';

  function take(re) {
    re.lastIndex = i;
    var m = re.exec(text);
    if (!m) return null;
    i = re.lastIndex;
    return m[0];
  }
  function fail(message, pos) { return { error: { pos: pos === undefined ? i : pos, message: message }, notes: notes }; }
  function wrong(expected) {
    if (i >= n) return fail('The document ends early: expected ' + expected);
    var two = text.substr(i, 2);
    if (two === '//' || two === '/*') return fail('Comments are not allowed in JSON');
    if (text[i] === "'") return fail('Strings and keys need double quotes, not single');
    if (text[i] === '"') return badString();
    var at = i, w = take(WORD);
    i = at;
    return fail('Expected ' + expected + ', found ' + (w ? w.slice(0, 24) : text[i]));
  }
  /* a string that did not match: find what is wrong inside it */
  function badString() {
    for (var j = i + 1; j < n; j++) {
      var c = text[j];
      if (c === '"') break;
      if (c === '\n' || c === '\r') return fail('This string is not closed on its line');
      if (c < ' ') return fail('A tab or control character in a string must be escaped', j);
      if (c === '\\') {
        if (!/^(?:["\\\/bfnrt]|u[0-9a-fA-F]{4})/.test(text.substr(j + 1, 5))) return fail('Not a valid escape: ' + text.substr(j, 2), j);
        j++;
      }
    }
    return fail('This string is not closed');
  }

  for (;;) {
    take(SPACE);
    var c = text[i], at = i;

    if (want === 'after') {
      if (!top) return i >= n ? { error: null, notes: notes } : fail('Unexpected text after the end of the document');
      if (c === ',') { i++; want = top.keys ? 'key' : 'value'; top.comma = at; }
      else if (c === (top.keys ? '}' : ']')) { i++; stack.pop(); top = stack[stack.length - 1] || null; }
      else return wrong(top.keys ? 'a comma or }' : 'a comma or ]');
      continue;
    }

    if (want === 'key' || want === 'key or }') {
      if (c === '}') {
        if (want === 'key') return fail('A comma after the last item is not allowed', top.comma);
        i++; stack.pop(); top = stack[stack.length - 1] || null; want = 'after';
        continue;
      }
      var k = c === '"' ? take(STR) : null;
      if (k === null) return wrong('a key in double quotes');
      var key = k.indexOf('\\') < 0 ? k.slice(1, -1) : JSON.parse(k);
      if (top.keys.has(key)) notes.push({ pos: at, kind: 'repeat', message: 'The key ' + k.slice(0, 60) + ' is repeated: most programs keep only the last one' });
      else top.keys.add(key);
      take(SPACE);
      if (text[i] !== ':') return wrong('a colon');
      i++;
      want = 'value';
      continue;
    }

    /* a value */
    if (c === '{' || c === '[') {
      i++;
      top = { keys: c === '{' ? new Set() : null, comma: 0 };
      stack.push(top);
      want = c === '{' ? 'key or }' : 'value or ]';
      continue;
    }
    if (c === ']' && top && !top.keys) {
      if (want === 'value') return fail('A comma after the last item is not allowed', top.comma);
      i++; stack.pop(); top = stack[stack.length - 1] || null; want = 'after';
      continue;
    }
    if (c === '"') {
      if (take(STR) === null) return badString();
    } else {
      var w = take(WORD);
      if (w !== 'true' && w !== 'false' && w !== 'null') {
        i = at;
        var num = take(NUM);
        if (num === null || num !== w) { i = at; return wrong('a value'); }
        if (rounds(num)) notes.push({ pos: at, kind: 'round', message: num.slice(0, 40) + ' does not fit a double: JavaScript and many other programs round it' });
      }
    }
    want = 'after';
  }
}

/* Lays valid JSON out by moving whitespace alone: every number, string and
   key stays exactly as written, so 1.50 is not 1.5 and no id is rounded. */
function layout(text, minify) {
  var out = '', depth = 0, n = text.length;
  var at = function (d) { return minify ? '' : '\n' + '  '.repeat(d); };
  for (var i = 0; i < n; i++) {
    var c = text[i];
    if (c === '"') {
      var j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      continue;
    } else if (c === '{' || c === '[') {
      var k = i + 1;
      while (k < n && /\s/.test(text[k])) k++;
      if (text[k] === (c === '{' ? '}' : ']')) { out += c + text[k]; i = k; continue; }
      out += c + at(++depth);
    } else if (c === '}' || c === ']') {
      out += at(--depth) + c;
    } else if (c === ',') {
      out += ',' + at(depth);
    } else if (c === ':') {
      out += minify ? ':' : ': ';
    } else {
      out += c;
    }
  }
  return out;
}

global.LintJSON = { parse: parse, scan: scan, layout: layout, exact: exact, Exact: Exact };
})(globalThis);
