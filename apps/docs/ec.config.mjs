import { defineEcConfig } from '@astrojs/starlight/expressive-code'

export default defineEcConfig({
  plugins: [
    {
      name: 'Mermaid source',
      hooks: {
        postprocessRenderedBlock({ codeBlock, renderData }) {
          if (codeBlock.language !== 'mermaid') return
          renderData.blockAst = {
            type: 'element',
            tagName: 'pre',
            properties: { 'data-mermaid': '', 'data-pagefind-ignore': '' },
            children: [{ type: 'text', value: codeBlock.code }],
          }
        },
      },
    },
  ],
})
