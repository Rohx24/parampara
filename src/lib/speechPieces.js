const MAX_PIECE = 220;

/**
 * Splits text at sentence ends, so the first sentence can play while the rest is
 * still being made. Later sentences are grouped, which sounds smoother.
 */
export function speechPieces(text) {
  const sentences = text.trim().split(/(?<=[.!?।॥…]["'”’)]*)\s+|\s*\n+\s*/u).filter(Boolean);
  const pieces = [];
  for (const sentence of sentences) {
    const last = pieces.at(-1);
    // The opening piece only grows while it is too short to cover the next request.
    const room = pieces.length === 1 ? last.length < 25 : last && last.length + sentence.length < MAX_PIECE;
    if (room) pieces[pieces.length - 1] = `${last} ${sentence}`;
    else pieces.push(sentence);
  }
  return pieces;
}
