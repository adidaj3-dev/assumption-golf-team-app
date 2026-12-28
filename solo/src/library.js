// The course library is the one built in the team app. These two addresses are
// public there and hold courses only; nothing else is read, and nothing is sent.
const LIBRARY = 'https://assumption-golf-team-app-production.up.railway.app/courses'

async function read(path = '') {
  const res = await fetch(LIBRARY + path, { signal: AbortSignal.timeout(15000) }).catch(() => null)
  if (!res?.ok) throw new Error('The course library is not answering. Try again, or enter the course yourself.')
  return res.json()
}

export async function listLibrary() {
  return (await read()).map((c) => ({ id: c.id, name: c.name }))
}

export async function getLibraryCourse(id) {
  return fromLibrary(await read(`/${encodeURIComponent(id)}`))
}

export function fromLibrary(course) {
  const holes = [...(course.holes || [])].sort((a, b) => a.hole_number - b.hole_number)
  if (![9, 18].includes(holes.length)) throw new Error('That course has no full scorecard yet. Enter it yourself.')
  return {
    id: `lib-${course.id}`, // the same id every time, so picking it twice does not make a second copy
    name: course.name.slice(0, 80),
    holes: holes.map((h) => ({ par: h.par, yards: h.yardage || null })),
    rating: Number(course.course_rating) || null,
    slope: Number(course.slope_rating) || null,
  }
}
