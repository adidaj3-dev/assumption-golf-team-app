export function ComingSoon({ title, children }) {
  return (
    <div className="panel">
      <h2>{title}</h2>
      <p>{children}</p>
      <p className="panel-note">This section is being built.</p>
    </div>
  )
}

export function WinterHome() {
  return (
    <div className="home">
      <header className="home-head">
        <h1>Winter / Sim</h1>
        <p>The simulator section is next, once Fall and Spring are finished.</p>
      </header>
      <div className="panel winter-plan">
        <h2>What will be here</h2>
        <ul>
          <li><strong>Bay schedule</strong> for players and groups, set by the coach</li>
          <li><strong>Weekly combines</strong> for the men's and women's teams</li>
          <li><strong>Weekly tournament</strong> with a running leaderboard for each team</li>
        </ul>
      </div>
    </div>
  )
}
