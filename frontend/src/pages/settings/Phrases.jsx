import { ArrowDown, ArrowUp, Check, Download, Pencil, Plus, Trash2, Undo2, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { Tile } from '../../components/Tile.jsx'
import { parsePhrases, phrases, usePhrases } from '../../talk/phrases.js'
import { SettingsScreen } from './SettingsScreen.jsx'

export function PhrasesSettings({ tabs }) {
  const list = usePhrases()
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(null) // { index, text }
  const [undo, setUndo] = useState(null) // { label, list }
  const [note, setNote] = useState('')
  const fileInput = useRef(null)

  function add() {
    const text = draft.trim()
    if (!text) return
    phrases.set([...list, text])
    setDraft('')
    setNote('')
  }

  function saveEdit() {
    if (!editing) return
    const text = editing.text.trim()
    if (!text) return
    phrases.set(list.map((item, i) => (i === editing.index ? text : item)))
    setEditing(null)
    setNote('')
  }

  function move(index, delta) {
    const target = index + delta
    if (target < 0 || target >= list.length) return
    const next = [...list]
    ;[next[index], next[target]] = [next[target], next[index]]
    phrases.set(next)
    if (editing?.index === index) setEditing({ ...editing, index: target })
    else if (editing?.index === target) setEditing({ ...editing, index })
  }

  function remove(index) {
    setUndo({ label: `Removed "${list[index]}"`, list })
    phrases.set(list.filter((_, i) => i !== index))
    if (editing?.index === index) setEditing(null)
    setNote('')
  }

  function restore() {
    if (!undo) return
    phrases.set(undo.list)
    setUndo(null)
    setNote('')
  }

  function exportFile() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' }))
    Object.assign(document.createElement('a'), { href: url, download: 'voxen-phrases.json' }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function openImport() {
    fileInput.current?.click()
  }

  async function importFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const imported = parsePhrases(await file.text())
    if (!imported.length) return setNote('No phrases found in that file')
    setUndo({ label: `Imported ${imported.length} phrases`, list })
    phrases.set(imported)
    setNote('')
  }

  const topRow = [
    { id: 'add', label: 'Add', icon: Plus, tone: 'primary', disabled: !draft.trim(), run: add },
    ...(undo ? [{ id: 'undo', label: 'Undo', icon: Undo2, run: restore }] : []),
    { id: 'export', label: 'Export', icon: Download, disabled: !list.length, run: exportFile },
    { id: 'import', label: 'Import', icon: Upload, run: openImport },
  ]

  const itemRows = list.map((text, i) => (
    editing?.index === i
      ? [
          { id: `save-${i}`, label: 'Save', icon: Check, tone: 'primary', disabled: !editing.text.trim(), run: saveEdit },
          { id: `cancel-${i}`, label: 'Cancel', icon: X, run: () => setEditing(null) },
        ]
      : [
          { id: `up-${i}`, name: `Move up: ${text}`, icon: ArrowUp, disabled: i === 0, run: () => move(i, -1) },
          { id: `down-${i}`, name: `Move down: ${text}`, icon: ArrowDown, disabled: i === list.length - 1, run: () => move(i, 1) },
          { id: `edit-${i}`, name: `Edit: ${text}`, icon: Pencil, run: () => setEditing({ index: i, text }) },
          { id: `remove-${i}`, name: `Remove: ${text}`, icon: Trash2, run: () => remove(i) },
        ]
  ))

  return (
    <SettingsScreen tabs={tabs} rows={[topRow, ...itemRows]} note={note || undo?.label || ''}>
      {(nav) => (
        <>
          <section className="card">
            <h2>Phrases</h2>
            <p>Shown on the Phrases screen, in this order. Stored on this device.</p>
            <div className="phrase-toolbar">
              <input
                type="text"
                className="text-input"
                aria-label="New phrase"
                placeholder="Write a new phrase"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && (event.preventDefault(), add())}
              />
              <div className="phrase-toolbar-buttons">
                {topRow.map(({ id, label, icon, tone }) => (
                  <Tile key={id} label={label} icon={icon} tone={tone} {...nav.tile(id)} />
                ))}
              </div>
              <input ref={fileInput} type="file" accept=".json,.txt,application/json,text/plain" hidden onChange={importFile} />
            </div>
          </section>
          <div className="phrase-list">
            {list.map((text, i) => (
              <div className="phrase-item" key={i}>
                {editing?.index === i ? (
                  <input
                    type="text"
                    className="text-input"
                    aria-label="Edit phrase"
                    value={editing.text}
                    autoFocus
                    onChange={(event) => setEditing({ index: i, text: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        saveEdit()
                      } else if (event.key === 'Escape') {
                        event.preventDefault()
                        setEditing(null)
                      }
                    }}
                  />
                ) : (
                  <span className="phrase-text">{text}</span>
                )}
                <div className="phrase-actions">
                  {itemRows[i].map(({ id, label, name, icon: Icon, tone }) => (
                    <button key={id} type="button" className="icon-button" data-tone={tone} aria-label={name ?? label} {...nav.tile(id)}>
                      <Icon aria-hidden />
                      {label && <span>{label}</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {!list.length && <p className="empty-note">No phrases yet. Add one above or import a file.</p>}
          </div>
        </>
      )}
    </SettingsScreen>
  )
}
