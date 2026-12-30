import { AboutScreen } from '@/components/v2/screens/legal/AboutScreen';

export const metadata = {
  // The root layout's template adds the site name: "About · Crawlmouse".
  title: 'About',
  description:
    'Crawlmouse is made by Nahl Technologies Inc. It crawls your site, shows you what each crawler got back, and keeps checking.',
  alternates: { canonical: '/about' },
};

/** `/about` (issue #664): static, and served whatever the flags say. */
export default function AboutPage() {
  return <AboutScreen />;
}
