import { serveBrowser } from '@threadlyjs/browser'

serveBrowser(({ dataLayer }) => dataLayer.splice(0))
