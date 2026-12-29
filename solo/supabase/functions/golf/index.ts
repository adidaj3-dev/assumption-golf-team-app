// The only way into High Roller Golf's database. Every call carries an access
// code: one for each player, and one for the coach, who looks after all of them
// and says which player each call is about. Everything is private to one player
// and the coach, except matches, which belong to the players in them. The coach
// can read a player's golf but never change it.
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
  const [person] = must(await db.from('people').select('role, player_id, read_at').eq('code_hash', hash))
  if (!person) throw new Refused(401, 'That code did not work. Check it and try again.')
  return person as { role: 'player' | 'coach'; player_id: string; read_at: string }
}

type Person = Awaited<ReturnType<typeof whoIs>>
type Body = Record<string, any>

// The coach's calls name a player. A coach made for testing only reaches the
// made-up players, and the real one only the real ones.
async function coachedPlayers(person: Person) {
  const all = must(await db.from('players').select('id, test').order('id')) as Body[]
  const { test } = all.find((p) => p.id === person.player_id)!
  return all.filter((p) => p.test === test).map((p) => p.id as string)
}

async function about(person: Person, player: unknown): Promise<Person> {
  if (person.role !== 'coach' || !player || player === person.player_id) return person
  if (!isId(player) || !(await coachedPlayers(person)).includes(player)) throw new Refused(404, 'Player not found.')
  const [row] = must(await db.from('people').select('role, player_id, read_at').eq('role', 'coach').eq('player_id', player))
  if (!row) throw new Refused(404, 'Player not found.')
  return row as Person
}

// Everyone the coach looks after, with how many of their messages are new.
async function listPlayers(person: Person) {
  if (person.role !== 'coach') throw new Refused(403, 'Only the coach can see this.')
  const ids = await coachedPlayers(person)
  const settings = must(await db.from('items').select('player_id, data').eq('id', 'settings').in('player_id', ids)) as Body[]
  const coach = must(await db.from('people').select('role, player_id, read_at').eq('role', 'coach').in('player_id', ids)) as Person[]
  return {
    players: await Promise.all(coach.sort((a, b) => a.player_id.localeCompare(b.player_id)).map(async (c) => ({
      id: c.player_id, name: settings.find((s) => s.player_id === c.player_id)?.data?.name || '', unread: await unreadFor(c),
    }))),
  }
}

async function unreadFor(person: Person) {
  const { count, error } = await db.from('messages').select('id', { count: 'exact', head: true })
    .eq('player_id', person.player_id).neq('author', person.role).gt('created_at', person.read_at)
  if (error) throw error
  return count || 0
}

async function me(person: Person) {
  return { role: person.role, player: person.player_id, unread: await unreadFor(person), courseSearch: !!Deno.env.get('GOLF_COURSE_API_KEY') }
}

async function sync(person: Person, { items = [], since = 0 }: Body) {
  if (!Array.isArray(items) || items.length > PAGE || !Number.isInteger(since)) throw new Refused(400, 'That could not be saved.')
  if (items.length) {
    if (person.role !== 'player') throw new Refused(403, 'Only the player can change this.')
    const rows = items.map((i: Body) => {
      if (!isId(i?.id) || !KINDS.includes(i.kind)) throw new Refused(400, 'That could not be saved.')
      return { player_id: person.player_id, id: i.id, kind: i.kind, data: i.deleted ? null : i.data, deleted: !!i.deleted }
    })
    must(await db.from('items').upsert(rows, { onConflict: 'player_id,id' }).select('id'))
  }
  const changed = must(await db.from('items').select('id, kind, data, deleted, seq').eq('player_id', person.player_id).gt('seq', since).order('seq').limit(PAGE))
  return { items: changed, cursor: changed.at(-1)?.seq ?? since, more: changed.length === PAGE }
}

async function listMessages(person: Person) {
  const rows = must(await db.from('messages').select('id, author, body, video_id, created_at').eq('player_id', person.player_id).order('created_at', { ascending: false }).limit(300))
  // Only up to the newest one sent back, so one arriving right now stays unread.
  if (rows.length && rows[0].created_at > person.read_at) {
    must(await db.from('people').update({ read_at: rows[0].created_at }).eq('player_id', person.player_id).eq('role', person.role).select('role'))
  }
  return { messages: rows.reverse() }
}

async function sendMessage(person: Person, { body, videoId }: Body) {
  const text = typeof body === 'string' ? body.trim() : ''
  if (!text || text.length > 4000) throw new Refused(400, 'Write a message first, up to 4,000 characters.')
  if (videoId) await findVideo(person, videoId)
  must(await db.from('messages').insert({ player_id: person.player_id, author: person.role, body: text, video_id: videoId || null }).select('id'))
  return listMessages(person)
}

async function deleteMessage(person: Person, { id }: Body) {
  if (!isId(id)) throw new Refused(400, 'Message not found.')
  must(await db.from('messages').delete().eq('id', id).eq('player_id', person.player_id).eq('author', person.role).select('id'))
  return listMessages(person)
}

async function findVideo(person: Person, id: unknown) {
  const [video] = isId(id) ? must(await db.from('videos').select('*').eq('player_id', person.player_id).eq('id', id)) : []
  if (!video) throw new Refused(404, 'Video not found.')
  return video
}

async function removeVideos(videos: Body[]) {
  if (!videos.length) return
  must(await bucket.remove(videos.map((v) => v.path)))
  must(await db.from('videos').delete().in('id', videos.map((v) => v.id)).select('id'))
}

// The free space is split evenly, so one player's swings never fill it for another.
async function videoRoom() {
  const { count, error } = await db.from('players').select('id', { count: 'exact', head: true }).eq('test', false)
  if (error) throw error
  return Math.floor(MAX_ALL_VIDEOS / Math.max(1, count || 0))
}

async function listVideos(person: Person) {
  const rows = must(await db.from('videos').select('*').eq('player_id', person.player_id).eq('status', 'ready').order('created_at', { ascending: false }))
  const links = rows.length ? must(await bucket.createSignedUrls(rows.map((r) => r.path), LINK_SECONDS)) : []
  return {
    videos: rows.map((r, i) => ({
      id: r.id, by: r.uploaded_by, description: r.description, size: r.size_bytes, createdAt: r.created_at, url: links[i].signedUrl,
    })),
    used: rows.reduce((total, r) => total + r.size_bytes, 0),
    limit: await videoRoom(),
    maxFile: MAX_VIDEO,
  }
}

async function startVideo(person: Person, { type, size, description }: Body) {
  if (typeof type !== 'string' || !/^video\/[\w.+-]+$/.test(type)) throw new Refused(400, 'That file is not a video.')
  if (!Number.isInteger(size) || size <= 0) throw new Refused(400, 'That video could not be read.')
  if (size > MAX_VIDEO) throw new Refused(413, 'Videos can be up to 50 MB. Trim it to just the swing and try again.')
  // Clear out uploads that were started and never finished.
  const dayAgo = new Date(Date.now() - 86400000).toISOString()
  await removeVideos(must(await db.from('videos').select('id, path').eq('player_id', person.player_id).eq('status', 'uploading').lt('created_at', dayAgo)))
  const sizes = must(await db.from('videos').select('size_bytes').eq('player_id', person.player_id))
  if (sizes.reduce((total, v) => total + v.size_bytes, 0) + size > await videoRoom()) {
    throw new Refused(507, 'Video storage is full. Delete an older video first.')
  }
  const id = crypto.randomUUID()
  const path = `${id}.${{ 'video/quicktime': 'mov', 'video/webm': 'webm' }[type] || 'mp4'}`
  const upload = must(await bucket.createSignedUploadUrl(path))
  must(await db.from('videos').insert({
    id, path, player_id: person.player_id, uploaded_by: person.role, size_bytes: size, description: String(description || '').trim().slice(0, 1000) || null,
  }).select('id'))
  return { id, uploadUrl: upload.signedUrl }
}

async function finishVideo(person: Person, { id }: Body) {
  const video = await findVideo(person, id)
  // Trust the stored file's size, not the size the phone claimed.
  const file = must(await bucket.list('', { search: video.path })).find((f) => f.name === video.path)
  if (!file) throw new Refused(409, 'The video did not finish uploading. Please try again.')
  must(await db.from('videos').update({ status: 'ready', size_bytes: file.metadata.size }).eq('id', id).select('id'))
  return listVideos(person)
}

async function deleteVideo(person: Person, { id }: Body) {
  const video = await findVideo(person, id)
  if (person.role !== 'player' && video.uploaded_by !== person.role) throw new Refused(403, 'Only the player can delete this.')
  await removeVideos([video])
  return listVideos(person)
}

// ---------------------------------------------------------------- live matches
const isText = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const isStrokes = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 20
const matchOut = (m: Body) => ({ ...m.data, id: m.id, by: m.created_by, status: m.status, result: m.result, createdAt: m.created_at, finishedAt: m.finished_at })

async function friendsOf(person: Person) {
  const all = must(await db.from('players').select('id, test')) as Body[]
  const mine = all.find((p) => p.id === person.player_id)
  const ids = all.filter((p) => p.id !== person.player_id && p.test === mine?.test).map((p) => p.id)
  if (!ids.length) return []
  const saved = must(await db.from('items').select('player_id, data').eq('id', 'settings').in('player_id', ids)) as Body[]
  return saved.filter((s) => s.data?.name).map((s) => ({ id: s.player_id, name: s.data.name, index: s.data.index ?? null }))
}

async function findMatch(person: Person, id: unknown) {
  const [match] = isId(id) ? must(await db.from('matches').select('*').eq('id', id).contains('player_ids', [person.player_id])) as Body[] : []
  if (!match) throw new Refused(404, 'Match not found. It may have been deleted.')
  return match
}
const onlyPlayers = (person: Person) => { if (person.role !== 'player') throw new Refused(403, 'Only the players can change a match.') }

async function matchWithScores(match: Body) {
  const rows = must(await db.from('match_scores').select('slot, hole, data').eq('match_id', match.id)) as Body[]
  const scores: Record<string, Body> = {}
  for (const r of rows) if (r.data) (scores[r.slot] ??= {})[r.hole] = r.data
  return { match: matchOut(match), scores }
}

async function listMatches(person: Person) {
  const rows = must(await db.from('matches').select('*').contains('player_ids', [person.player_id]).order('created_at', { ascending: false }).limit(100)) as Body[]
  return { matches: rows.map(matchOut), friends: person.role === 'player' ? await friendsOf(person) : [] }
}

async function createMatch(person: Person, { id, data }: Body) {
  onlyPlayers(person)
  const bad = new Refused(400, 'That match could not be started. Check the players and try again.')
  const players = data?.players
  if (!isId(id) || !isText(data?.name, 80) || !isText(data?.courseName, 80) || !isId(data?.format) || !['net', 'gross'].includes(data?.basis)) throw bad
  if (!Array.isArray(players) || players.length < 2 || players.length > 8 || !Array.isArray(data.sides) || JSON.stringify(data).length > 100000) throw bad
  const count = players[0]?.tee?.holes?.length
  if (![9, 18].includes(count)) throw bad
  for (const p of players) {
    if (!isId(p?.key) || !isText(p.name, 40) || !(p.index === null || Number.isFinite(p.index))) throw bad
    if (p.tee?.holes?.length !== count || !p.tee.holes.every((h: Body) => [3, 4, 5, 6].includes(h?.par))) throw bad
  }
  if (new Set(players.map((p) => p.key)).size !== players.length) throw bad
  const inApp = players.filter((p) => p.playerId).map((p) => p.playerId)
  const allowed = new Set([person.player_id, ...(await friendsOf(person)).map((f) => f.id)])
  if (new Set(inApp).size !== inApp.length || !inApp.includes(person.player_id) || !inApp.every((p) => allowed.has(p))) throw bad
  // Sent twice, on a poor signal, it is still one match.
  must(await db.from('matches').upsert({ id, created_by: person.player_id, player_ids: inApp, data }, { onConflict: 'id', ignoreDuplicates: true }).select('id'))
  return matchWithScores(await findMatch(person, id))
}

async function scoreMatch(person: Person, { id, changes }: Body) {
  onlyPlayers(person)
  const match = await findMatch(person, id)
  if (!Array.isArray(changes) || changes.length > 200) throw new Refused(400, 'That score could not be saved.')
  const slots = new Set(['wolf', ...match.data.players.map((p: Body) => p.key), ...match.data.sides.map((s: Body) => s.key)])
  const holes = match.data.players[0].tee.holes.length
  const rows = changes.map((c: Body) => {
    const ok = slots.has(c?.slot) && Number.isInteger(c.hole) && c.hole >= 0 && c.hole < holes && (c.data === null || c.slot === 'wolf' || isStrokes(c.data?.strokes))
    if (!ok || JSON.stringify(c.data).length > 500) throw new Refused(400, 'That score could not be saved.')
    return { match_id: id, slot: c.slot, hole: c.hole, data: c.data }
  })
  // Once a match is final its scores stand; the phone is shown the final result.
  if (rows.length && match.status === 'live') must(await db.from('match_scores').upsert(rows, { onConflict: 'match_id,slot,hole' }).select('hole'))
  return matchWithScores(match)
}

async function finishMatch(person: Person, { id, result }: Body) {
  onlyPlayers(person)
  const match = await findMatch(person, id)
  if (match.status === 'final') return matchWithScores(match)
  if (!isText(result?.headline, 200) || JSON.stringify(result).length > 5000) throw new Refused(400, 'That match could not be finished.')
  const finishedAt = new Date().toISOString()
  const { scores } = await matchWithScores(match)
  // Everyone who has the app gets the round in their own rounds and stats, if
  // they played their own ball.
  const played = match.data.ownRound ? match.data.players.filter((p: Body) => p.playerId && scores[p.key]) : []
  const rounds = played.map((p: Body) => ({
    player_id: p.playerId, id: `m-${id}`.slice(0, 64), kind: 'rounds', deleted: false,
    data: {
      id: `m-${id}`.slice(0, 64), courseId: match.data.courseId, courseName: match.data.courseName, type: 'match', matchId: id,
      tee: p.tee.name, holes: p.tee.holes, rating: p.tee.rating, slope: p.tee.slope, index: p.index, courseHandicap: p.courseHandicap ?? null,
      scores: p.tee.holes.map((_: unknown, i: number) => scores[p.key][i] || null), startedAt: match.created_at, completedAt: finishedAt,
    },
  }))
  if (rounds.length) must(await db.from('items').upsert(rounds, { onConflict: 'player_id,id' }).select('id'))
  must(await db.from('matches').update({ status: 'final', result, finished_at: finishedAt }).eq('id', id).select('id'))
  return matchWithScores(await findMatch(person, id))
}

async function reopenMatch(person: Person, { id }: Body) {
  onlyPlayers(person)
  await findMatch(person, id)
  must(await db.from('matches').update({ status: 'live', result: null, finished_at: null }).eq('id', id).select('id'))
  return matchWithScores(await findMatch(person, id))
}

async function deleteMatch(person: Person, { id }: Body) {
  onlyPlayers(person)
  const match = await findMatch(person, id)
  if (match.created_by !== person.player_id) throw new Refused(403, 'Only the player who set up the match can delete it.')
  must(await db.from('matches').delete().eq('id', id).select('id'))
  return { deleted: true }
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
        name: `${t.tee_name}${t.gender === 'female' ? ' (women)' : ''}`,
        rating: Number(t.course_rating) || null,
        slope: Number(t.slope_rating) || null,
        front: { rating: Number(t.front_course_rating) || null, slope: Number(t.front_slope_rating) || null },
        back: { rating: Number(t.back_course_rating) || null, slope: Number(t.back_slope_rating) || null },
        holes: t.holes.map((h: Body) => ({ par: h.par, yards: Number.isInteger(h.yardage) && h.yardage > 0 ? h.yardage : null, si: Number.isInteger(h.handicap) && h.handicap > 0 ? h.handicap : null })),
      })),
  }
}

const ACTIONS: Record<string, (person: Person, body: Body) => Promise<unknown>> = {
  me,
  players: listPlayers,
  sync,
  'messages.list': listMessages,
  'messages.send': sendMessage,
  'messages.delete': deleteMessage,
  'videos.list': listVideos,
  'videos.start': startVideo,
  'videos.finish': finishVideo,
  'videos.delete': deleteVideo,
  'matches.list': listMatches,
  'matches.get': async (person, { id }) => matchWithScores(await findMatch(person, id)),
  'matches.create': createMatch,
  'matches.score': scoreMatch,
  'matches.finish': finishMatch,
  'matches.reopen': reopenMatch,
  'matches.delete': deleteMatch,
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
    return reply(200, await action(await about(person, body.player), body))
  } catch (err) {
    if (err instanceof Refused) return reply(err.status, { error: err.message })
    console.error(err)
    return reply(500, { error: 'Something went wrong. Please try again.' })
  }
})
