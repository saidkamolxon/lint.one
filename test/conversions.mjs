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

console.log('conversions: all passed');
