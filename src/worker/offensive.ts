import {
  DataSet,
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
  pattern,
} from 'obscenity';

// The English dataset misses these slurs. The word boundaries keep raccoon, tycoon, spicy and Pakistan clean.
const EXTRA = ['spic', 'coon', 'wetback', 'beaner', 'paki', 'gook'];

const dataset = EXTRA.reduce(
  (set, word) =>
    set.addPhrase((phrase) =>
      phrase.setMetadata({ originalWord: word }).addPattern(pattern`|${word}|`),
    ),
  new DataSet<{ originalWord: string }>().addAll(englishDataset),
);

const matcher = new RegExpMatcher({
  ...dataset.build(),
  ...englishRecommendedTransformers,
});

/** Whether any of the texts, a token name or ticker, is offensive. Launchpads let anyone pick a name, so every list of other people's tokens goes through this. The text is also checked with spaces and separators taken out, since the matcher misses letters spread apart. */
export const isOffensive = (...texts: readonly (string | null | undefined)[]) =>
  texts.some(
    (text) =>
      typeof text === 'string' &&
      (matcher.hasMatch(text) ||
        matcher.hasMatch(text.replace(/[\s._\-*]+/g, ''))),
  );
