/**
 * Short normalized fingerprint of a poem text, used to detect duplicates
 * (same poem saved twice, or a catalog poem already in the library).
 */
export function poemTextSignature(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]/gi, '')
    .slice(0, 80)
}

export function findPoemByText(poems, text) {
  const sig = poemTextSignature(text)
  if (!sig) return undefined
  return poems.find((p) => poemTextSignature(p.text) === sig)
}
