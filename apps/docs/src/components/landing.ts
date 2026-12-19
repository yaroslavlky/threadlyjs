export const landing = {
  en: {
    status: 'Public alpha',
    title: 'Write JavaScript.',
    subtitle: 'Run in parallel.',
    install: 'Install Threadly',
    github: 'View on GitHub',
    example: 'Shared counter',
    walkthrough: 'Why does this print 2?',
    steps: [
      'The compiler moves the function inside thread() into a worker module. The main thread keeps a function that submits a job each time you call it.',
      'Both calls to increment() use the same counter. The pool can run them on different workers or reuse one worker. Either way, atomic.add updates the counter in one operation.',
      'Promise.all waits for both calls to finish. The main thread reads 2 from the shared record and shutdown() closes the default pool.',
    ],
    details: 'Follow a call through the runtime',
    start: 'Run the counter in Node.js',
    instructions:
      'In an ESM project on Node.js 24, save the example as counter.threadly.ts and run these commands.',
    browser:
      'In a browser, this counter needs cross-origin isolation. Tasks that copy data work without those headers.',
    features: 'Working with Threadly',
    tasks: [
      'Worker tasks',
      'Split a large calculation into independent jobs and collect the results in input order.',
    ],
    memory: [
      'Shared memory',
      'Choose between copying a value, transferring a buffer and sharing updates across workers.',
    ],
    runtime: [
      'Browser and Node.js',
      'See how a worker starts, receives a request and reports a result or an error.',
    ],
    compiler: [
      'Compiler',
      'Find out which variables a task can capture and which imports run inside the worker.',
    ],
    types: [
      'TypeScript',
      'Keep the argument types of the original function and get a promise for its result.',
    ],
    pools: [
      'Worker pools',
      'Set a limit on active jobs, cancel queued work and close the pool when you finish.',
    ],
    vite: 'Configure Vite',
    react: 'Use React hooks',
    manual: 'Skip the compiler',
    roadmap: 'Roadmap',
    contribute: 'Contributing',
    faq: 'FAQ',
  },
  ru: {
    status: 'Публичная альфа',
    title: 'JavaScript',
    subtitle: 'в несколько потоков',
    install: 'Установить Threadly',
    github: 'Код на GitHub',
    example: 'Общий счётчик',
    walkthrough: 'Почему в консоли будет 2?',
    steps: [
      'Компилятор выносит функцию из thread() в модуль воркера. В основном потоке остаётся функция, которая при каждом вызове отправляет задачу в пул.',
      'Оба вызова increment() работают с одним счётчиком. Пул может назначить им разных воркеров или выполнить обе задачи на одном. В любом случае atomic.add увеличивает счётчик за одну операцию.',
      'Promise.all ждёт завершения обоих вызовов. Основной поток читает из общей памяти число 2, а shutdown() закрывает пул по умолчанию.',
    ],
    details: 'Как задача проходит через систему',
    start: 'Запустите счётчик в Node.js',
    instructions:
      'В проекте с ES-модулями на Node.js 24 сохраните пример в файле counter.threadly.ts и выполните команды.',
    browser:
      'В браузере для общего счётчика нужна межсайтовая изоляция. Если задача получает копию данных, дополнительные заголовки не нужны.',
    features: 'Как работать с Threadly',
    tasks: [
      'Задачи в воркерах',
      'Разбейте вычисление на независимые задачи и соберите результаты в исходном порядке.',
    ],
    memory: [
      'Общая память',
      'Когда лучше скопировать данные, передать буфер или открыть к нему доступ нескольким воркерам.',
    ],
    runtime: [
      'Браузер и Node.js',
      'Как воркер запускается, принимает запрос и возвращает результат или ошибку.',
    ],
    compiler: [
      'Компилятор',
      'Какие переменные можно захватить в функции и какие модули загрузит воркер.',
    ],
    types: [
      'TypeScript',
      'У функции сохраняются типы аргументов. Результат вызова оборачивается в промис.',
    ],
    pools: [
      'Пулы воркеров',
      'Ограничьте число одновременных задач, отмените лишние и закройте пул после работы.',
    ],
    vite: 'Настроить Vite',
    react: 'Хуки React',
    manual: 'Без компилятора',
    roadmap: 'Планы',
    contribute: 'Как помочь',
    faq: 'Вопросы и ответы',
  },
}
