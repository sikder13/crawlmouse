import { ContactScreen } from '@/components/v2/screens/legal/ContactScreen';

export const metadata = {
  title: 'Contact',
  description:
    'Email Crawlmouse support, or go straight to privacy requests, report takedowns, our crawler and the status page.',
  alternates: { canonical: '/contact' },
};

/** `/contact` (issue #665): static, and served whatever the flags say. */
export default function ContactPage() {
  return <ContactScreen />;
}
