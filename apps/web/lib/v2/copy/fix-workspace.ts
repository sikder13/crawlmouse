/**
 * The live fix page's one path (issue #515): the packet, send to developer, mark done, retest and
 * proof. These are the step headings and the words between them; each step's own sentences are
 * copy/ticket.ts's, view/fix.ts's and view/fix-proof-card.ts's.
 */
export const FIX_WORKSPACE_COPY = {
  path: 'Fix steps',
  send: 'Send to developer',
  markDone: 'Mark done',
  retest: 'Retest',
  technical: 'Technical detail',
  ticketDetail: 'What the ticket says',
  retestWaits: 'This fix is marked done. Retest is offered again once a re-check answers.',
  preview: {
    title: 'Proof preview',
    line: 'Nothing is proven yet. After the retest, this card shows what the re-check found.',
    after: 'Shown after the retest',
  },
} as const;

/** The id of the Retest step, which a copied ticket's Retest link opens. */
export const RETEST_ANCHOR = 'retest';
