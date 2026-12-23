export default {
  entry: {
    index: 'src/index.ts',
    bundler: 'src/bundler.ts',
    cli: 'src/node/cli.ts',
    register: 'src/node/register.ts',
  },
  format: 'esm',
  dts: true,
}
