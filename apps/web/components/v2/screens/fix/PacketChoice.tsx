'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { Heading } from '../../Heading';
import type { ActionView } from '../../../../lib/v2/view/account-actions';
import type { PacketBodyView, PacketFramework } from '../../../../lib/v2/view/fix';
import { ActionControl } from '../account/ActionControl';
import { LiveActions } from '../account/LiveActions';
import { PacketActions } from '../segment/PacketActions';
import { FIX_WORKSPACE_COPY } from '../../../../lib/v2/copy/fix-workspace';
import { CodeSpans } from './CodeSpans';
import { DownloadText } from './DownloadText';
import styles from './FixScreen.module.css';

interface Choice {
  /** The framework the reader chose in the switch; null until they choose one. */
  chosen: PacketFramework | null;
  choose(framework: PacketFramework): void;
}

const ChoiceContext = createContext<Choice | null>(null);

/**
 * Which framework's body the fix page shows. The switch and the packet sit in different cards, so
 * the choice is held here, around both. Nothing is fetched on a choice: an open fix's bodies are
 * in the page (an audit nobody has kept cannot call the packet route).
 */
export function PacketChoice({ children }: { children: ReactNode }) {
  const [chosen, choose] = useState<PacketFramework | null>(null);
  return <ChoiceContext.Provider value={{ chosen, choose }}>{children}</ChoiceContext.Provider>;
}

/** The choice, for the switch; a switch outside `PacketChoice` would choose nothing. */
export function usePacketChoice(): Choice {
  const choice = useContext(ChoiceContext);
  if (choice === null) throw new Error('The framework switch is rendered outside PacketChoice');
  return choice;
}

/**
 * A body's block. Where it has both verify layers, its strict command (`exactLine`) is its own
 * element between the text above and below it, wrapping inside the packet box as that text does:
 * the command is whole in the page, for find-in-page and for selecting (CC-39 F4).
 */
function PacketBlock({ body }: { body: PacketBodyView }) {
  const at = body.exactLine;
  if (at === null) return <pre className={styles.packet}>{body.block}</pre>;
  const lines = body.block.split('\n');
  const part = (from: number, to: number) => lines.filter((_, i) => i >= from && i < to).join('\n');
  return (
    <div className={styles.packet} data-v2-packet-layers="">
      <pre className={styles.packetPart}>{part(0, at)}</pre>
      <pre className={styles.exactLine} data-v2-exact-check="">
        {lines[at]}
      </pre>
      <pre className={styles.packetPart}>{part(at + 1, lines.length)}</pre>
    </div>
  );
}

/**
 * The packet as written for the chosen framework: which stack it is for, the block, and the copy
 * and download buttons, which hand over that body's prompt. Before a choice, and outside
 * `PacketChoice`, it is the first body, the packet's own.
 */
export function ChosenPacket({
  bodies,
  download,
  ask,
  primary = true,
  technical = null,
}: {
  bodies: PacketBodyView[];
  download: string;
  /** Where the email ask leads; null where there is no keep bar to open. */
  ask: string | null;
  /** Copy is the page's one primary action, unless the page's head already has one. */
  primary?: boolean;
  /**
   * The live fix page's: what the packet says is wrong, folded with the block under "Technical
   * detail". Null shows the block open, with no such lines.
   */
  technical?: string[] | null;
}) {
  const chosen = useContext(ChoiceContext)?.chosen ?? null;
  const body = bodies.find((b) => b.key === chosen) ?? bodies[0]!;
  return (
    <>
      <div className={styles.hd}>
        <Heading level={2} size="s">
          The packet
        </Heading>
        <div className={styles.hdSub}>{body.stack}</div>
      </div>
      {technical === null ? (
        <PacketBlock body={body} />
      ) : (
        <details className={`${styles.fold} ${styles.packetFold}`} data-v2-technical="">
          <summary>{FIX_WORKSPACE_COPY.technical}</summary>
          {technical.map((l) => (
            <p key={l} className={styles.foldLine}>
              <CodeSpans line={l} className={styles.ledeCode} />
            </p>
          ))}
          <PacketBlock body={body} />
        </details>
      )}
      <PacketActions
        prompt={body.prompt}
        primary={primary}
        ask={ask}
        className={styles.actions}
        fix={{ type: 'prompt', fix_id: null, surface: 'fix_page' }}
      >
        <DownloadText text={body.prompt} filename={download}>
          Download as .md
        </DownloadText>
      </PacketActions>
    </>
  );
}

/**
 * The form that emails the fix to a developer. Its `framework` field is the body `ChosenPacket`
 * shows, so the mail holds the steps the reader is looking at.
 */
export function ChosenDeveloperForm({
  action,
  bodies,
}: {
  action: ActionView;
  bodies: PacketBodyView[];
}) {
  const chosen = useContext(ChoiceContext)?.chosen ?? null;
  const body = bodies.find((b) => b.key === chosen) ?? bodies[0]!;
  return (
    <LiveActions>
      <ActionControl action={{ ...action, fields: { ...action.fields, framework: body.key } }} />
    </LiveActions>
  );
}
