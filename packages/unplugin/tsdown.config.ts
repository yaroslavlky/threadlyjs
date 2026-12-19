export default {
  entry: {
    index: 'src/index.ts',
    vite: 'src/adapters/vite.ts',
    rollup: 'src/adapters/rollup.ts',
    rolldown: 'src/adapters/rolldown.ts',
    esbuild: 'src/adapters/esbuild.ts',
    webpack: 'src/adapters/webpack.ts',
    rspack: 'src/adapters/rspack.ts',
  },
  format: 'esm',
  dts: true,
}
