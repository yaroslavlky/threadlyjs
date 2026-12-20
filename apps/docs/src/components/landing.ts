export const landing = {
  en: {
    status: 'Public alpha',
    title: 'Run heavy JavaScript in a worker',
    browser: 'Try the browser example',
    quickStart: 'Add to your build',
    comparison: 'Compare worker options',
    performance: 'Compare results and run the benchmarks',
    benchmarks: 'Preview a page while the server builds 41 chapters',
    sample: 'Node.js 24 · 644 Lodash modules · 4 workers · medians from 12 runs on one machine',
    results: [
      {
        title: 'HTTP preview',
        value: '12.6 ms',
        detail: 'The same request took 761.2 ms when the main thread also handled the build.',
      },
      {
        title: 'Full build',
        value: '561.8 ms',
        detail:
          'Four workers highlighted the source files in parallel. The main thread alone took 745.6 ms.',
      },
      {
        title: 'Threadly integration',
        value: '8 lines',
        detail:
          'The build adapter grew from 4 lines to 8. The renderer stayed the same. The native worker version used 29 lines in two files.',
      },
    ],
    svg: 'In a separate test, optimizing 271 SVG flags took 4.97 s with Threadly and 6.12 s on the main thread (four-run medians).',
    reference: 'API reference',
    explanation:
      'This order filter sends a search string to a worker and gets back a summary. The worker scans one million generated orders while the browser can still handle input. The Vite plugin creates the worker module and Threadly handles messages and worker reuse.',
  },
  ru: {
    status: 'Публичная альфа',
    title: 'Вынесите тяжёлые вычисления JavaScript в воркер',
    browser: 'Запустить пример в браузере',
    quickStart: 'Подключить к сборке',
    comparison: 'Сравнить способы работы с воркерами',
    performance: 'Сравнить результаты и запустить бенчмарки',
    benchmarks: 'Откройте страницу, пока сервер собирает 41 главу',
    sample: 'Node.js 24 · 644 модуля Lodash · 4 воркера · медианы 12 запусков на одной машине',
    results: [
      {
        title: 'Предпросмотр по HTTP',
        value: '12,6 мс',
        detail:
          'Когда основной поток выполнял и сборку, и предпросмотр, тот же запрос занял 761,2 мс.',
      },
      {
        title: 'Вся сборка',
        value: '561,8 мс',
        detail:
          'Четыре воркера параллельно подсвечивали исходный код. В одном потоке сборка заняла 745,6 мс.',
      },
      {
        title: 'Подключение Threadly',
        value: '8 строк',
        detail:
          'Код запуска вырос с 4 до 8 строк. Рендерер остался прежним. Для нативных воркеров понадобилось 29 строк в двух файлах.',
      },
    ],
    svg: 'В отдельном тесте оптимизация 271 флага SVG заняла 4,97 с с Threadly и 6,12 с в основном потоке. Это медианы четырёх запусков.',
    reference: 'Справочник API',
    explanation:
      'Фильтр отправляет строку поиска в воркер и получает сводку. Пока воркер проверяет миллион сгенерированных заказов, браузер может обрабатывать ввод. Плагин Vite создаёт модуль воркера, а Threadly обменивается сообщениями и переиспользует воркер.',
  },
}
