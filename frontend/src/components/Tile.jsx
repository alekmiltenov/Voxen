// A large button. tone: 'primary' for the main action of a screen, 'danger' only for emergencies.
export function Tile({ icon: Icon, label, detail, tone, wide, ...button }) {
  return (
    <button type="button" className="tile" data-tone={tone} data-wide={wide} {...button}>
      <span className="tile-face">
        {Icon && <Icon className="tile-icon" aria-hidden />}
        <span className="tile-text">
          <span className="tile-label" data-long={/.{41}/.test(label) ? 'text' : /\S{13}/.test(label) ? 'word' : undefined}>{label}</span>{' '}
          {detail && <span className="tile-detail">{detail}</span>}
        </span>
      </span>
    </button>
  )
}

// Rows of tiles. An item is what useGridNav needs, { id, run, disabled }, and what the tile shows.
export function Rows({ rows, nav }) {
  return (
    <div className="rows">
      {rows.map((row, i) => (
        <div className="row" key={i}>
          {row.map(({ id, run: _, ...look }) => <Tile key={id} {...look} {...nav.tile(id)} />)}
        </div>
      ))}
    </div>
  )
}
