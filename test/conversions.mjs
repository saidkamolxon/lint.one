/* Conversions and Format must not change or lose data. Runs the functions out
   of the real pages, with no browser and nothing to install: npm test
   The parts that need a DOM (XML to JSON) are in none of these. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
/* the source between two marks, which must both be there */
function between(text, from, to) {
  const a = text.indexOf(from), b = text.indexOf(to, a);
  assert(a !== -1 && b !== -1, `not found: ${from} … ${to}`);
  return text.slice(a, b);
}
const world = vm.createContext({ console });
world.self = world.window = world.globalThis = world;
const run = (code) => vm.runInContext(code, world);

run(read('shared/json.js'));
run(read('yaml/public/js-yaml.min.js'));
run(read('yaml/public/vendor/yaml-2.9.1.min.js'));
const yaml = read('yaml/public/index.html');
run(between(yaml, 'var Exact = ', 'function parse(text)') + between(yaml, 'function formatYaml', "document.getElementById('btnFormat')"));
const csv = read('csv/public/index.html');
run(between(csv, 'function isNumeric', 'function columnType') + between(csv, 'function colName', '/* ====') +
  between(csv, 'function toRecords', "document.getElementById('btnToJson')"));
const xml = read('xml/public/index.html');
run(between(xml, 'var PIECE = ', '/* Elements as keys'));

const call = (fn, ...args) => { world.args = args; return run(`${fn}(...args)`); };
const plain = (v) => JSON.parse(JSON.stringify(v));

/* ---------- YAML ---------- */
const yamlJson = (t) => { world.t = t; return run('JSON.stringify(jsyaml.load(t, READ))'); };
assert.equal(yamlJson('id: 12345678901234567890'), '{"id":12345678901234567890}');
assert.equal(yamlJson('id: +00012345678901234567890'), '{"id":12345678901234567890}');
assert.equal(yamlJson('f: 0.12345678901234567890123'), '{"f":0.12345678901234567890123}');
assert.equal(yamlJson('a: 1.10\nb: 9007199254740991\nc: "12345678901234567890"'), '{"a":1.1,"b":9007199254740991,"c":"12345678901234567890"}');
assert.equal(yamlJson('base: &b {a: 1, c: 0}\nuse:\n  <<: *b\n  c: 2'), '{"base":{"a":1,"c":0},"use":{"a":1,"c":2}}');
world.t = '{"id": 12345678901234567890, "f": 0.12345678901234567890123, "s": "12345678901234567890"}';
assert.equal(run('jsyaml.dump(LintJSON.parse(t), WRITE)'), "id: 12345678901234567890\nf: 0.12345678901234567890123\ns: '12345678901234567890'\n");

assert.equal(call('formatYaml', '# top\na:   1   # why\nb:\n    - x\n    - 0644\n    - 1.10\nn:\nh: 0x1F\nid: 12345678901234567890\nr: !Ref Env\nk: &z {q: "yes"}\nu:\n    <<: *z\n'),
  '# top\na: 1 # why\nb:\n  - x\n  - 0644\n  - 1.10\nn:\nh: 0x1F\nid: 12345678901234567890\nr: !Ref Env\nk: &z {q: "yes"}\nu:\n  <<: *z\n');
assert.equal(call('formatYaml', 'a: 1\n---\n# two\nb: 2\n'), 'a: 1\n---\n# two\nb: 2\n');
assert.equal(call('formatYaml', '# only a comment\n'), '# only a comment\n');
const block = 'run: |\n    # not a comment\n    echo hi\n\nlong: ' + 'word '.repeat(60).trim() + '\n';
world.t = block;
assert.equal(run('JSON.stringify(jsyaml.load(formatYaml(t), READ)) === JSON.stringify(jsyaml.load(t, READ))'), true);

/* ---------- CSV ---------- */
const records = (rows) => plain(call('toRecords', rows));
assert.deepEqual(records([['zip', 'n'], ['00501', '1'], ['10001', '2.5']]), [{ zip: '00501', n: 1 }, { zip: '10001', n: 2.5 }]);
assert.deepEqual(records([['id'], ['12345678901234567890'], ['7']]), [{ id: '12345678901234567890' }, { id: '7' }]);
assert.deepEqual(records([['id', 'id', ''], ['1', '2', '3']]), [{ id: 1, id_2: 2, C: 3 }]);
assert.deepEqual(records([['id', 'id', 'id_2'], ['1', '2', '3']]), [{ id: 1, id_3: 2, id_2: 3 }]);
assert.deepEqual(records([['a'], ['1', 'x'], ['-0.5']]), [{ a: 1, B: 'x' }, { a: -0.5, B: null }]);

/* ---------- XML ---------- */
const lay = (t) => call('layXml', t), min = (t) => call('layXml', t, true);
const mixed = '<p>Hello <b>big</b> <i>x</i> world<!-- c --><![CDATA[<raw>  </raw>]]></p>';
assert.equal(lay(mixed), mixed);
assert.equal(min(mixed), mixed);
assert.equal(lay('<?xml version="1.0"?>\n<a><b x="1>2"/><c> t </c><d></d>\n\n<e><f/></e></a>'),
  '<?xml version="1.0"?>\n<a>\n  <b x="1>2"/>\n  <c> t </c>\n  <d></d>\n  <e>\n    <f/>\n  </e>\n</a>');
assert.equal(min('<a>\n  <b> </b>\n  <!-- > < -->\n  <c/>\n</a>\n'), '<a><b> </b><!-- > < --><c/></a>');
assert.equal(lay('<a xml:space="preserve"> <b/> </a>'), '<a xml:space="preserve"> <b/> </a>');
assert.equal(lay('<!DOCTYPE a [<!ENTITY e "]>"> <!-- it\'s -->]><a><b>&e;</b></a>'), '<!DOCTYPE a [<!ENTITY e "]>"> <!-- it\'s -->]>\n<a>\n  <b>&e;</b>\n</a>');
for (const t of ['<a><b><c>1</c></b><b/></a>', mixed]) assert.equal(lay(lay(t)), lay(t));

/* ---------- a program's own YAML tags ---------- */
assert.equal(yamlJson('a: !Ref Env\nb: !GetAtt B.Arn.x\nc: !Join ["-", [!Ref X, y]]\nd: !reference [.s, script]\ne: !vault {k: v}'),
  '{"a":{"Ref":"Env"},"b":{"Fn::GetAtt":["B","Arn.x"]},"c":{"Fn::Join":["-",[{"Ref":"X"},"y"]]},"d":{"!reference":[".s","script"]},"e":{"!vault":{"k":"v"}}}');
assert.throws(() => yamlJson('a: !!python/object x'));

/* ---------- JSON with comments, and what is nearly JSON ---------- */
const jsonc = '// top\n{\n"a": 1, // why\n  /* b */\n  "b": ["//x", 2,], "c": {} // end\n}\n';
assert.deepEqual(JSON.parse(call('LintJSON.strip', jsonc)), { a: 1, b: ['//x', 2], c: {} });
assert.equal(call('LintJSON.strip', jsonc).length, jsonc.length);
assert.equal(call('LintJSON.layout', jsonc), '// top\n{\n  "a": 1, // why\n  /* b */\n  "b": [\n    "//x",\n    2,\n  ],\n  "c": {} // end\n}');
assert.equal(call('LintJSON.layout', '{"a":[1,{}],"b":"x"}'), '{\n  "a": [\n    1,\n    {}\n  ],\n  "b": "x"\n}');
const fix = (t) => { const r = call('LintJSON.repair', t); return r && JSON.stringify(JSON.parse(r.text)); };
assert.equal(fix("{a: 'it\\'s \"x\"', b: [1,2,], /* c */ c: None, d: True}"), '{"a":"it\'s \\"x\\"","b":[1,2],"c":null,"d":true}');
assert.equal(fix('{"a": 1\n "b": 2}'), '{"a":1,"b":2}');
assert.equal(fix('{"u": "http://x/*y*/", }'), '{"u":"http://x/*y*/"}');
for (const t of ['{"a": NaN}', '{"a": [1, 2', '{"a": "cut', 'hello world', "{'a': 'it's'}"]) assert.equal(fix(t), null, t);

/* ---------- encodings ---------- */
world.TextDecoder = TextDecoder; world.Uint8Array = Uint8Array;
run(between(read('shared/app.js'), 'function encodingOf', '/* ---------- landing page -> tool'));
const enc = (b) => call('encodingOf', new Uint8Array(b));
const cp1251 = (s) => [...s].map((c) => c.charCodeAt(0) < 128 ? c.charCodeAt(0) : c.charCodeAt(0) - 0x350);
assert.equal(enc(cp1251('имя;город')), 'windows-1251');
assert.equal(enc(Buffer.from('caf\xe9 na\xefve', 'latin1')), 'windows-1252');
assert.equal(enc(Buffer.from('имя;город')), 'utf-8');
assert.equal(enc(Buffer.from('имя;город').subarray(0, 5)), 'utf-8');
assert.equal(enc(Buffer.concat([Buffer.from('имя;город'), Buffer.from([0xff])])), 'utf-8');
assert.equal(enc(Buffer.from('\ufeffa', 'utf16le')), 'utf-16le');
assert.equal(enc(Buffer.concat([Buffer.from('<?xml version="1.0" encoding="koi8-r"?><a>'), Buffer.from([0xc1])])), 'koi8-r');

/* ---------- LOG: a span of time ---------- */
const log = read('log/public/index.html');
run(between(log, 'function parseQuery', '/* The filter works on events'));
const within = (line, q) => { const p = call('parseQuery', q); return call('inTime', line, p.from, p.to); };
const at = '2026-09-14T09:45:59.120Z INFO x';
assert.equal(within(at, 'from:09:31 to:09:45'), true);
assert.equal(within(at, 'from:9:46'), false);
assert.equal(within(at, 'to:09:45:58'), false);
assert.equal(within(at, 'from:2026-09-14T09:45 to:2026-09-14'), true);
assert.equal(within(at, 'to:2026-09-13'), false);
assert.equal(within('[10:00:00,5 WRN] y', 'from:10 to:10:00'), true);
assert.equal(within('127.0.0.1 [10/Oct/2026:13:55:36 +0000] "GET"', 'from:13:55 to:13:56'), true);
assert.equal(within('no time here', 'from:09:31'), null);
assert.deepEqual(plain(call('parseQuery', 'boom from:nowhere -x')), { inc: ['boom', 'from:nowhere'], exc: ['x'], from: '', to: '' });

/* ---------- HAR cut short ---------- */
run(between(read('har/public/worker.js'), 'function salvage', 'async function open'));
const har = JSON.stringify({ log: { version: '1.2', entries: [{ a: '}]\\"' }, { b: ['\\\\'] }, { c: 1 }] } });
assert.equal(call('salvage', har.slice(0, har.indexOf('"c"'))).log.entries.length, 2);
assert.equal(call('salvage', har.slice(0, 20)), null);
assert.equal(call('salvage', 'nonsense'), null);

console.log('conversions: all passed');
