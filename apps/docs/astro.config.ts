import { env } from 'node:process'
import { defineConfig } from 'astro/config'
import threadly from '@threadlyjs/unplugin/vite'
import starlight from '@astrojs/starlight'
import { repository, github, siteLocation } from './src/site'

const { site, base } = siteLocation(repository, env.DOCS_URL)

const retiredPages = {
  'introduction/overview': 'getting-started/installation',
  'introduction/status': 'getting-started/requirements',
  'introduction/design-philosophy': 'architecture/overview',
  'concepts/threads': 'api/thread',
  'concepts/worker-pools': 'api/pool',
  'concepts/shared-memory': 'guide/data',
  'concepts/atomic-operations': 'api/atomic',
  'concepts/actors': 'api/actor',
  'concepts/compiler': 'guide/captures',
  'project/faq': 'getting-started/installation',
}

export default defineConfig({
  redirects: Object.fromEntries(
    ['', 'ru/'].flatMap((locale) =>
      Object.entries(retiredPages).map(([from, to]) => [
        '/' + locale + from + '/',
        base + locale + to + '/',
      ]),
    ),
  ),
  site,
  base,
  trailingSlash: 'always',
  vite: { plugins: [threadly()] },
  devToolbar: { enabled: false },
  integrations: [
    starlight({
      title: 'Threadly',
      locales: {
        root: { label: 'English', lang: 'en' },
        ru: { label: 'Русский' },
      },
      favicon: '/favicon.svg',
      logo: { src: './src/logo.svg' },
      social: [{ icon: 'github', label: 'GitHub', href: github }],
      head: [
        { tag: 'meta', attrs: { name: 'theme-color', content: '#0a0a0a' } },
        { tag: 'meta', attrs: { property: 'og:image', content: site + base + 'social.png' } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
      ],
      customCss: ['./src/styles/theme.css'],
      components: {
        Header: './src/components/Header.astro',
        Hero: './src/components/Hero.astro',
        MarkdownContent: './src/components/MarkdownContent.astro',
        ThemeProvider: './src/components/DarkTheme.astro',
        ThemeSelect: './src/components/DarkTheme.astro',
      },
      sidebar: [
        {
          label: 'Getting started',
          translations: { ru: 'Быстрый старт' },
          items: [
            'getting-started/installation',
            'getting-started/quick-start',
            'getting-started/concepts',
            'integrations/vite',
            'integrations/react',
          ],
        },
        {
          label: 'Guides',
          translations: { ru: 'Руководства' },
          collapsed: true,
          items: [
            'getting-started/registered-workers',
            'guide/captures',
            'guide/data',
            'guide/cancellation',
            'guide/performance',
            'getting-started/requirements',
            'project/troubleshooting',
          ],
        },
        {
          label: 'API reference',
          translations: { ru: 'Справочник API' },
          collapsed: true,
          items: [
            {
              label: 'Tasks and actors',
              translations: { ru: 'Задачи и акторы' },
              items: [
                'api/thread',
                'api/pool',
                'api/parallel',
                'api/entry',
                'api/register',
                'api/task-signal',
                'api/transfer-result',
                'api/shutdown',
                'api/actor',
              ],
            },
            {
              label: 'Memory and synchronization',
              translations: { ru: 'Память и синхронизация' },
              collapsed: true,
              items: [
                'api/shared',
                'api/shared-json',
                'api/fixed',
                'api/atomic',
                'api/synchronization',
              ],
            },
            'api/react',
            'api/compiler',
          ],
        },
        {
          label: 'Architecture',
          translations: { ru: 'Архитектура' },
          collapsed: true,
          items: [
            'architecture/overview',
            'architecture/runtime',
            'architecture/memory-model',
            'architecture/state-and-coordination',
            'architecture/compiler-pipeline',
          ],
        },
        {
          label: 'Build tools and project',
          translations: { ru: 'Сборка и проект' },
          collapsed: true,
          items: [
            'integrations/node',
            'integrations/webpack',
            'integrations/rollup',
            'integrations/other-runtimes',
            'project/roadmap',
            'project/contributing',
          ],
        },
      ],
    }),
  ],
})
