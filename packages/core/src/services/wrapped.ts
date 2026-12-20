export interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  weekday: number
  dateKey: string
}

const weekdays: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

export function makeZonedPartsGetter(timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  })
  return (date: Date): ZonedParts => {
    const parts: Record<string, string> = {}
    for (const p of formatter.formatToParts(date)) {
      parts[p.type] = p.value
    }
    const year = Number(parts.year)
    const month = Number(parts.month)
    const day = Number(parts.day)
    return {
      year,
      month,
      day,
      hour: Number(parts.hour) % 24,
      minute: Number(parts.minute),
      weekday: weekdays[parts.weekday] ?? 0,
      dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    }
  }
}

/** Returns the UTC instant at which `year` begins in `timeZone` */
export function startOfYearInTimeZone(year: number, timeZone: string): Date {
  const getParts = makeZonedPartsGetter(timeZone)
  const target = Date.UTC(year, 0, 1)
  // Two refinement iterations suffice to settle across a DST offset change
  let guess = target
  for (let i = 0; i < 2; i++) {
    const p = getParts(new Date(guess))
    const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
    guess += target - wall
  }
  return new Date(guess)
}

/** Longest run of consecutive calendar days in a set of YYYY-MM-DD keys */
export function longestStreak(dateKeys: string[]): number {
  const days = [...new Set(dateKeys)]
    .map(k => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)))
    .sort((a, b) => a - b)
  const dayMs = 24 * 60 * 60 * 1000
  let best = 0
  let run = 0
  for (let i = 0; i < days.length; i++) {
    run = i > 0 && days[i] - days[i - 1] === dayMs ? run + 1 : 1
    best = Math.max(best, run)
  }
  return best
}
