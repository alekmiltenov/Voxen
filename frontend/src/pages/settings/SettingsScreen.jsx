import { Screen } from '../../components/Screen.jsx'
import { Tile } from '../../components/Tile.jsx'
import { inRows, LAST, useColumns, useScreen } from '../../navigation/useScreen.js'

const isWide = ({ buttons }) => buttons.length > 3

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

function Card({ title, hint, value, buttons, columns, nav }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {typeof hint === 'string' ? <p>{hint}</p> : hint}
      {inRows(buttons, columns).map((row, i) => (
        <div className="card-buttons" key={i}>
          {row.map(({ id, sign, name, label, detail, icon, isOn, isAtEnd }) => sign ? (
            <button key={id} type="button" className="step" aria-label={name} aria-disabled={isAtEnd} {...nav.tile(id)}>{sign}</button>
          ) : (
            <Tile key={id} label={label} detail={detail} icon={icon} aria-label={name} aria-pressed={isOn} {...nav.tile(id)} />
          ))}
          {value !== undefined && <output>{value}</output>}
        </div>
      ))}
    </section>
  )
}

// A section of the settings: the tabs that lead to the others, and its cards, see cards.js.
export function SettingsScreen({ tabs, cards }) {
  const columns = useColumns(5, 3, 2)
  const lines = inLines(cards, useColumns(2, 1, 1))
  const rows = lines.flatMap((line) => (isWide(line[0]) ? inRows(line[0].buttons, columns) : [line.flatMap(({ buttons }) => buttons)]))
  const nav = useScreen(tabs.length > 1 ? [tabs, ...rows] : rows, { back: LAST })
  return (
    <Screen title="Settings" nav={nav} direct>
      {tabs.length > 1 && (
        <nav className="tabs">
          {tabs.map(({ id, label, icon, isOn }) => <Tile key={id} label={label} icon={icon} aria-pressed={isOn} {...nav.tile(id)} />)}
        </nav>
      )}
      <div className="cards">
        {lines.map((line) => (
          <div className="cards-line" key={line[0].id}>
            {line.map((card) => <Card key={card.id} {...card} columns={columns} nav={nav} />)}
          </div>
        ))}
      </div>
    </Screen>
  )
}
