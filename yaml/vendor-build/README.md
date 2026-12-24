# Rebuilding yaml/public/vendor

Nothing here is served. `yaml-2.9.1.min.js` is
[yaml](https://github.com/eemeli/yaml) 2.9.1 (ISC), unpatched, bundled into one
script. Only Format uses it: js-yaml, which reads the document everywhere else,
drops comments.

```sh
npm i yaml@2.9.1 esbuild
npx esbuild yaml.entry.js --bundle --minify --format=iife \
  --global-name=YAMLDoc --platform=browser --target=es2020 \
  --outfile=yaml-2.9.1.min.js
```

The license notice at the top of the file was added with `--banner:js`.
