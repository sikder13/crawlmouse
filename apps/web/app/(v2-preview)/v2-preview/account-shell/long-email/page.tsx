import { Card, Heading } from '../../../../../components/v2';
import { AccountBlock, AccountShell } from '../../../../../components/v2/AccountShell';
import styles from '../../_preview/PreviewFrame.module.css';
import { LONG_EMAIL, shellPreview } from '../../_preview/accounts';
import { previewOnly } from '../../_preview/guard';

/**
 * The rail of a reader whose address is wider than the rail, on a desktop and in the phone's menu.
 * It has no plan card, so on a phone the whole menu fits one screen and its picture shows the foot.
 */
export default function AccountShellLongEmailPreview() {
  previewOnly();
  const shell = shellPreview('home');
  return (
    <AccountShell
      nav={shell.nav}
      account={<AccountBlock account={shell.me.account} line={shell.me.line} />}
      planLine={shell.planLine}
      email={LONG_EMAIL}
    >
      <Heading level={1} size="m">
        AccountShell
      </Heading>
      <Card className={styles.cardBody}>
        <p className={styles.note}>
          An address wider than the rail stays on one line beside Log out, cut with an ellipsis.
        </p>
      </Card>
    </AccountShell>
  );
}
