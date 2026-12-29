// The course library is the one built in the team app. These two addresses are
// public there and hold courses only; nothing else is read, and nothing is sent.
const LIBRARY = 'https://assumption-golf-team-app-production.up.railway.app/courses'

async function read(path = '') {
  const res = await fetch(LIBRARY + path, { signal: AbortSignal.timeout(15000) }).catch(() => null)
  if (!res?.ok) throw new Error('The course library is not answering. Try again, or enter the course yourself.')
  return res.json()
}

// The library has one entry for each tee box. Here they are one course.
export function groupLibrary(rows) {
  const courses = new Map()
  for (const r of rows) {
    const key = r.external_id || r.id
    if (!courses.has(key)) {
      const name = r.external_id && r.tee_name ? r.name.replace(/ · [^·]*$/, '') : r.name
      courses.set(key, { id: key, name, place: [r.city, r.state].filter(Boolean).join(', '), teeIds: [] })
    }
    courses.get(key).teeIds.push(r.id)
  }
  return [...courses.values()]
}

export const listLibrary = async () => groupLibrary(await read())

export async function getLibraryCourse(course) {
  return fromLibrary(course, await Promise.all(course.teeIds.map((id) => read(`/${encodeURIComponent(id)}`))))
}

export function fromLibrary(course, rows) {
  const tees = rows.flatMap((r) => {
    const holes = [...(r.holes || [])].sort((a, b) => a.hole_number - b.hole_number)
    if (![9, 18].includes(holes.length)) return []
    return [{
      name: r.tee_name ? `${r.tee_name}${r.gender === 'female' ? ' (women)' : ''}` : 'Tees',
      rating: Number(r.course_rating) || null,
      slope: Number(r.slope_rating) || null,
      holes: holes.map((h) => ({ par: h.par, yards: h.yardage || null, si: h.handicap || null })),
    }]
  })
  if (!tees.length) throw new Error('That course has no full scorecard yet. Enter it yourself.')
  // The same id every time, so picking it twice does not make a second copy.
  return { id: `lib-${course.id}`.replace(/[^\w-]/g, '-').slice(0, 64), name: course.name.slice(0, 80), tees: sortTees(tees) }
}

const yards = (tee) => tee.holes.reduce((t, h) => t + (h.yards || 0), 0)
export const sortTees = (tees) => [...tees].sort((a, b) => b.holes.length - a.holes.length || a.name.endsWith('(women)') - b.name.endsWith('(women)') || yards(b) - yards(a))
