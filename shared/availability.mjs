// Rental ranges include pickup and exclude return: [startDate, endDate).
export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export const overlaps = (range, startDate, endDate) => range.startDate < endDate && startDate < range.endDate
export const rangeUnavailable = (ranges, startDate, endDate) =>
  ranges.some((range) => overlaps(range, startDate, endDate))

export function validUnavailableDates(ranges) {
  return Array.isArray(ranges) && ranges.length <= 100 && ranges.every((range) =>
    range && typeof range === 'object' && !Array.isArray(range) &&
    Object.keys(range).every((key) => ['startDate', 'endDate'].includes(key)) &&
    isDate(range.startDate) && isDate(range.endDate) && range.startDate < range.endDate)
}

export function mergeRanges(ranges) {
  const result = []
  for (const range of [...ranges].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    const previous = result.at(-1)
    if (previous && range.startDate <= previous.endDate) {
      if (range.endDate > previous.endDate) previous.endDate = range.endDate
    } else result.push({ startDate: range.startDate, endDate: range.endDate })
  }
  return result
}
