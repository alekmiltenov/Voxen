import { PhraseBoard } from '../components/PhraseBoard.jsx'
import { usePhrases } from '../talk/phrases.js'

export default function Phrases() {
  const list = usePhrases()
  return <PhraseBoard title="Phrases" phrases={list.map((say) => ({ label: say, say }))} />
}
