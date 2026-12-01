import type { PDFTextItem } from '../types/pdf'

const NO_SPACE_BEFORE = /^[,.;:!?%\])}]/u
const NO_SPACE_AFTER = /[([{]$/u
const COMPARISON = /^(?:[<>]=?|[≤≥])$/u
const NUMBER = /^\d+(?:[.,]\d+)?$/u
const COMPARISON_NUMBER = /^(?:[<>]=?|[≤≥])\s*\d+(?:[.,]\d+)?$/u

function normalizedFontName(item: PDFTextItem): string {
  return (item.fontName ?? '').replace(/^[A-Z]{6}\+/u, '').toLowerCase()
}

function haveCompatibleTypography(
  first: PDFTextItem,
  second: PDFTextItem,
): boolean {
  const firstSize = first.fontSize ?? first.height
  const secondSize = second.fontSize ?? second.height
  const referenceSize = Math.max(firstSize, secondSize, 1)

  return (
    normalizedFontName(first) === normalizedFontName(second) &&
    Math.abs(firstSize - secondSize) <= Math.max(0.5, referenceSize * 0.06) &&
    (first.color ?? '').toLowerCase() === (second.color ?? '').toLowerCase()
  )
}

function areSelectableNeighbors(
  first: PDFTextItem,
  second: PDFTextItem,
): boolean {
  if (first.pageIndex !== second.pageIndex || !haveCompatibleTypography(first, second)) {
    return false
  }

  const firstSize = first.fontSize ?? first.height
  const secondSize = second.fontSize ?? second.height
  const referenceSize = Math.max(firstSize, secondSize, 1)
  const firstCenterY = first.y + first.height / 2
  const secondCenterY = second.y + second.height / 2
  const verticalShift = Math.abs(firstCenterY - secondCenterY)
  const baselineShift =
    first.baselineY === undefined || second.baselineY === undefined
      ? 0
      : Math.abs(first.baselineY - second.baselineY)
  const horizontalGap = second.x - (first.x + first.width)

  return (
    verticalShift <= Math.max(referenceSize * 0.3, 2) &&
    baselineShift <= Math.max(referenceSize * 0.2, 2) &&
    horizontalGap >= -referenceSize * 0.1 &&
    horizontalGap <= Math.max(referenceSize * 0.7, 4)
  )
}

function appendText(current: string, next: string): string {
  if (NO_SPACE_BEFORE.test(next) || NO_SPACE_AFTER.test(current)) {
    return `${current}${next}`
  }
  return `${current} ${next}`
}

function mergeGroup(group: PDFTextItem[]): PDFTextItem {
  const first = group[0]
  const left = Math.min(...group.map((item) => item.x))
  const top = Math.min(...group.map((item) => item.y))
  const right = Math.max(...group.map((item) => item.x + item.width))
  const bottom = Math.max(...group.map((item) => item.y + item.height))

  return {
    ...first,
    text: group.slice(1).reduce((text, item) => appendText(text, item.text), first.text),
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    sourceTextItemIds: group.flatMap(
      (item) => item.sourceTextItemIds ?? [item.id],
    ),
  }
}

export function mergeSelectableTextItems(
  items: PDFTextItem[],
): PDFTextItem[] {
  if (items.length < 2) {
    return items
  }

  const merged: PDFTextItem[] = []
  const group: PDFTextItem[] = []

  const flush = () => {
    if (group.length > 0) {
      merged.push(group.length === 1 ? group[0] : mergeGroup(group))
      group.length = 0
    }
  }

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const next = items[index + 1]
    const third = items[index + 2]
    let percentage: PDFTextItem[] | undefined
    if (
      next?.text === '%' &&
      (NUMBER.test(item.text) || COMPARISON_NUMBER.test(item.text)) &&
      areSelectableNeighbors(item, next)
    ) {
      percentage = [item, next]
    } else if (
      third?.text === '%' &&
      COMPARISON.test(item.text) &&
      NUMBER.test(next.text) &&
      areSelectableNeighbors(item, next) &&
      areSelectableNeighbors(next, third)
    ) {
      percentage = [item, next, third]
    }
    if (percentage) {
      flush()
      merged.push({
        ...mergeGroup(percentage),
        text: percentage.map((part) => part.text).join(''),
      })
      index += percentage.length - 1
      continue
    }

    const previous = group.at(-1)
    if (
      previous &&
      !previous.text.includes('%') &&
      !item.text.includes('%') &&
      areSelectableNeighbors(previous, item)
    ) {
      group.push(item)
      continue
    }

    flush()
    group.push(item)
  }

  flush()
  return merged
}
