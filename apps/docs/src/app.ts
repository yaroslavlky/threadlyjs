import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import '@fontsource-variable/source-serif-4/wght-italic.css'
import './style.css'

const ru = document.documentElement.lang === 'ru'
const menu = document.querySelector<HTMLButtonElement>('#toggle')!
const navigation = document.querySelector<HTMLElement>('#navigation')!
const current = navigation.querySelector<HTMLElement>('[aria-current]')
function showCurrentPage() {
  if (current) navigation.scrollTop = current.offsetTop - navigation.clientHeight / 3
}
showCurrentPage()

function toggleMenu(open: boolean) {
  navigation.classList.toggle('open', open)
  if (open) showCurrentPage()
  menu.setAttribute('aria-expanded', String(open))
  menu.querySelector('use')!.setAttribute('href', open ? '#close' : '#menu')
}
menu.onclick = () => toggleMenu(!navigation.classList.contains('open'))

const dialog = document.querySelector('dialog')!
const input = dialog.querySelector('input')!
const results = document.querySelector('#results')!
const find = document.querySelector<HTMLButtonElement>('#find')!
find.onclick = () => {
  toggleMenu(false)
  dialog.showModal()
  input.select()
}
document.addEventListener('keydown', (event) => {
  if (dialog.open || event.target instanceof HTMLInputElement) return
  if (event.key === 'Escape' && navigation.classList.contains('open')) {
    toggleMenu(false)
    menu.focus()
  }
  if (event.key === '/' || ((event.metaKey || event.ctrlKey) && event.key === 'k')) {
    event.preventDefault()
    find.click()
  }
})

interface SearchResult {
  data(): Promise<{ url: string; meta: { title: string }; excerpt: string }>
}
input.onkeydown = (event) => {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    dialog.close()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    results.querySelector('a')?.click()
  }
}

const index = new URL(/* @vite-ignore */ '../pagefind/pagefind.js', import.meta.url).href
input.oninput = async () => {
  const query = input.value.trim()
  results.replaceChildren()
  if (!query) return
  try {
    const pagefind = await import(/* @vite-ignore */ index)
    const matches: { results: SearchResult[] } = await pagefind.search(query)
    const hits = await Promise.all(matches.results.slice(0, 12).map((hit) => hit.data()))
    if (query !== input.value.trim()) return
    results.replaceChildren()
    for (const hit of hits) {
      const link = document.createElement('a')
      link.href = hit.url
      const title = document.createElement('strong')
      title.textContent = hit.meta.title
      link.append(title, hit.excerpt.replace(/<\/?mark>/g, ''))
      results.append(link)
    }
    if (!hits.length) results.textContent = ru ? 'Ничего не найдено' : 'No results'
  } catch {
    if (query !== input.value.trim()) return
    results.textContent = ru ? 'Поиск недоступен' : 'Search unavailable'
  }
}

for (const snippet of document.querySelectorAll('.snippet')) {
  const copy = document.createElement('button')
  copy.type = 'button'
  copy.innerHTML =
    '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><use href="#copy"/></svg>'
  copy.title = ru ? 'Скопировать код' : 'Copy code'
  copy.setAttribute('aria-label', copy.title)
  copy.onclick = async () => {
    const code = snippet.querySelector('code')!
    try {
      await navigator.clipboard.writeText(code.textContent.trimEnd())
      copy.querySelector('use')!.setAttribute('href', '#done')
      setTimeout(() => copy.querySelector('use')!.setAttribute('href', '#copy'), 1600)
    } catch {
      window.getSelection()?.selectAllChildren(code)
    }
  }
  snippet.querySelector('.filename')!.append(copy)
}

const demo = document.querySelector<HTMLElement>('#demo')
if (demo) {
  const slider = demo.querySelector('input')!
  const output = demo.querySelector('output')!
  const reset = demo.querySelector<HTMLButtonElement>('.controls button')!
  const canvas = demo.querySelector('canvas')!
  const context = canvas.getContext('2d')!
  const image = new Image()
  image.src = canvas.dataset.source!

  const failed = () => {
    slider.disabled = true
    output.value = ru ? 'Ошибка обработки' : 'Image processing failed'
  }
  try {
    await image.decode()
    context.drawImage(image, 0, 0)
    const source = context.getImageData(0, 0, canvas.width, canvas.height)
    const { brighten } = await import('./components/brightness')
    slider.disabled = false
    reset.disabled = false

    // Keep only the newest slider position while the worker is busy.
    let busy = false
    const render = async () => {
      if (busy) return
      busy = true
      try {
        let value
        do {
          value = slider.valueAsNumber
          const pixels = await brighten(source.data, value / 100)
          context.putImageData(new ImageData(pixels, canvas.width), 0, 0)
          slider.disabled = false
          output.value = value + '%'
        } while (slider.valueAsNumber !== value)
      } catch {
        failed()
      } finally {
        busy = false
      }
    }
    slider.oninput = render
    reset.onclick = () => {
      slider.value = '100'
      void render()
    }
  } catch {
    failed()
  }
}

const diagrams = document.querySelectorAll('pre[data-mermaid]')
if (diagrams.length) {
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({
    startOnLoad: false,
    theme: 'base',
    themeVariables: {
      darkMode: true,
      background: '#131313',
      primaryColor: '#292929',
      primaryBorderColor: '#999999',
      primaryTextColor: '#eeeeee',
      secondaryColor: '#333333',
      tertiaryColor: '#191919',
      lineColor: '#bcbcbc',
      edgeLabelBackground: '#131313',
      actorBkg: '#222222',
      actorBorder: '#888888',
      actorTextColor: '#eeeeee',
      actorLineColor: '#777777',
      signalColor: '#cccccc',
      signalTextColor: '#eeeeee',
      noteBkgColor: '#262626',
      noteTextColor: '#eeeeee',
      noteBorderColor: '#888888',
      labelBoxBkgColor: '#222222',
      labelTextColor: '#eeeeee',
      loopTextColor: '#eeeeee',
    },
    flowchart: { curve: 'basis', nodeSpacing: 22, rankSpacing: 40, padding: 12 },
    sequence: { actorMargin: 30, width: 120, height: 46, mirrorActors: false },
    htmlLabels: false,
  })
  for (const [index, source] of diagrams.entries()) {
    try {
      const { svg } = await mermaid.render('threadly-diagram-' + index, source.textContent)
      const diagram = document.createElement('div')
      diagram.className = 'mermaid-diagram'
      diagram.tabIndex = 0
      diagram.innerHTML = svg
      const graphic = diagram.querySelector('svg')!
      const figure = document.createElement('figure')
      figure.className = 'diagram-frame'
      const caption = document.createElement('figcaption')
      caption.textContent = graphic.querySelector('title')?.textContent ?? ''
      const zoom = document.createElement('button')
      zoom.type = 'button'
      zoom.textContent = ru ? 'Увеличить' : 'Enlarge'
      zoom.addEventListener('click', () => {
        const large = diagram.classList.toggle('enlarged')
        zoom.textContent = large ? (ru ? 'Уместить' : 'Fit') : ru ? 'Увеличить' : 'Enlarge'
      })
      caption.append(zoom)
      figure.append(caption, diagram)
      source.replaceWith(figure)
    } catch (error) {
      console.error('Could not render Mermaid diagram', error)
    }
  }
}
