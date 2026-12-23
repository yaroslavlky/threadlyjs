import { argumentBudget, depthLimit } from './proxy/protocol.js'

// Keep resource-loading, specialized and custom elements on the existing page path.
// Only inert content can cross from an HTML string to the page.
const tags = new Set([
  'article',
  'aside',
  'b',
  'blockquote',
  'br',
  'code',
  'dd',
  'div',
  'dl',
  'dt',
  'em',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'i',
  'input',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
])

export function detachedTag(method: string, args: unknown[]) {
  if (method === 'createDocumentFragment' && !args.length) return '#fragment'
  if (method === 'createTextNode' && args.length === 1 && typeof args[0] === 'string') {
    return '#text'
  }
  if (method !== 'createElement' || args.length !== 1 || typeof args[0] !== 'string') return
  const tag = args[0].toLowerCase()
  if (tags.has(tag)) return tag
}

export type DetachedNode = {
  parent: number
  tag: string
  content: string | [string, string][]
  exposed: boolean
}

export function safeAttribute(tag: string, name: unknown, value: unknown) {
  if (tag === 'input' && typeof value === 'string') {
    if (name === 'type') return /^(text|radio|checkbox|hidden|number|email|search)$/i.test(value)
    if (name === 'name' || name === 'checked' || name === 'value' || name === 'disabled') {
      return true
    }
  }
  return (
    typeof name === 'string' &&
    typeof value === 'string' &&
    /^(?:id|class|title|role|lang|dir|hidden|(?:data|aria)-[a-z0-9_-]+)$/.test(name)
  )
}

export function validTree(nodes: unknown): nodes is DetachedNode[] {
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > argumentBudget) return false
  let remaining = argumentBudget - nodes.length
  const depth: number[] = []
  for (const [index, node] of nodes.entries()) {
    if (!node || typeof node !== 'object') return false
    const { parent, tag, content, exposed } = node
    if (typeof exposed !== 'boolean' || typeof tag !== 'string') return false
    if (index === 0) {
      if (parent !== -1 || !exposed) return false
      depth.push(0)
    } else {
      if (
        !Number.isInteger(parent) ||
        parent < 0 ||
        parent >= index ||
        nodes[parent].tag === '#text'
      ) {
        return false
      }
      const level = depth[parent]! + 1
      if (level > depthLimit) return false
      depth.push(level)
    }
    if (tag === '#text') {
      if (typeof content !== 'string') return false
      continue
    }
    if (!Array.isArray(content) || (remaining -= content.length) < 0) return false
    if (tag === '#fragment') {
      if (index || content.length) return false
    } else if (!tags.has(tag)) {
      return false
    }
    for (const attribute of content) {
      if (
        !Array.isArray(attribute) ||
        attribute.length !== 2 ||
        !safeAttribute(tag, attribute[0], attribute[1])
      ) {
        return false
      }
    }
  }
  return true
}

// Build the tree off-page. No page HTML parser, URL setters or custom constructors run.
export function materialize(page: Document, nodes: DetachedNode[]) {
  const built: Node[] = []
  const exposed: Node[] = []
  for (const { parent, tag, content, exposed: visible } of nodes) {
    let node: Node
    if (typeof content === 'string') {
      node = page.createTextNode(content)
    } else if (tag === '#fragment') {
      node = page.createDocumentFragment()
    } else {
      const element = page.createElement(tag)
      for (const [name, value] of content) element.setAttribute(name, value)
      node = element
    }
    if (parent !== -1) built[parent]!.appendChild(node)
    built.push(node)
    if (visible) exposed.push(node)
  }
  return exposed
}
