import { PhraseBoard } from '../components/PhraseBoard.jsx'

const sentences = [
  'Please come here', 'I am not comfortable', 'Please turn me',
  'I need the toilet', 'I am cold', 'I am too warm',
  'Yes', 'No', 'Thank you',
]

export default function Phrases() {
  return <PhraseBoard title="Phrases" phrases={sentences.map((say) => ({ label: say, say }))} />
}
