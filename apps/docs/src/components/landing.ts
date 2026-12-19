export const landing = {
  en: {
    status: 'Public alpha',
    title: 'Run heavy JavaScript in a worker',
    browser: 'Try the browser example',
    quickStart: 'Add to your build',
    comparison: 'Compare worker options',
    performance: 'Read the measurements',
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
    performance: 'Посмотреть замеры',
    reference: 'Справочник API',
    explanation:
      'Фильтр отправляет строку поиска в воркер и получает сводку. Пока воркер проверяет миллион сгенерированных заказов, браузер может обрабатывать ввод. Плагин Vite создаёт модуль воркера, а Threadly обменивается сообщениями и переиспользует воркер.',
  },
}
