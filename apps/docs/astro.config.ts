import { env } from 'node:process'
import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'
import { repository, github, siteLocation } from './src/site'

const { site, base } = siteLocation(repository, env.DOCS_URL)

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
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
        ThemeProvider: './src/components/DarkTheme.astro',
        ThemeSelect: './src/components/DarkTheme.astro',
      },
      sidebar: [
        {
          label: 'Introduction',
          translations: { ru: 'Знакомство' },
          items: ['introduction/overview', 'introduction/status', 'introduction/design-philosophy'],
        },
        {
          label: 'Getting Started',
          translations: { ru: 'Быстрый старт' },
          items: [
            'getting-started/installation',
            'getting-started/quick-start',
            'getting-started/registered-workers',
            'getting-started/requirements',
          ],
        },
        {
          label: 'Core Concepts',
          translations: { ru: 'Основные понятия' },
          items: [
            'concepts/threads',
            'concepts/worker-pools',
            'concepts/shared-memory',
            'concepts/atomic-operations',
            'concepts/actors',
            'concepts/compiler',
          ],
        },
        {
          label: 'API Reference',
          translations: { ru: 'Справочник API' },
          items: [
            'api/thread',
            'api/parallel',
            'api/shared',
            'api/atomic',
            'api/actor',
            'api/pool',
          ],
        },
        {
          label: 'Integrations',
          translations: { ru: 'Интеграции' },
          items: [
            'integrations/vite',
            'integrations/react',
            'integrations/node',
            'integrations/webpack',
            'integrations/rollup',
            'integrations/other-runtimes',
          ],
        },
        {
          label: 'Architecture',
          translations: { ru: 'Архитектура' },
          items: [
            'architecture/overview',
            'architecture/runtime',
            'architecture/memory-model',
            'architecture/compiler-pipeline',
          ],
        },
        {
          label: 'Project',
          translations: { ru: 'Проект' },
          items: [
            'project/roadmap',
            'project/contributing',
            'project/faq',
            'project/troubleshooting',
          ],
        },
      ],
    }),
  ],
})
