import { useEffect, useState } from 'react'
import { api } from '../api.js'
import CoursePicker, { BackupCredit, fromBackup } from '../components/CoursePicker.jsx'
import { ui } from '../components/scheduleUi.jsx'

const total = (holes, key) => holes.reduce((sum, h) => sum + (h[key] || 0), 0)

// Look up any course before playing it on the sim. One we don't have yet is
// saved for the whole team, with every tee, once a tee is picked.
export default function CourseLibrary() {
  const [courses, setCourses] = useState([])
  const [picked, setPicked] = useState({ id: '', name: '' })
  const [course, setCourse] = useState(null)
  const [error, setError] = useState(null)

  const loadCourses = () => api('/courses').then(setCourses).catch((err) => setError(err.message))
  useEffect(() => { loadCourses() }, [])

  useEffect(() => {
    setCourse(null)
    if (!picked.id) return
    let active = true
    setError(null)
    api(`/courses/${picked.id}`).then((c) => active && setCourse(c)).catch((err) => active && setError(err.message))
    return () => { active = false }
  }, [picked.id])

  function pick(next) {
    setPicked(next)
    if (next.id && !courses.some((c) => c.id === next.id)) loadCourses() // a new course, with all its tees
  }

  return (
    <div style={ui.page}>
      <h2 style={ui.heading}>Find a course</h2>
      <p style={ui.muted}>Search by course name. If we don&apos;t have it yet, pick a tee and it&apos;s saved for the whole team with every tee.</p>
      <CoursePicker value={picked.id} savedCourses={picked.name ? [...courses.filter((c) => c.id !== picked.id), picked] : courses} onSelect={pick} />
      {error && <p style={ui.error} role="alert">{error}</p>}
      {picked.id && !course && !error && <p style={ui.muted}>Loading…</p>}
      {course && <Card course={course} />}
    </div>
  )
}

function Card({ course }) {
  const { holes } = course
  const facts = [
    `Par ${total(holes, 'par')}`,
    total(holes, 'yardage') > 0 && `${total(holes, 'yardage').toLocaleString()} yards`,
    course.course_rating && course.slope_rating && `rating ${course.course_rating}, slope ${course.slope_rating}`,
  ].filter(Boolean).join(', ')
  return (
    <>
      <p style={{ margin: '1rem 0 0.6rem', fontWeight: 650 }}>{facts}</p>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums' }}>
        <thead><tr>{['Hole', 'Par', 'Yards', 'Handicap'].map((h) => <th key={h} style={styles.cell}>{h}</th>)}</tr></thead>
        <tbody>
          {holes.map((h) => (
            <tr key={h.hole_number} style={styles.line}>
              <td style={styles.cell}>{h.hole_number}</td>
              <td style={styles.cell}>{h.par}</td>
              <td style={styles.cell}>{h.yardage || '–'}</td>
              <td style={styles.cell}>{h.handicap || '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {fromBackup(course.external_id) && <BackupCredit />}
    </>
  )
}

const styles = {
  cell: { padding: '0.45rem 0.3rem', textAlign: 'center' },
  line: { borderTop: '1px solid rgba(128, 128, 128, 0.35)' },
}
