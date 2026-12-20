export const landing = {
  en: {
    benefits: 'Why use Threadly?',
    query: 'Find order IDs containing',
    run: 'Run in worker',
    busy: 'Scanning…',
    matches: 'Matches',
    failed: 'Worker unavailable. See the Vite guide.',
    concepts: 'Learn the concepts',
    architecture: 'Follow a task',
    features: [
      [
        'Write a typed function',
        'Keep the argument types and await the result. The build plugin generates the worker module for browsers or Node.js.',
        'api/thread/',
      ],
      [
        'Bound the workload',
        'Reuse workers, cap the queue and cancel outdated searches. A deadline includes time spent waiting.',
        'api/pool/',
      ],
      [
        'Control memory use',
        'Copy a small query, transfer image bytes or share a counter. Decide who can still access the data after submission.',
        'guide/data/',
      ],
    ],
    status: 'Public alpha',
    title: 'Keep the main thread responsive',
    browser: 'Vite guide',
    quickStart: 'Add to your build',
    comparison: 'Compare worker options',
    performance: 'Compare results and run the benchmarks',
    benchmarks: 'Preview a page while the server builds 41 chapters',
    sample: 'Node.js 24 · 644 Lodash modules · 4 workers · medians from 12 runs on one machine',
    results: [
      {
        title: 'HTTP preview',
        value: '2.9 ms',
        detail: 'The same request took 320.6 ms when the main thread also handled the build.',
      },
      {
        title: 'Full build',
        value: '133.9 ms',
        detail:
          'Four workers highlighted the source files in parallel. The main thread alone took 317.8 ms.',
      },
      {
        title: 'Threadly integration',
        value: '8 lines',
        detail:
          'The build adapter grew from 4 lines to 8. The renderer stayed the same. The native worker version used 29 lines in two files.',
      },
    ],
    svg: 'In a separate test, optimizing 271 SVG flags took 533.6 ms with Threadly and 1,366.1 ms on the main thread (four-run medians).',
    reference: 'API reference',
    explanation:
      'Try a search across one million generated orders. Only the query and summary travel between threads.',
  },
  ru: {
    benefits: 'Что даёт Threadly',
    query: 'Цифры в номере заказа',
    run: 'Найти в воркере',
    busy: 'Идёт поиск…',
    matches: 'Совпадений',
    failed: 'Воркер недоступен. Откройте пример для Vite.',
    concepts: 'Основные понятия',
    architecture: 'Путь задачи',
    features: [
      [
        'Сохраните типы функции',
        'Передайте аргументы и дождитесь результата через await. Плагин сборки создаст модуль воркера для браузера или Node.js.',
        'api/thread/',
      ],
      [
        'Ограничьте нагрузку',
        'Переиспользуйте воркеры, задайте размер очереди и отменяйте устаревшие запросы. Время в очереди входит в общий лимит.',
        'api/pool/',
      ],
      [
        'Выберите способ передачи',
        'Скопируйте запрос, передайте буфер изображения или откройте общий счётчик. Вы решаете, у кого останется доступ к данным.',
        'guide/data/',
      ],
    ],
    status: 'Публичная альфа',
    title: 'Освободите основной поток',
    browser: 'Пример для Vite',
    quickStart: 'Подключить к сборке',
    comparison: 'Сравнить способы работы с воркерами',
    performance: 'Сравнить результаты и запустить бенчмарки',
    benchmarks: 'Откройте страницу, пока сервер собирает 41 главу',
    sample: 'Node.js 24 · 644 модуля Lodash · 4 воркера · медианы 12 запусков на одной машине',
    results: [
      {
        title: 'Предпросмотр по HTTP',
        value: '2,9 мс',
        detail:
          'Когда основной поток выполнял и сборку, и предпросмотр, тот же запрос занял 320,6 мс.',
      },
      {
        title: 'Вся сборка',
        value: '133,9 мс',
        detail:
          'Четыре воркера параллельно подсвечивали исходный код. В одном потоке сборка заняла 317,8 мс.',
      },
      {
        title: 'Подключение Threadly',
        value: '8 строк',
        detail:
          'Код запуска вырос с 4 до 8 строк. Рендерер остался прежним. Для нативных воркеров понадобилось 29 строк в двух файлах.',
      },
    ],
    svg: 'В отдельном тесте оптимизация 271 флага SVG заняла 533,6 мс с Threadly и 1 366,1 мс в основном потоке. Это медианы четырёх запусков.',
    reference: 'Справочник API',
    explanation:
      'Попробуйте поиск по миллиону сгенерированных заказов. Между потоками передаются только запрос и сводка.',
  },
}
