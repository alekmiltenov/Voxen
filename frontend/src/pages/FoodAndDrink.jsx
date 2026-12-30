import { Coffee, Cookie, CupSoda, GlassWater, Sandwich, Utensils } from 'lucide-react'
import { PhraseBoard } from '../components/PhraseBoard.jsx'

const phrases = [
  { label: 'Water', icon: GlassWater, say: 'I would like some water' },
  { label: 'Coffee', icon: Coffee, say: 'I would like some coffee' },
  { label: 'Juice', icon: CupSoda, say: 'I would like some juice' },
  { label: 'Snack', icon: Cookie, say: 'I would like a snack' },
  { label: 'Light meal', icon: Sandwich, say: 'I would like a light meal' },
  { label: 'Full meal', icon: Utensils, say: 'I would like a full meal' },
]

export default function FoodAndDrink() {
  return <PhraseBoard title="Food & drink" phrases={phrases} />
}
