export function siteLocation(repository: string, override?: string) {
  const [owner, name] = repository.split('/')
  if (!owner || !name) throw new Error('Expected GITHUB_REPOSITORY in owner/repository form')
  const domain = owner.toLowerCase() + '.github.io'
  const url = new URL(
    override || 'https://' + domain + (name.toLowerCase() === domain ? '/' : '/' + name + '/'),
  )
  return { site: url.origin, base: url.pathname.replace(/\/?$/, '/') }
}
