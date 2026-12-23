/* Which tool reads a file extension. The one table: the landing page routes
   a dropped file by it, the site worker redirects /yml to /yaml by it, and
   the extension opens links by it. A plain script, so a page, a service
   worker (importScripts) and a module (import) can all load it. */
globalThis.LINT_EXT = {
  json: 'json', geojson: 'json', jsonc: 'json',
  /* one record per line: a log, until a look inside says it is data */
  jsonl: 'log', ndjson: 'log',
  har: 'har',
  xml: 'xml', svg: 'xml', xsd: 'xml', xsl: 'xml', xslt: 'xml', plist: 'xml',
  rss: 'xml', atom: 'xml', kml: 'xml', gpx: 'xml',
  yaml: 'yaml', yml: 'yaml',
  csv: 'csv', tsv: 'csv', psv: 'csv',
  pdf: 'pdf',
  log: 'log', txt: 'log', out: 'log', err: 'log',
  mp3: 'audio', wav: 'audio', flac: 'audio', ogg: 'audio', oga: 'audio',
  opus: 'audio', m4a: 'audio', aac: 'audio', weba: 'audio',
  aif: 'audio', aiff: 'audio',
  db: 'sqlite', sqlite: 'sqlite', sqlite3: 'sqlite', db3: 'sqlite', s3db: 'sqlite',
  sl3: 'sqlite', gpkg: 'sqlite', mbtiles: 'sqlite',
  parquet: 'parquet', parq: 'parquet', pqt: 'parquet',
  env: 'env',
  pem: 'cert', crt: 'cert', cer: 'cert', der: 'cert', p7b: 'cert', p7c: 'cert', csr: 'cert'
};
