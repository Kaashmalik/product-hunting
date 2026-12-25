import type { Metadata } from 'next';
import { Article } from '@/components/Article';
import { Contact } from '@/components/Contact';

export const metadata: Metadata = { title: 'About our website checks · MTK Prospect AI' };

export default function BotPage() {
  return (
    <Article
      title="About our website checks"
      updated="25 December 2026"
      sections={[
        ['What visited your website', ['If your logs show "MTKProspect", one of our customers asked us to check your website. We read robots.txt, then the home page, then up to two more pages it links to on the same website, such as contact or services. We do not log in, submit forms or test for weaknesses.']],
        ['How to stop it', ['Add these two lines to your robots.txt file, and we will not open your website:', 'User-agent: MTKProspect', 'Disallow: /', 'A rule that closes your whole site to every robot works too.']],
      ]}
    >
      <Contact lead="To be removed, or with any question, write to" />
    </Article>
  );
}
