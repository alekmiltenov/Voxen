import { Screen } from '../../components/Screen.jsx'
import { Tile } from '../../components/Tile.jsx'
import { inRows, LAST, useColumns, useScreen } from '../../navigation/useScreen.js'

const isWide = ({ buttons = [], wide }) => wide || buttons.length > 3

// Two cards next to each other where they fit. A card with many buttons has the whole width for itself.
function inLines(cards, columns) {
  const lines = []
  for (const card of cards) {
    const line = lines.at(-1)
    if (line && line.length < columns && !isWide(card) && !isWide(line[0])) line.push(card)
    else lines.push([card])
  }
  return lines
}

function Card({ title, hint, value, body, buttons = [], columns, nav }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {hint && <p>{hint}</p>}
      {body}
      {inRows(buttons, columns).map((row, i) => (
        <div className="card-buttons" key={i}>
          {row.map(({ id, sign, name, label, detail, icon, tone, isOn, isAtEnd }) => sign ? (
            <button key={id} type="button" className="step" aria-label={name} aria-disabled={isAtEnd} {...nav.tile(id)}>{sign}</button>
          ) : (
            <Tile key={id} label={label} detail={detail} icon={icon} tone={tone} aria-label={name} aria-pressed={isOn} {...nav.tile(id)} />
          ))}
          {value !== undefined && <output>{value}</output>}
        </div>
      ))}
    </section>
  )
}

// A section of the settings: the tabs that lead to the others, and its cards, see cards.js.
export function SettingsScreen({ tabs, cards, rows: customRows, note, children }) {
  const columns = useColumns(5, 3, 2)
  const lineColumns = useColumns(2, 1, 1)
  const tabColumns = useColumns(5, 3, 2)
  const lines = cards ? inLines(cards, lineColumns) : []
  const rows = customRows ?? lines.flatMap((line) => (isWide(line[0]) ? inRows(line[0].buttons ?? [], columns) : [line.flatMap(({ buttons = [] }) => buttons)]))
  const tabRows = tabs.length > 1 ? inRows(tabs, tabColumns) : []
  const nav = useScreen([...tabRows, ...rows], { back: LAST })
  return (
    <Screen title="Settings" nav={nav} note={note} direct>
      {tabRows.length > 0 && (
        <nav className="tabs" aria-label="Settings sections">
          {tabRows.map((row, i) => (
            <div className="row" key={i}>
              {row.map(({ id, label, icon, isOn }) => <Tile key={id} label={label} icon={icon} aria-pressed={isOn} {...nav.tile(id)} />)}
            </div>
          ))}
        </nav>
      )}
      {children ? children(nav) : (
        <div className="cards">
          {lines.map((line) => (
            <div className="cards-line" key={line[0].id}>
              {line.map((card) => <Card key={card.id} {...card} columns={columns} nav={nav} />)}
            </div>
          ))}
        </div>
      )}
    </Screen>
  )
}
