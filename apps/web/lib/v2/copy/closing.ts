/**
 * The closing block's words, on Home and Product (notes 101, 110): the example's card and the
 * reader's. One module, so the two pages cannot say it differently.
 */
export const CLOSING_COPY = {
  example: 'Example',
  technical: 'Technical SEO',
  ai: 'AI readability',
  /** The reader's side, for the number of grades the example shows. */
  away: (grades: number) =>
    grades > 1 ? 'Your letters, a few minutes away' : 'Your letter, a few minutes away',
} as const;
