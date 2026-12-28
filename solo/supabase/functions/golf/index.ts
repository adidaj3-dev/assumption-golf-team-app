// The only way into High Roller Golf's database. Every call carries an access
// code; there are two, one for the player and one for the coach they message.
// The coach can read the player's golf but never change it.
import { createClient } from 'npm:@supabase/supabase-js@2'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const bucket = db.storage.from('videos')

const MB = 1024 * 1024
const MAX_VIDEO = 50 * MB // the free plan's limit for one file
// The free plan's 1 GB is shared with the team app's videos.
const MAX_ALL_VIDEOS = 250 * MB
const LINK_SECONDS = 3600
const PAGE = 500
const KINDS = ['rounds', 'courses', 'combines', 'drillLogs', 'settings']

class Refused extends Error {
  constructor(public status: number, message: string) { super(message) }
}
const must = <T>({ data, error }: { data: T; error: unknown }): NonNullable<T> => {
  if (error) throw error
  return data as NonNullable<T>
}
const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,64}$/.test(v)

async function whoIs(code: string | null) {
  // Typed on a phone: ignore case, spaces and dashes.
  const clean = (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clean))
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  const [person] = must(await db.from('people').select('role, read_at').eq('code_hash', hash))
  if (!person) throw new Refused(401, 'That code did not work. Check it and try again.')
  return person as { role: 'player' | 'coach'; read_at: string }
}

type Person = Awaited<ReturnType<typeof whoIs>>
type Body = Record<string, any>

async function me(person: Person) {
  const { count, error } = await db.from('messages').select('id', { count: 'exact', head: true })
    .neq('author', person.role).gt('created_at', person.read_at)
  if (error) throw error
  return { role: person.role, unread: count || 0, courseSearch: !!Deno.env.get('GOLF_COURSE_API_KEY') }
}

async function sync(person: Person, { items = [], since = 0 }: Body) {
  if (!Array.isArray(items) || items.length > PAGE || !Number.isInteger(since)) throw new Refused(400, 'That could not be saved.')
  if (items.length) {
    if (person.role !== 'player') throw new Refused(403, 'Only the player can change this.')
    const rows = items.map((i: Body) => {
      if (!isId(i?.id) || !KINDS.includes(i.kind)) throw new Refused(400, 'That could not be saved.')
      return { id: i.id, kind: i.kind, data: i.deleted ? null : i.data, deleted: !!i.deleted }
    })
    must(await db.from('items').upsert(rows).select('id'))
  }
  const changed = must(await db.from('items').select('id, kind, data, deleted, seq').gt('seq', since).order('seq').limit(PAGE))
  return { items: changed, cursor: changed.at(-1)?.seq ?? since, more: changed.length === PAGE }
}

async function listMessages(person: Person) {
  const rows = must(await db.from('messages').select('id, author, body, video_id, created_at').order('created_at', { ascending: false }).limit(300))
  // Only up to the newest one sent back, so one arriving right now stays unread.
  if (rows.length && rows[0].created_at > person.read_at) {
    must(await db.from('people').update({ read_at: rows[0].created_at }).eq('role', person.role).select('role'))
  }
  return { messages: rows.reverse() }
}

async function sendMessage(person: Person, { body, videoId }: Body) {
  const text = typeof body === 'string' ? body.trim() : ''
  if (!text || text.length > 4000) throw new Refused(400, 'Write a message first, up to 4,000 characters.')
  if (videoId) await findVideo(videoId)
  must(await db.from('messages').insert({ author: person.role, body: text, video_id: videoId || null }).select('id'))
  return listMessages(person)
}

async function deleteMessage(person: Person, { id }: Body) {
  if (!isId(id)) throw new Refused(400, 'Message not found.')
  must(await db.from('messages').delete().eq('id', id).eq('author', person.role).select('id'))
  return listMessages(person)
}

async function findVideo(id: unknown) {
  const [video] = isId(id) ? must(await db.from('videos').select('*').eq('id', id)) : []
  if (!video) throw new Refused(404, 'Video not found.')
  return video
}

async function removeVideos(videos: Body[]) {
  if (!videos.length) return
  must(await bucket.remove(videos.map((v) => v.path)))
  must(await db.from('videos').delete().in('id', videos.map((v) => v.id)).select('id'))
}

async function listVideos() {
  const rows = must(await db.from('videos').select('*').eq('status', 'ready').order('created_at', { ascending: false }))
  const links = rows.length ? must(await bucket.createSignedUrls(rows.map((r) => r.path), LINK_SECONDS)) : []
  return {
    videos: rows.map((r, i) => ({
      id: r.id, by: r.uploaded_by, description: r.description, size: r.size_bytes, createdAt: r.created_at, url: links[i].signedUrl,
    })),
    used: rows.reduce((total, r) => total + r.size_bytes, 0),
    limit: MAX_ALL_VIDEOS,
    maxFile: MAX_VIDEO,
  }
}

async function startVideo(person: Person, { type, size, description }: Body) {
  if (typeof type !== 'string' || !/^video\/[\w.+-]+$/.test(type)) throw new Refused(400, 'That file is not a video.')
  if (!Number.isInteger(size) || size <= 0) throw new Refused(400, 'That video could not be read.')
  if (size > MAX_VIDEO) throw new Refused(413, 'Videos can be up to 50 MB. Trim it to just the swing and try again.')
  // Clear out uploads that were started and never finished.
  const dayAgo = new Date(Date.now() - 86400000).toISOString()
  await removeVideos(must(await db.from('videos').select('id, path').eq('status', 'uploading').lt('created_at', dayAgo)))
  const sizes = must(await db.from('videos').select('size_bytes'))
  if (sizes.reduce((total, v) => total + v.size_bytes, 0) + size > MAX_ALL_VIDEOS) {
    throw new Refused(507, 'Video storage is full. Delete an older video first.')
  }
  const id = crypto.randomUUID()
  const path = `${id}.${{ 'video/quicktime': 'mov', 'video/webm': 'webm' }[type] || 'mp4'}`
  const upload = must(await bucket.createSignedUploadUrl(path))
  must(await db.from('videos').insert({
    id, path, uploaded_by: person.role, size_bytes: size, description: String(description || '').trim().slice(0, 1000) || null,
  }).select('id'))
  return { id, uploadUrl: upload.signedUrl }
}

async function finishVideo({ id }: Body) {
  const video = await findVideo(id)
  // Trust the stored file's size, not the size the phone claimed.
  const file = must(await bucket.list('', { search: video.path })).find((f) => f.name === video.path)
  if (!file) throw new Refused(409, 'The video did not finish uploading. Please try again.')
  must(await db.from('videos').update({ status: 'ready', size_bytes: file.metadata.size }).eq('id', id).select('id'))
  return listVideos()
}

async function deleteVideo(person: Person, { id }: Body) {
  const video = await findVideo(id)
  if (person.role !== 'player' && video.uploaded_by !== person.role) throw new Refused(403, 'Only the player can delete this.')
  await removeVideos([video])
  return listVideos()
}

// ------------------------------------------------------------ course database
async function courseApi(path: string) {
  const key = Deno.env.get('GOLF_COURSE_API_KEY')
  if (!key) throw new Refused(503, 'Course search is not turned on. Add the course by hand.')
  const res = await fetch(`https://api.golfcourseapi.com${path}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10000),
  }).catch(() => null)
  if (res?.status === 429) throw new Refused(429, 'Course search has reached its limit for today. Try tomorrow, or add the course by hand.')
  if (!res?.ok) throw new Refused(502, 'Course search is not answering. Try again, or add the course by hand.')
  return res.json()
}
const courseName = (c: Body) => [...new Set([c.club_name, c.course_name].filter(Boolean))].join(', ')

async function searchCourses({ query }: Body) {
  const q = String(query || '').trim().slice(0, 80)
  if (q.length < 3) return { courses: [] }
  const { courses } = await courseApi(`/v1/search?search_query=${encodeURIComponent(q)}`)
  return {
    courses: (courses || []).slice(0, 15).map((c: Body) => ({
      id: String(c.id), name: courseName(c), place: [c.location?.city, c.location?.state].filter(Boolean).join(', '),
    })),
  }
}

async function getCourse({ id }: Body) {
  if (!isId(id)) throw new Refused(404, 'Course not found.')
  const data = await courseApi(`/v1/courses/${id}`)
  const course = data.course || data
  const tees = Object.entries(course.tees || {}).flatMap(([gender, list]) => ((list as Body[]) || []).map((t) => ({ ...t, gender })) as Body[])
  return {
    name: courseName(course),
    tees: tees
      .filter((t) => t.tee_name && [9, 18].includes(t.holes?.length) && t.holes.every((h: Body) => [3, 4, 5, 6].includes(h.par)))
      .map((t) => ({
        name: `${t.tee_name}${t.gender === 'female' ? " (women's)" : ''}`,
        rating: Number(t.course_rating) || null,
        slope: Number(t.slope_rating) || null,
        holes: t.holes.map((h: Body) => ({ par: h.par, yards: Number.isInteger(h.yardage) && h.yardage > 0 ? h.yardage : null })),
      })),
  }
}

const ACTIONS: Record<string, (person: Person, body: Body) => Promise<unknown>> = {
  me,
  sync,
  'messages.list': listMessages,
  'messages.send': sendMessage,
  'messages.delete': deleteMessage,
  'videos.list': listVideos,
  'videos.start': startVideo,
  'videos.finish': (_, body) => finishVideo(body),
  'videos.delete': deleteVideo,
  'courses.search': (_, body) => searchCourses(body),
  'courses.get': (_, body) => getCourse(body),
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-access-code',
  'Access-Control-Max-Age': '86400',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS })
  const reply = (status: number, data: unknown) => Response.json(data, { status, headers: { ...CORS, 'Cache-Control': 'no-store' } })
  try {
    if (req.method !== 'POST') throw new Refused(405, 'Not allowed.')
    const person = await whoIs(req.headers.get('x-access-code'))
    const body = await req.json().catch(() => ({}))
    const action = Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null
    if (!action) throw new Refused(400, 'Unknown request.')
    return reply(200, await action(person, body))
  } catch (err) {
    if (err instanceof Refused) return reply(err.status, { error: err.message })
    console.error(err)
    return reply(500, { error: 'Something went wrong. Please try again.' })
  }
})
