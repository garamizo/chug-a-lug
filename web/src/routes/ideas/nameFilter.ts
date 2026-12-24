function normalize(text: string) {
  return text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/['’‘]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function matchesPart(term: string, word: string) {
  if (word.includes(term)) return true;
  const limit = term.length >= 8 ? 2 : term.length >= 4 ? 1 : 0;
  if (!limit || term.length > word.length + limit) return false;

  // Edit distance with adjacent swaps. A zero first row and any ending column
  // let the typed part match anywhere inside a longer word.
  let previous = Array<number>(word.length + 1).fill(0);
  let older = previous;
  for (let i = 1; i <= term.length; i++) {
    const row = [i];
    for (let j = 1; j <= word.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, previous[j] + 1,
        previous[j - 1] + Number(term[i - 1] !== word[j - 1]));
      if (i > 1 && j > 1 && term[i - 1] === word[j - 2] && term[i - 2] === word[j - 1]) {
        row[j] = Math.min(row[j], older[j - 2] + 1);
      }
    }
    older = previous;
    previous = row;
  }
  return previous.some(distance => distance <= limit);
}

export function nameFilter(query: string) {
  const search = normalize(query);
  if (!search) return () => true;
  const terms = search.split(' ');
  const compact = terms.join('');
  return (name: string) => {
    const title = normalize(name);
    if (title.replaceAll(' ', '').includes(compact)) return true;
    const words = title.split(' ');
    return terms.every(term => words.some(word => matchesPart(term, word)));
  };
}
