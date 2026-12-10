// Release names are untrusted text: they are only split and compared here, never interpreted.
const tokensOf = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t !== '');

/** Words of a term, as compared with the words of a release name. Empty when the term holds no letter or digit. */
export function termTokens(term: string): string[] {
  return tokensOf(term);
}

/** True when the title holds the term as whole words, in order: `AD` matches `S01.AD.MULTI`, never `Madagascar` or `ADD`. */
export function hasExcludedTerm(title: string, terms: readonly string[]): boolean {
  const words = tokensOf(title);
  return terms.some((term) => {
    const wanted = tokensOf(term);
    if (wanted.length === 0) return false;
    for (let i = 0; i + wanted.length <= words.length; i++) {
      if (wanted.every((w, j) => words[i + j] === w)) return true;
    }
    return false;
  });
}
