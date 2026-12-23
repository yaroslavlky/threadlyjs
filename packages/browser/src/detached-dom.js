// LinkeDOM's worker build has no Node dependencies. Its partial DOM classes cannot
// implement every lib.dom interface, so only expose the parser and Node test.
export { DOMParser, Node } from 'linkedom/worker'
