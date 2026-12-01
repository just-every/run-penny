import { parseXml, XmlCdata, XmlElement, XmlText } from '@rgrove/parse-xml'

const namespace = 'http://www.w3.org/2000/svg'
const elements = new Set('svg g path rect circle ellipse line polyline polygon defs linearGradient radialGradient stop clipPath title desc'.split(' '))
const numericAttributes = new Set('viewBox width height x y x1 y1 x2 y2 cx cy r rx ry fx fy fr points pathLength opacity fill-opacity stroke-opacity stroke-width stroke-miterlimit stroke-dasharray stroke-dashoffset offset stop-opacity'.split(' '))
const choiceAttributes: Record<string, RegExp> = {
  id: /^[\w-]+$/,
  d: /^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\s-]+$/,
  transform: /^(?:\s*(?:matrix|translate|scale|rotate|skewX|skewY)\([\d.eE+,\s-]+\)\s*,?\s*)+$/,
  preserveAspectRatio: /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/,
  'stroke-linecap': /^(?:butt|round|square)$/,
  'stroke-linejoin': /^(?:miter|round|bevel)$/,
  'fill-rule': /^(?:nonzero|evenodd)$/,
  'clip-rule': /^(?:nonzero|evenodd)$/,
  gradientUnits: /^(?:userSpaceOnUse|objectBoundingBox)$/,
  clipPathUnits: /^(?:userSpaceOnUse|objectBoundingBox)$/,
  spreadMethod: /^(?:pad|reflect|repeat)$/,
}
const paint = /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgb|rgba|hsl|hsla)\([\d.%+,/\s-]+\)|url\(#[\w-]+\))$/i
const localReference = /^url\(#[\w-]+\)$/
const escape = (value: string) => value.replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'})[character]!)

function allowedAttribute(name: string, value: string): boolean {
  if (name === 'fill' || name === 'stroke' || name === 'stop-color') return paint.test(value)
  if (name === 'clip-path') return localReference.test(value)
  if (name === 'width' || name === 'height') return /^[\d.eE+%\s-]+(?:px)?$/.test(value)
  if (numericAttributes.has(name)) return /^[\d.eE+,%\s-]+$/.test(value)
  return Object.hasOwn(choiceAttributes, name) && choiceAttributes[name].test(value)
}

const invalid = () => { throw new Error('invalid_brand_svg') }

function appendDrawing(node: XmlElement, output: string[], root: boolean) {
  if (!elements.has(node.name) || root !== (node.name === 'svg')) invalid()
  output.push(root ? `<svg xmlns="${namespace}"` : `<${node.name}`)
  for (const [name, value] of Object.entries(node.attributes)) {
    if (root && name === 'xmlns') continue
    if (!allowedAttribute(name, value)) invalid()
    output.push(` ${name}="${escape(value)}"`)
  }
  output.push('>')
  for (const child of node.children) {
    if (child instanceof XmlElement) {
      appendDrawing(child, output, false)
    } else if (child instanceof XmlText && !(child instanceof XmlCdata)) {
      if (node.name === 'title' || node.name === 'desc') output.push(escape(child.text))
      else if (child.text.trim()) invalid()
    } else invalid()
  }
  output.push(`</${node.name}>`)
}

/** Rebuild the static drawing from an XML allowlist. Active, remote and unknown content is refused. */
export function staticBrandSvg(source: string, square: boolean): string {
  const document = parseXml(source, { preserveDocumentType: true, preserveCdata: true })
  const root = document.root
  if (!root || document.children.length !== 1 || root.attributes.xmlns !== namespace) throw new Error('invalid_brand_svg')
  if (square) {
    const { width, height, viewBox } = root.attributes
    const box = viewBox?.trim().split(/[\s,]+/).map(Number)
    const dimensions = width || height
      ? [Number(width?.replace(/px$/, '')), Number(height?.replace(/px$/, ''))]
      : box?.slice(2)
    if (dimensions?.length !== 2 || !Number.isFinite(dimensions[0]) || dimensions[0] <= 0 || dimensions[0] !== dimensions[1]) invalid()
  }
  const output: string[] = []
  appendDrawing(root, output, true)
  return output.join('')
}
